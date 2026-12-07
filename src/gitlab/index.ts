export type { ApiResponse, GitLabClient, GitLabErrorDetails, MergeRequestNote, ResolvedAuthor } from './types.js';
export { GitLabError } from './types.js';
export { noteWebUrl, readMergeRequestContext, type MergeRequestContext } from './context.js';
export {
  MAX_PAGES, MAX_RETRIES, MAX_RETRY_WAIT_MS, MESSAGE_MAX_CHARS, PER_PAGE, REQUEST_TIMEOUT_MS, RETRY_BACKOFF_MS,
  createGitLabClient, getAllPages, parseNextLink, type ClientOptions,
} from './api.js';
export {
  findStickyNote, findStickyNoteOnMergeRequest, parseGitLabUsername, resolveNoteAuthor, upsertStickyNote,
  type NoteTarget, type StickyMatch, type UpsertResult,
} from './note.js';
