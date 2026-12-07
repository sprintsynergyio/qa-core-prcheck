// A small GitLab REST client on Node's built-in fetch. The token goes only into the PRIVATE-TOKEN
// header of requests to the origin of the API URL, and never into a message.
//
// Docs used:
// - Notes: https://docs.gitlab.com/api/notes/
//   PRIVATE-TOKEN is the header the notes examples send. The body is a JSON payload, not a query
//   string: a query string that is too long gets 414 (https://docs.gitlab.com/api/rest/).
// - Pagination: page, per_page (max 100), the Link header, and x-next-page
//   (https://docs.gitlab.com/api/rest/#pagination).
// - Job tokens authenticate with JOB-TOKEN and can GET merge request notes, not create them
//   (https://docs.gitlab.com/ci/jobs/ci_job_token/). This client does not send a job token.

import { setTimeout as delay } from 'node:timers/promises';
import { VERSION } from '../version.js';
import { GitLabError, type ApiResponse, type GitLabClient } from './types.js';

export const MESSAGE_MAX_CHARS = 200;
export const MAX_PAGES = 50;
export const PER_PAGE = 100;
export const REQUEST_TIMEOUT_MS = 30_000;
export const MAX_RETRIES = 2;
export const RETRY_BACKOFF_MS = 2_000;
export const MAX_RETRY_WAIT_MS = 60_000;

const RETRIED_METHODS = new Set(['GET', 'PUT']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

export interface ClientOptions {
  token: string;
  apiUrl: string;
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max)}...` : line;
}

function causeCode(error: unknown): string {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  if (typeof cause?.code === 'string') return cause.code;
  return error instanceof Error ? error.name : 'unknown error';
}

function askedWaitMs(headers: Headers): number | null {
  const retryAfter = headers.get('retry-after')?.trim();
  if (retryAfter !== undefined && /^\d+$/.test(retryAfter)) return Number(retryAfter) * 1000;
  return null;
}

function withAttempts(error: GitLabError, attempts: number): GitLabError {
  if (attempts === 1) return error;
  const { status, method, rateLimited, retryable, waitMs } = error;
  return new GitLabError(`${error.message} (${attempts} attempts)`, status, { method, rateLimited, retryable, waitMs });
}

function checkApiUrl(apiUrl: string): URL {
  let url: URL;
  try {
    url = new URL(apiUrl);
  } catch {
    throw new GitLabError('CI_API_V4_URL is not a valid URL');
  }
  if (url.username !== '' || url.password !== '') throw new GitLabError('CI_API_V4_URL must not hold a user name or password');
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) return url;
  throw new GitLabError('CI_API_V4_URL must use https (plain http only for 127.0.0.1, ::1 or localhost)');
}

function apiMessage(json: unknown): string | null {
  if (typeof json !== 'object' || json === null) return null;
  const message = (json as { message?: unknown }).message;
  if (typeof message === 'string') return message;
  if (message !== undefined) {
    try {
      return JSON.stringify(message);
    } catch {
      return null;
    }
  }
  const error = (json as { error?: unknown }).error;
  return typeof error === 'string' ? error : null;
}

/**
 * A client for the REST API at apiUrl. Every request sends Accept, a User-Agent and the token as
 * PRIVATE-TOKEN, and is stopped after timeoutMs. A status outside 200 to 299 throws a GitLabError.
 * A GET or PUT is tried again, at most MAX_RETRIES times, after a network error, a timeout, a 5xx or a
 * 429. The wait is the Retry-After header when it is a whole number of seconds, otherwise the backoff.
 */
export function createGitLabClient(options: ClientOptions): GitLabClient {
  const { token, fetch: fetchFn } = options;
  const sleep = options.sleep ?? ((ms: number) => delay(ms));
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  if (token === '') throw new GitLabError('PRCHECK_GITLAB_TOKEN is not set');
  const base = checkApiUrl(options.apiUrl);
  const root = base.href.replace(/\/+$/, '');
  const scrub = (text: string): string => text.split(token).join('***');

  async function waitToRetry(error: GitLabError, attempt: number): Promise<void> {
    const ms = error.waitMs ?? RETRY_BACKOFF_MS * attempt;
    if (ms > MAX_RETRY_WAIT_MS) {
      const { status, method, rateLimited, waitMs } = error;
      const asked = `GitLab asked to wait ${Math.ceil(ms / 1000)} s, longer than the ${MAX_RETRY_WAIT_MS / 1000} s retry limit`;
      throw new GitLabError(`${error.message}. ${asked}`, status, { method, rateLimited, retryable: false, waitMs });
    }
    await sleep(ms);
  }

  async function once(method: string, url: URL, body: unknown): Promise<ApiResponse> {
    const where = `${method} ${url.pathname}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'PRIVATE-TOKEN': token,
      'User-Agent': `qa-core-prcheck/${VERSION}`,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const signal = AbortSignal.timeout(timeoutMs);
    const timedOut = (): GitLabError => new GitLabError(`GitLab API ${where} timed out after ${timeoutMs} ms`, null, { method, retryable: true });
    let response: Response;
    try {
      response = await fetchFn(url.href, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
    } catch (error) {
      if (signal.aborted) throw timedOut();
      throw new GitLabError(`GitLab API ${where} could not be reached: ${causeCode(error)}`, null, { method, retryable: true });
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      if (signal.aborted) throw timedOut();
      throw new GitLabError(`GitLab API ${where} broke off its answer: ${causeCode(error)}`, response.status, { method, retryable: true });
    }
    let json: unknown = null;
    let validJson = true;
    if (text !== '') {
      try {
        json = JSON.parse(text);
      } catch {
        validJson = false;
      }
    }
    if (response.status < 200 || response.status > 299) {
      const messageText = validJson ? apiMessage(json) : null;
      const message = messageText === null ? '' : `: ${oneLine(scrub(messageText), MESSAGE_MAX_CHARS)}`;
      const rateLimited = response.status === 429;
      throw new GitLabError(`GitLab API ${where} failed with status ${response.status}${message}`, response.status, {
        method, rateLimited, retryable: rateLimited || response.status >= 500, waitMs: askedWaitMs(response.headers),
      });
    }
    if (!validJson) throw new GitLabError(`GitLab API ${where} returned a body that is not JSON`, response.status, { method });
    return { status: response.status, json, link: response.headers.get('link'), nextPage: response.headers.get('x-next-page') };
  }

  async function request(method: string, target: string, body?: unknown): Promise<ApiResponse> {
    const url = new URL(target.startsWith('/') ? `${root}${target}` : target);
    if (url.origin !== base.origin) throw new GitLabError(`Refusing a ${method} request outside the GitLab API URL`);
    for (let attempt = 1; ; attempt++) {
      try {
        return await once(method, url, body);
      } catch (error) {
        if (!(error instanceof GitLabError)) throw error;
        if (!error.retryable || !RETRIED_METHODS.has(method) || attempt > MAX_RETRIES) throw withAttempts(error, attempt);
        try {
          await waitToRetry(error, attempt);
        } catch (waitError) {
          throw waitError instanceof GitLabError ? withAttempts(waitError, attempt) : waitError;
        }
      }
    }
  }

  return { apiUrl: base.href, request, waitToRetry };
}

