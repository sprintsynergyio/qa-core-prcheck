// Which merge request a GitLab CI job is for, from the predefined variables:
// https://docs.gitlab.com/ci/variables/predefined_variables/
// CI_PIPELINE_SOURCE is merge_request_event for a merge request pipeline.
// CI_MERGE_REQUEST_PROJECT_ID is the target project. CI_MERGE_REQUEST_SOURCE_PROJECT_ID differs on a fork.

export type MergeRequestContext =
  | { action: 'skip'; reason: string }
  | { action: 'error'; message: string }
  | { action: 'post'; projectId: string; iid: string; webUrl: string | null };

const DIGITS = /^[1-9]\d*$/;

function digits(name: string, value: string | undefined, what: string, required: boolean): string | null | { error: string } {
  if (value === undefined || value === '') return required ? { error: `${name} is not set` } : null;
  if (!DIGITS.test(value)) return { error: `${name} is not ${what}` };
  return value;
}

/**
 * The merge request this job should note, a skip, or an error. Pure. A fork is a skip: the source
 * project id is set and is not the target project id. The web URL is only for the line the command
 * prints. It is not where the token is sent.
 */
export function readMergeRequestContext(env: Record<string, string | undefined>): MergeRequestContext {
  const source = env.CI_PIPELINE_SOURCE;
  if (source === undefined || source === '') return { action: 'error', message: 'CI_PIPELINE_SOURCE is not set' };
  if (source !== 'merge_request_event') return { action: 'skip', reason: 'not a merge request pipeline' };

  const iid = digits('CI_MERGE_REQUEST_IID', env.CI_MERGE_REQUEST_IID, 'a merge request IID', true);
  if (typeof iid !== 'string') return { action: 'error', message: iid === null ? 'CI_MERGE_REQUEST_IID is not set' : iid.error };
  const projectId = digits('CI_MERGE_REQUEST_PROJECT_ID', env.CI_MERGE_REQUEST_PROJECT_ID, 'a project id', true);
  if (typeof projectId !== 'string') {
    return { action: 'error', message: projectId === null ? 'CI_MERGE_REQUEST_PROJECT_ID is not set' : projectId.error };
  }
  const sourceId = digits('CI_MERGE_REQUEST_SOURCE_PROJECT_ID', env.CI_MERGE_REQUEST_SOURCE_PROJECT_ID, 'a project id', false);
  if (sourceId !== null && typeof sourceId !== 'string') return { action: 'error', message: sourceId.error };
  if (sourceId !== null && sourceId !== projectId) return { action: 'skip', reason: 'fork merge request, job log only' };

  return { action: 'post', projectId, iid, webUrl: noteWebUrl(env.CI_MERGE_REQUEST_PROJECT_URL, iid) };
}

/**
 * The project URL plus the merge request note anchor, or null when the URL is missing or not a plain
 * http(s) URL. The predefined variable's own example is an http URL
 * (https://docs.gitlab.com/ci/variables/predefined_variables/). The token is never sent here.
 * id is appended by the caller once the API returns the note id.
 */
export function noteWebUrl(projectUrl: string | undefined, iid: string): string | null {
  if (projectUrl === undefined || projectUrl === '') return null;
  if (projectUrl.includes('\n') || projectUrl.includes('\r')) return null;
  let url: URL;
  try {
    url = new URL(projectUrl);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return `${url.href.replace(/\/+$/, '')}/-/merge_requests/${iid}#note_`;
}
