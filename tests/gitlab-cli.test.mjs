import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cleanup } from './helpers/git-repo.mjs';

/**
 * The gitlab-note command against a fake GitLab API on 127.0.0.1. No internet. The summary is the
 * no-tests-needed golden. Every output is scanned for the token.
 */

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cliJs = path.join(repoRoot, 'dist', 'cli.js');
const SUMMARY = fs.readFileSync(path.join(repoRoot, 'tests', 'fixtures', 'summary', 'no-tests-needed.md'), 'utf8');
const TOKEN = 'glpat-fake-token-for-tests';
const HELP_LINE = 'Run qa-core-prcheck gitlab-note --help for usage.\n';
const captured = [];

const HOST_KEYS = [
  'CI', 'GITHUB_ACTIONS', 'GITLAB_CI', 'JENKINS_URL', 'BUILD_URL',
  'PRCHECK_GITLAB_TOKEN', 'PRCHECK_GITLAB_AUTHOR', 'CI_API_V4_URL', 'CI_JOB_TOKEN', 'CI_PIPELINE_SOURCE',
  'CI_MERGE_REQUEST_IID', 'CI_MERGE_REQUEST_PROJECT_ID', 'CI_MERGE_REQUEST_SOURCE_PROJECT_ID',
  'CI_MERGE_REQUEST_PROJECT_URL', 'GITLAB_TOKEN',
];

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of HOST_KEYS) delete env[key];
  return { ...env, ...extra };
}

const GITLAB_NOTE_USAGE = `qa-core-prcheck gitlab-note --summary-file <path> [--dry-run]

Posts the summary as one sticky note on the GitLab merge request, or updates the one posted before.

Options:
  --summary-file <path>  The summary written by check
  --dry-run              Show what would happen without posting or editing a note
  -h, --help             Print this help

Reads PRCHECK_GITLAB_TOKEN, CI_API_V4_URL, CI_PIPELINE_SOURCE, CI_MERGE_REQUEST_IID,
CI_MERGE_REQUEST_PROJECT_ID, CI_MERGE_REQUEST_SOURCE_PROJECT_ID and CI_MERGE_REQUEST_PROJECT_URL.
Reads PRCHECK_GITLAB_AUTHOR: the username whose note is updated. Empty uses GET /user.
Fork merge requests are skipped: they get the job log only.
A token that cannot create notes (status 403) is skipped with a warning.
CI_JOB_TOKEN is not accepted: a job token can read notes and cannot create them.
Exit codes: 0 posted, updated or skipped, 2 usage, GitLab or file error.
`;

const runCli = (args, { cwd, env }) => new Promise((resolve) => {
  const child = spawn(process.execPath, [cliJs, ...args], { cwd, env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => {
    captured.push(stdout, stderr);
    resolve({ status, stdout, stderr });
  });
});

const emptyDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'prcheck-'));
after(() => {
  cleanup(emptyDir);
  const leaked = captured.filter((text) => text.includes(TOKEN));
  assert.deepEqual(leaked, [], 'a gitlab-note output held the token');
});

function newDir(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'prcheck-'));
  t.after(() => cleanup(dir));
  return dir;
}

const note = (id, body, username) => ({
  id, body, system: false, internal: false, author: { id: 1, username },
});

async function startApi(t, notes = []) {
  const state = { notes, requests: [], fail: null, user: { username: 'ci-bot' } };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    state.requests.push({
      method: req.method,
      url: req.url,
      token: req.headers['private-token'],
      authorization: req.headers.authorization,
      job: req.headers['job-token'],
    });
    const send = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    if (state.fail !== null && state.fail.method === req.method) return send(state.fail.status, { message: state.fail.message });
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && pathname === '/api/v4/user') return send(200, state.user);
    if (req.method === 'GET' && pathname === '/api/v4/projects/5/merge_requests/11/notes') return send(200, state.notes);
    if (req.method === 'POST' && pathname === '/api/v4/projects/5/merge_requests/11/notes') {
      const created = note(301, JSON.parse(raw).body, state.user.username);
      state.notes = [...state.notes, created];
      return send(201, created);
    }
    const patched = pathname.match(/^\/api\/v4\/projects\/5\/merge_requests\/11\/notes\/(\d+)$/);
    if (req.method === 'PUT' && patched) return send(200, note(Number(patched[1]), JSON.parse(raw).body, state.user.username));
    return send(404, { message: '404 Not found' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return { url: `http://127.0.0.1:${server.address().port}/api/v4`, state };
}

function setup(t) {
  const dir = newDir(t);
  fs.writeFileSync(path.join(dir, 's.md'), SUMMARY);
  return dir;
}

const mrEnv = (apiUrl, extra = {}) => cleanEnv({
  PRCHECK_GITLAB_TOKEN: TOKEN,
  CI_API_V4_URL: apiUrl,
  CI_PIPELINE_SOURCE: 'merge_request_event',
  CI_MERGE_REQUEST_IID: '11',
  CI_MERGE_REQUEST_PROJECT_ID: '5',
  CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '5',
  CI_MERGE_REQUEST_PROJECT_URL: 'https://gitlab.example.com/group/project',
  ...extra,
});

test('gitlab-note --help prints the command help', async () => {
  const r = await runCli(['gitlab-note', '--help'], { cwd: emptyDir, env: cleanEnv() });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, GITLAB_NOTE_USAGE);
  assert.equal(r.stderr, '');
});

