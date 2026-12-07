// The one sticky merge request note.
// https://docs.gitlab.com/api/notes/
//   GET  /projects/:id/merge_requests/:merge_request_iid/notes
//   POST /projects/:id/merge_requests/:merge_request_iid/notes
//   PUT  /projects/:id/merge_requests/:merge_request_iid/notes/:note_id
// and GET /user for the token's username (https://docs.gitlab.com/api/users/).
//
// GitLab normalizes a note body: it runs quick actions, then removes them, and removes carriage
// returns and trailing whitespace. The marker is the first line, so a removed trailing newline still
// leaves the body starting with the marker.

import { MAX_SUMMARY_BYTES, SUMMARY_MARKER } from '../report/index.js';
import { PER_PAGE, getAllPages } from './api.js';
import { GitLabError, type GitLabClient, type MergeRequestNote, type ResolvedAuthor } from './types.js';

// A chosen check, not a quote of a GitLab validation regex. Letters, digits, and single ".", "_" or
// "-" separators, not at either end. The users API examples use names like john_smith. Project access
// token users look like project_123_bot_a1b2. Anything else is a usage error.
const USERNAME_PATTERN = /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/;

export interface StickyMatch { note: MergeRequestNote; duplicates: number }

export interface NoteTarget { client: GitLabClient; projectId: string; iid: string }

export interface UpsertResult {
  action: 'created' | 'updated';
  id: number;
  duplicates: number;
  username: string | null;
}

/** The username PRCHECK_GITLAB_AUTHOR names, or null when the value is not a username. Pure. */
export function parseGitLabUsername(value: string | undefined): string | null {
  if (value === undefined || value === '') return null;
  return USERNAME_PATTERN.test(value) ? value : null;
}

function asNote(value: unknown): MergeRequestNote | null {
  if (typeof value !== 'object' || value === null) return null;
  const note = value as Record<string, unknown>;
  if (!Number.isSafeInteger(note.id) || typeof note.body !== 'string') return null;
  if (note.system !== false) return null;
  if (note.internal === true) return null;
  const author = note.author;
  const username = typeof author === 'object' && author !== null ? (author as { username?: unknown }).username : undefined;
  return { id: note.id as number, body: note.body, username: typeof username === 'string' ? username : null };
}

/**
 * The sticky note among notes, or null. A note matches only when it is not a system or internal note,
 * its author username is exactly username, and its body starts with marker. When several match, the
 * oldest (lowest id) wins and the others are counted as duplicates. Pure.
 */
export function findStickyNote(notes: unknown[], marker: string, username: string): StickyMatch | null {
  const matches = notes
    .map(asNote)
    .filter((note): note is MergeRequestNote => note !== null && note.username === username && note.body.startsWith(marker))
    .sort((a, b) => a.id - b.id);
  return matches.length === 0 ? null : { note: matches[0]!, duplicates: matches.length - 1 };
}

function notesPath(target: Omit<NoteTarget, 'client'>): string {
  return `/projects/${target.projectId}/merge_requests/${target.iid}/notes?per_page=${PER_PAGE}&activity_filter=only_comments&sort=asc&order_by=created_at`;
}

/** Reads every page of the merge request's notes and returns username's sticky one, or null. */
export async function findStickyNoteOnMergeRequest(target: NoteTarget, username: string): Promise<StickyMatch | null> {
  const notes = await getAllPages(target.client, notesPath(target));
  return findStickyNote(notes, SUMMARY_MARKER, username);
}

function checkBody(body: string): void {
  if (!body.startsWith(SUMMARY_MARKER)) throw new GitLabError('The summary does not start with the qa-core-prcheck marker');
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes > MAX_SUMMARY_BYTES) throw new GitLabError(`The summary has ${bytes} bytes, more than the cap of ${MAX_SUMMARY_BYTES}`);
}

function createdOrUpdated(json: unknown, action: 'created' | 'updated'): { id: number; username: string | null } {
  const note = asNote(json);
  if (note === null) throw new GitLabError(`The GitLab API did not return the ${action} note`);
  return { id: note.id, username: note.username };
}

/**
 * The username whose note may be edited. When requested is set, GET /user must return that username,
 * compared without case, and GitLab's own spelling is used. That usernames ignore case is not stated
 * on the notes API page. A 401 or 403 from GET /user leaves requested unconfirmed: a job token cannot
 * call it, and a project access token usually can. With no requested username, GET /user has to succeed.
 */
export async function resolveNoteAuthor(client: GitLabClient, requested: string | null): Promise<ResolvedAuthor> {
  try {
    const json = (await client.request('GET', '/user')).json;
    const username = typeof json === 'object' && json !== null ? (json as { username?: unknown }).username : undefined;
    if (typeof username !== 'string' || username === '') throw new GitLabError('GET /user returned no username');
    if (requested !== null && username.toLowerCase() !== requested.toLowerCase()) {
      throw new GitLabError(`PRCHECK_GITLAB_AUTHOR is ${requested}, but the token's account could not be confirmed as ${requested} (GET /user returned ${username})`);
    }
    return { username, confirmed: true };
  } catch (error) {
    if (!(error instanceof GitLabError)) throw error;
    if (requested !== null && (error.status === 401 || error.status === 403)) return { username: requested, confirmed: false };
    if (requested === null && (error.status === 401 || error.status === 403)) {
      throw new GitLabError('GET /user failed, so the note author is unknown. Set PRCHECK_GITLAB_AUTHOR to the username this token writes as.');
    }
    throw error;
  }
}

/**
 * Updates the author's sticky note in place, or creates it when there is none. The body must start
 * with SUMMARY_MARKER and fit in MAX_SUMMARY_BYTES; otherwise nothing is sent. A POST is not retried
 * by the client. When the POST fails in a way worth retrying, the notes are listed again and the
 * sticky note is updated if one is there now, else one more POST is sent.
 */
export async function upsertStickyNote(options: NoteTarget & { body: string; username: string }): Promise<UpsertResult> {
  const { client, body, username } = options;
  checkBody(body);
  const listPath = notesPath(options);
  const update = async (match: StickyMatch): Promise<UpsertResult> => {
    const response = await client.request('PUT', `/projects/${options.projectId}/merge_requests/${options.iid}/notes/${match.note.id}`, { body });
    return { action: 'updated', ...createdOrUpdated(response.json, 'updated'), duplicates: match.duplicates };
  };
  const create = async (): Promise<UpsertResult> => {
    const response = await client.request('POST', `/projects/${options.projectId}/merge_requests/${options.iid}/notes`, { body });
    return { action: 'created', ...createdOrUpdated(response.json, 'created'), duplicates: 0 };
  };

  const match = await findStickyNoteOnMergeRequest(options, username);
  if (match !== null) return update(match);
  try {
    return await create();
  } catch (error) {
    if (!(error instanceof GitLabError) || !error.retryable) throw error;
    await client.waitToRetry(error, 1);
    const again = await findStickyNote(await getAllPages(client, listPath), SUMMARY_MARKER, username);
    return again === null ? create() : update(again);
  }
}
