import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGitLabClient, findStickyNote, findStickyNoteOnMergeRequest, getAllPages, GitLabError, parseGitLabUsername,
  resolveNoteAuthor, upsertStickyNote,
} from '../dist/gitlab/index.js';
import { SUMMARY_MARKER } from '../dist/report/index.js';

/**
 * Sticky note selection and the notes API, with an injected fetch. No network. Every wait is recorded
 * and returns at once.
 */

const TOKEN = 'glpat-fake-token-for-tests';
const API = 'http://127.0.0.1:9/api/v4';
const BODY = `${SUMMARY_MARKER}\n## PR Check: Passed\n`;
const LIST = '/api/v4/projects/5/merge_requests/11/notes';

const note = (id, body, username, extra = {}) => ({
  id, body, system: false, internal: false, author: username === null ? null : { id: 1, username }, ...extra,
});

function fakeFetch(handler) {
  const requests = [];
  const waits = [];
  const fetchFn = async (url, init) => {
    const u = new URL(url);
    const headers = init.headers;
    requests.push({
      method: init.method,
      path: `${u.pathname}${u.search}`,
      token: headers['PRIVATE-TOKEN'],
      authorization: headers.Authorization,
      body: init.body === undefined ? undefined : JSON.parse(init.body),
    });
    assert.equal(url.includes(TOKEN), false);
    const result = await handler({ method: init.method, path: `${u.pathname}${u.search}`, body: requests.at(-1).body });
    const responseHeaders = new Headers(result.headers ?? {});
    return new Response(result.json === undefined ? '' : JSON.stringify(result.json), { status: result.status ?? 200, headers: responseHeaders });
  };
  return { fetchFn, requests, waits };
}

function client(fetchFn, sleep) {
  return createGitLabClient({ token: TOKEN, apiUrl: API, fetch: fetchFn, sleep, timeoutMs: 50 });
}

test('parseGitLabUsername accepts the documented examples and rejects spaces', () => {
  assert.equal(parseGitLabUsername('john_smith'), 'john_smith');
  assert.equal(parseGitLabUsername('project_123_bot_a1b2'), 'project_123_bot_a1b2');
  assert.equal(parseGitLabUsername(undefined), null);
  assert.equal(parseGitLabUsername('bad name'), null);
  assert.equal(parseGitLabUsername('.hidden'), null);
});

test('findStickyNote keeps the oldest note by that username and ignores system notes and other users', () => {
  const notes = [
    note(3, BODY, 'ci-bot'),
    note(1, `${BODY}older`, 'ci-bot'),
    note(2, BODY, 'someone'),
    note(4, BODY, 'ci-bot', { system: true }),
    note(5, BODY, 'ci-bot', { internal: true }),
    { id: 6, body: BODY },
  ];
  const match = findStickyNote(notes, SUMMARY_MARKER, 'ci-bot');
  assert.equal(match.note.id, 1);
  assert.equal(match.duplicates, 1);
  assert.equal(findStickyNote(notes, SUMMARY_MARKER, 'nobody'), null);
});

test('upsert creates, then updates the same note, and does not edit another user', async () => {
  const notes = [];
  let nextId = 10;
  const { fetchFn, requests } = fakeFetch(async (req) => {
    if (req.method === 'GET' && req.path === '/api/v4/user') return { json: { username: 'ci-bot' } };
    if (req.method === 'GET' && req.path.startsWith(LIST)) return { json: notes };
    if (req.method === 'POST') {
      const created = note(nextId++, req.body.body, 'ci-bot');
      notes.push(created);
      return { status: 201, json: created };
    }
    if (req.method === 'PUT') {
      const id = Number(req.path.split('/').at(-1));
      const found = notes.find((item) => item.id === id);
      found.body = req.body.body;
      return { json: found };
    }
    return { status: 404, json: { message: 'missing' } };
  });
  const gitlab = client(fetchFn, async () => {});
  const author = await resolveNoteAuthor(gitlab, null);
  assert.deepEqual(author, { username: 'ci-bot', confirmed: true });
  const target = { client: gitlab, projectId: '5', iid: '11' };
  const created = await upsertStickyNote({ ...target, body: BODY, username: author.username });
  assert.equal(created.action, 'created');
  assert.equal(created.id, 10);
  const updated = await upsertStickyNote({ ...target, body: `${BODY}again\n`, username: author.username });
  assert.equal(updated.action, 'updated');
  assert.equal(updated.id, 10);
  assert.equal(requests.filter((req) => req.method === 'POST').length, 1);
  assert.equal(requests.filter((req) => req.method === 'PUT').length, 1);
  assert.equal(requests.every((req) => req.token === TOKEN && req.authorization === undefined), true);
  assert.equal(requests.some((req) => req.path.includes('activity_filter=only_comments')), true);
});

test('a second page is followed from x-next-page and the oldest id still wins', async () => {
  const first = [note(8, BODY, 'ci-bot')];
  const second = [note(2, `${BODY}old`, 'ci-bot')];
  const { fetchFn, requests } = fakeFetch(async (req) => {
    if (req.path.includes('page=2')) return { json: second, headers: { 'x-next-page': '' } };
    return { json: first, headers: { 'x-next-page': '2' } };
  });
  const gitlab = client(fetchFn, async () => {});
  const match = await findStickyNoteOnMergeRequest({ client: gitlab, projectId: '5', iid: '11' }, 'ci-bot');
  assert.equal(match.note.id, 2);
  assert.equal(match.duplicates, 1);
  assert.equal(requests.length, 2);
});

test('GET /user 403 with a requested username is unconfirmed, and a mismatch is an error', async () => {
  const denied = fakeFetch(async (req) => {
    assert.equal(req.path, '/api/v4/user');
    return { status: 403, json: { message: '403 Forbidden' } };
  });
  const author = await resolveNoteAuthor(client(denied.fetchFn, async () => {}), 'project_5_bot_ab');
  assert.deepEqual(author, { username: 'project_5_bot_ab', confirmed: false });

  const mismatch = fakeFetch(async () => ({ json: { username: 'someone-else' } }));
  await assert.rejects(
    () => resolveNoteAuthor(client(mismatch.fetchFn, async () => {}), 'ci-bot'),
    (error) => error instanceof GitLabError && error.message.includes('someone-else'),
  );
});

test('a 429 on GET is retried and a plain http API off loopback is refused', async () => {
  let gets = 0;
  const waits = [];
  const { fetchFn } = fakeFetch(async (req) => {
    if (req.method === 'GET') {
      gets += 1;
      if (gets === 1) return { status: 429, json: { message: 'Retry later' }, headers: { 'retry-after': '0' } };
      return { json: [] };
    }
    return { status: 500, json: { message: 'no' } };
  });
  const gitlab = client(fetchFn, async (ms) => { waits.push(ms); });
  const notes = await getAllPages(gitlab, '/projects/5/merge_requests/11/notes?per_page=100');
  assert.deepEqual(notes, []);
  assert.equal(gets, 2);
  assert.deepEqual(waits, [0]);
  assert.throws(() => createGitLabClient({ token: TOKEN, apiUrl: 'http://gitlab.example.com/api/v4', fetch: fetchFn }), GitLabError);
});

test('a summary without the marker is refused before any request', async () => {
  const { fetchFn, requests } = fakeFetch(async () => ({ json: [] }));
  const gitlab = client(fetchFn, async () => {});
  await assert.rejects(
    () => upsertStickyNote({ client: gitlab, projectId: '5', iid: '11', body: 'no marker', username: 'ci-bot' }),
    (error) => error instanceof GitLabError && requests.length === 0,
  );
});
