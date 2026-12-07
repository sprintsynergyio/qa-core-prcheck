/** What a GitLabError says about the request that failed. Every field is optional. */
export interface GitLabErrorDetails {
  method?: string | null;
  rateLimited?: boolean;
  retryable?: boolean;
  waitMs?: number | null;
}

/**
 * An expected failure from the GitLab API or its input. The message is plain, meant for the user, and
 * never holds the token, a query or a request header. status is the HTTP status, or null when there was
 * none.
 */
export class GitLabError extends Error {
  readonly status: number | null;
  readonly method: string | null;
  readonly rateLimited: boolean;
  readonly retryable: boolean;
  readonly waitMs: number | null;

  constructor(message: string, status: number | null = null, details: GitLabErrorDetails = {}) {
    super(message);
    this.status = status;
    this.method = details.method ?? null;
    this.rateLimited = details.rateLimited ?? false;
    this.retryable = details.retryable ?? false;
    this.waitMs = details.waitMs ?? null;
  }
}

/** One API answer: the status, the parsed JSON body (null when empty), the link header and x-next-page. */
export interface ApiResponse {
  status: number;
  json: unknown;
  link: string | null;
  nextPage: string | null;
}

export interface GitLabClient {
  readonly apiUrl: string;
  /**
   * target is a path that starts with /, or a full URL on the origin of apiUrl. A GET or PUT that fails
   * in a retryable way is tried again; a POST is sent once.
   */
  request(method: string, target: string, body?: unknown): Promise<ApiResponse>;
  /** Waits as request does before a retry. Throws when the API asked for longer than the retry limit. */
  waitToRetry(error: GitLabError, attempt: number): Promise<void>;
}

/** The fields of a merge request note this tool reads. */
export interface MergeRequestNote {
  id: number;
  body: string;
  username: string | null;
}

export interface ResolvedAuthor {
  username: string;
  confirmed: boolean; // true when GET /user returned this username
}