/** The rel="next" URL of a link header, or null when there is none or it is on another origin. Pure. */
export function parseNextLink(link: string | null, apiUrl: string): string | null {
  if (link === null) return null;
  for (const match of link.matchAll(/<([^>]*)>\s*;\s*rel="([^"]*)"/g)) {
    if (!match[2]!.split(/\s+/).includes('next')) continue;
    try {
      const next = new URL(match[1]!);
      return next.origin === new URL(apiUrl).origin ? next.href : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Every item of a list. Follows the Link rel="next" URL when it is on this API, otherwise the
 * x-next-page header, for at most MAX_PAGES pages. The notes page says to use the given links.
 */
export async function getAllPages(client: GitLabClient, path: string): Promise<unknown[]> {
  const items: unknown[] = [];
  let target: string | null = path;
  const origin = new URL(client.apiUrl).origin;
  for (let page = 1; target !== null; page++) {
    if (page > MAX_PAGES) throw new GitLabError(`GitLab API GET ${path.split('?')[0]} has more than ${MAX_PAGES} pages`);
    const response = await client.request('GET', target);
    if (!Array.isArray(response.json)) throw new GitLabError(`GitLab API GET ${new URL(target, client.apiUrl).pathname} did not return a list`);
    items.push(...(response.json as unknown[]));
    const next = parseNextLink(response.link, client.apiUrl);
    if (next !== null) {
      target = next;
      continue;
    }
    const header = response.nextPage?.trim() ?? '';
    if (header !== '' && /^[1-9]\d*$/.test(header)) {
      // A path that starts with / must stay a path. new URL('/projects', apiUrl) would drop /api/v4.
      const pageUrl: URL = target.startsWith('/') ? new URL(target, 'http://page.invalid') : new URL(target);
      if (!target.startsWith('/') && pageUrl.origin !== origin) {
        target = null;
        continue;
      }
      pageUrl.searchParams.set('page', header);
      target = target.startsWith('/') ? `${pageUrl.pathname}${pageUrl.search}` : pageUrl.href;
      continue;
    }
    target = null;
  }
  return items;
}