test('a missing token is exit 2 and names the job token limit', async (t) => {
  const dir = setup(t);
  const r = await runCli(['gitlab-note', '--summary-file', 's.md'], { cwd: dir, env: cleanEnv({ CI_PIPELINE_SOURCE: 'merge_request_event' }) });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /PRCHECK_GITLAB_TOKEN is not set/);
  assert.match(r.stderr, /cannot create them/);
  assert.ok(r.stderr.endsWith(HELP_LINE));
});

test('a push pipeline and a fork are skipped with no request', async (t) => {
  const api = await startApi(t);
  const dir = setup(t);
  const push = await runCli(['gitlab-note', '--summary-file', 's.md'], {
    cwd: dir, env: mrEnv(api.url, { CI_PIPELINE_SOURCE: 'push' }),
  });
  assert.equal(push.status, 0);
  assert.equal(push.stdout, 'Skipped: not a merge request pipeline\n');
  const fork = await runCli(['gitlab-note', '--summary-file', 's.md'], {
    cwd: dir, env: mrEnv(api.url, { CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '9' }),
  });
  assert.equal(fork.status, 0);
  assert.equal(fork.stdout, 'Skipped: fork merge request, job log only\n');
  assert.deepEqual(api.state.requests, []);
});

test('the command creates a note, then updates it, and a dry run does not write', async (t) => {
  const api = await startApi(t);
  const dir = setup(t);
  const created = await runCli(['gitlab-note', '--summary-file', 's.md'], { cwd: dir, env: mrEnv(api.url) });
  assert.equal(created.status, 0, created.stderr);
  assert.equal(created.stdout, 'Note created: https://gitlab.example.com/group/project/-/merge_requests/11#note_301\n');
  const updated = await runCli(['gitlab-note', '--summary-file', 's.md'], { cwd: dir, env: mrEnv(api.url) });
  assert.equal(updated.status, 0, updated.stderr);
  assert.equal(updated.stdout, 'Note updated: https://gitlab.example.com/group/project/-/merge_requests/11#note_301\n');
  const dry = await runCli(['gitlab-note', '--summary-file', 's.md', '--dry-run'], { cwd: dir, env: mrEnv(api.url) });
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(dry.stdout, 'Would update note 301\n');
  assert.equal(api.state.requests.filter((req) => req.method === 'POST').length, 1);
  assert.equal(api.state.requests.filter((req) => req.method === 'PUT').length, 1);
  assert.equal(api.state.requests.every((req) => req.token === TOKEN && req.job === undefined && req.authorization === undefined), true);
});

test('a 403 on creating the note is a skip, and a bad author is exit 2', async (t) => {
  const api = await startApi(t);
  api.state.fail = { method: 'POST', status: 403, message: '403 Forbidden' };
  const dir = setup(t);
  const denied = await runCli(['gitlab-note', '--summary-file', 's.md'], { cwd: dir, env: mrEnv(api.url) });
  assert.equal(denied.status, 0, denied.stderr);
  assert.equal(denied.stdout, 'Skipped: the token cannot create merge request notes (status 403), job log only\n');
  const bad = await runCli(['gitlab-note', '--summary-file', 's.md'], {
    cwd: dir, env: mrEnv(api.url, { PRCHECK_GITLAB_AUTHOR: 'bad name' }),
  });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, '');
  assert.match(bad.stderr, /PRCHECK_GITLAB_AUTHOR is not a GitLab username/);
});

test('GET /user must match PRCHECK_GITLAB_AUTHOR', async (t) => {
  const api = await startApi(t);
  const dir = setup(t);
  const r = await runCli(['gitlab-note', '--summary-file', 's.md'], {
    cwd: dir, env: mrEnv(api.url, { PRCHECK_GITLAB_AUTHOR: 'other-bot' }),
  });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /GET \/user returned ci-bot/);
  assert.equal(api.state.requests.some((req) => req.method === 'POST'), false);
});
