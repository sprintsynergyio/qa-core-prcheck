import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cleanup } from './helpers/git-repo.mjs';

/**
 * The GitLab component file, read as text, and its two inlined scripts run with bash against a fake
 * CLI or a fake npm. No network and no browser.
 */

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const COMPONENT = fs.readFileSync(path.join(repoRoot, 'templates', 'qa-core-prcheck.yml'), 'utf8');
const GITLAB_CI = fs.readFileSync(path.join(repoRoot, '.gitlab-ci.yml'), 'utf8');
const RESOLVE = fs.readFileSync(path.join(repoRoot, 'ci', 'gitlab-resolve.sh'), 'utf8');
const PRCHECK = fs.readFileSync(path.join(repoRoot, 'ci', 'prcheck.sh'), 'utf8');

function scriptBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    if (!/^\s*- \|$/.test(lines[i])) {
      i += 1;
      continue;
    }
    const body = [];
    i += 1;
    while (i < lines.length && (lines[i] === '' || lines[i].startsWith('        '))) {
      body.push(lines[i] === '' ? '' : lines[i].slice(8));
      i += 1;
    }
    blocks.push(`${body.join('\n').replace(/\n$/, '')}\n`);
  }
  return blocks;
}

test('the component inlines the two ci scripts and does not interpolate inputs inside them', () => {
  const blocks = scriptBlocks(COMPONENT);
  assert.deepEqual(blocks, [RESOLVE, PRCHECK]);
  for (const block of blocks) {
    assert.equal(block.includes('$[['), false);
    assert.equal(block.includes('${{'), false);
  }
});

test('the component is an MR-only job with a full clone, advisory defaults and no job token input', () => {
  assert.ok(COMPONENT.startsWith('# qa-core-prcheck as a GitLab CI/CD component:'));
  assert.ok(COMPONENT.includes('\n    - if: \'$CI_PIPELINE_SOURCE == "merge_request_event"\'\n'));
  assert.ok(COMPONENT.includes('\n    GIT_DEPTH: "0"\n'));
  assert.ok(COMPONENT.includes('\n    PRCHECK_PUBLISH: gitlab\n'));
  assert.ok(COMPONENT.includes('\n      default: "false"\n'));
  assert.ok(COMPONENT.includes('\n      default: "@sprintsynergy/qa-core-prcheck@0.3.0"\n'));
  assert.equal(COMPONENT.includes('CI_JOB_TOKEN:'), false);
  assert.equal(COMPONENT.includes('sprintsynergyhq'), false);
  assert.ok(/^[\t\n\x20-\x7e]*$/.test(COMPONENT));
  assert.ok(GITLAB_CI.includes('local: templates/qa-core-prcheck.yml'));
  assert.ok(GITLAB_CI.includes('package_spec: ""'));
  assert.equal(GITLAB_CI.includes('sprintsynergyhq'), false);
});

function newDir(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'prcheck-'));
  t.after(() => cleanup(dir));
  return dir;
}

function fakeCli(t) {
  const dir = newDir(t);
  const cli = path.join(dir, 'cli.js');
  fs.writeFileSync(cli, [
    "const fs = require('node:fs');",
    'const record = {',
    '  argv: process.argv.slice(2),',
    '  gitlab: Object.prototype.hasOwnProperty.call(process.env, "PRCHECK_GITLAB_TOKEN") ? process.env.PRCHECK_GITLAB_TOKEN : null,',
    '  job: Object.prototype.hasOwnProperty.call(process.env, "CI_JOB_TOKEN") ? process.env.CI_JOB_TOKEN : null,',
    '  llm: Object.prototype.hasOwnProperty.call(process.env, "PRCHECK_LLM_API_KEY") ? process.env.PRCHECK_LLM_API_KEY : null,',
    '};',
    "fs.appendFileSync(process.env.FAKE_RECORD, JSON.stringify(record) + '\\n');",
    "if (process.argv[2] === 'check') {",
    "  const file = process.argv[process.argv.indexOf('--summary-file') + 1];",
    "  fs.writeFileSync(file, '<!-- qa-core-prcheck:summary -->\\n## PR Check: From The Fake\\n');",
    "  if (process.env.FAKE_VERDICT) process.stdout.write(JSON.stringify({ summary: { verdict: process.env.FAKE_VERDICT } }));",
    '  process.exitCode = Number(process.env.FAKE_EXIT ?? "0");',
    "} else if (process.argv[2] === 'rank') {",
    '  process.stdout.write(JSON.stringify({ llm: null }));',
    '  process.exitCode = Number(process.env.FAKE_RANK_EXIT ?? "0");',
    '} else {',
    '  process.exitCode = Number(process.env.FAKE_NOTE_EXIT ?? "0");',
    '}',
  ].join('\n'));
  return { dir, cli, record: path.join(dir, 'record.jsonl') };
}

function runScript(file, cwd, env) {
  return spawnSync('bash', ['--noprofile', '--norc', file], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });
}

function recordsOf(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
}

const CHECK_ARGS = (base) => ['check', '--base', base, '--root', '.', '--summary-file', 'prcheck-summary.md', '--timeout-minutes', '30', '--skip-llm', '--json'];

test('prcheck.sh runs check without the token, prints the summary, and posts the note with the token', (t) => {
  const fake = fakeCli(t);
  const r = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, {
    PRCHECK_CLI: fake.cli,
    FAKE_RECORD: fake.record,
    BASE_REF: 'origin/main',
    PRCHECK_PUBLISH: 'gitlab',
    NOTE: 'true',
    PRCHECK_GITLAB_TOKEN: 'glpat-fake-token-for-tests',
    CI_JOB_TOKEN: 'job-token-should-not-leak',
    FAKE_VERDICT: 'passed',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('## PR Check: From The Fake'));
  assert.equal(r.stdout.includes('glpat-fake-token-for-tests'), false);
  assert.equal(r.stdout.includes('job-token-should-not-leak'), false);
  const records = recordsOf(fake.record);
  assert.deepEqual(records.map((record) => record.argv), [
    CHECK_ARGS('origin/main'),
    ['rank', '--base', 'origin/main', '--root', '.', '--summary-file', 'prcheck-summary.md', '--json'],
    ['gitlab-note', '--summary-file', 'prcheck-summary.md'],
  ]);
  assert.equal(records[0].gitlab, null);
  assert.equal(records[0].job, null);
  assert.equal(records[1].llm, null);
  assert.equal(records[2].gitlab, 'glpat-fake-token-for-tests');
  assert.equal(fs.readFileSync(path.join(fake.dir, 'prcheck-status.txt'), 'utf8'), 'verdict=passed\nexit-code=0\n');
});

test('a branch name with shell characters stays one quoted argument', (t) => {
  const fake = fakeCli(t);
  const branch = 'main"; echo injected; "$(echo also-injected)';
  const r = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, {
    PRCHECK_CLI: fake.cli, FAKE_RECORD: fake.record, TARGET_BRANCH: branch, FAKE_VERDICT: 'passed', PRCHECK_PUBLISH: 'none',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(recordsOf(fake.record)[0].argv, CHECK_ARGS(`origin/${branch}`));
  assert.equal(r.stdout.includes('injected'), false);
  assert.equal(recordsOf(fake.record).some((record) => record.argv[0] === 'gitlab-note'), false);
});

test('no base ref and a bad timeout fail before check', (t) => {
  const fake = fakeCli(t);
  const missing = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, { PRCHECK_CLI: fake.cli, FAKE_RECORD: fake.record });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /no base ref/);
  assert.deepEqual(recordsOf(fake.record), []);
  const timeout = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, {
    PRCHECK_CLI: fake.cli, FAKE_RECORD: fake.record, BASE_REF: 'origin/main', TIMEOUT_MINUTES: '90',
  });
  assert.equal(timeout.status, 1);
  assert.match(timeout.stdout, /timeout-minutes must be a whole number from 1 to 30/);
});

test('a picked test failure is advisory unless fail-on-test-failure is true, and a tool error fails', (t) => {
  const fake = fakeCli(t);
  const env = { PRCHECK_CLI: fake.cli, FAKE_RECORD: fake.record, BASE_REF: 'origin/main', PRCHECK_PUBLISH: 'none' };
  const advisory = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, { ...env, FAKE_EXIT: '1', FAKE_VERDICT: 'failed' });
  assert.equal(advisory.status, 0, advisory.stderr);
  assert.match(advisory.stdout, /The check is advisory, so this job passes/);
  const strict = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, { ...env, FAKE_EXIT: '1', FAKE_VERDICT: 'failed', FAIL_ON_TEST_FAILURE: 'true' });
  assert.equal(strict.status, 1);
  assert.match(strict.stdout, /a picked test failed\./);
  const tool = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, { ...env, FAKE_EXIT: '2', FAKE_VERDICT: 'error' });
  assert.equal(tool.status, 1);
  assert.match(tool.stdout, /tool error stopped the check/);
});

test('gitlab publish without a token skips the note and still passes', (t) => {
  const fake = fakeCli(t);
  const r = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, {
    PRCHECK_CLI: fake.cli, FAKE_RECORD: fake.record, BASE_REF: 'origin/main', PRCHECK_PUBLISH: 'gitlab', FAKE_VERDICT: 'passed',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /PRCHECK_GITLAB_TOKEN is not set/);
  assert.equal(recordsOf(fake.record).some((record) => record.argv[0] === 'gitlab-note'), false);
});

test('llm false drops an inherited key before rank', (t) => {
  const fake = fakeCli(t);
  const r = runScript(path.join(repoRoot, 'ci', 'prcheck.sh'), fake.dir, {
    PRCHECK_CLI: fake.cli,
    FAKE_RECORD: fake.record,
    BASE_REF: 'origin/main',
    FAKE_VERDICT: 'passed',
    LLM_ENABLED: 'false',
    PRCHECK_LLM_API_KEY: 'prcheck_fake_llm_key_for_tests',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(recordsOf(fake.record)[1].llm, null);
  assert.equal(r.stdout.includes('prcheck_fake_llm_key_for_tests'), false);
});

function fakeBin(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  fs.chmodSync(file, 0o755);
  return file;
}

test('resolve builds this repo when package_spec is empty, and installs a package spec without running its scripts', (t) => {
  const dir = newDir(t);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(dir, 'npm.log');
  fakeBin(bin, 'npm', `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_NPM_LOG"
prefix="."
prev=""
for arg in "$@"; do
  if [ "$prev" = "--prefix" ]; then prefix="$arg"; fi
  prev="$arg"
done
if [ "$1" = "run" ]; then
  mkdir -p "$prefix/dist"
  printf '%s\\n' ok > "$prefix/dist/cli.js"
fi
if [ "$1" = "install" ]; then
  mkdir -p "$prefix/node_modules/@sprintsynergy/qa-core-prcheck/dist"
  printf '%s\\n' ok > "$prefix/node_modules/@sprintsynergy/qa-core-prcheck/dist/cli.js"
fi
exit 0
`);
  fakeBin(bin, 'npx', `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_NPX_LOG"
exit 0
`);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: '@sprintsynergy/qa-core-prcheck' }));
  const env = { PATH: `${bin}:${process.env.PATH}`, FAKE_NPM_LOG: log, FAKE_NPX_LOG: path.join(dir, 'npx.log'), INSTALL_BROWSERS: 'false', ROOT: '.' };
  const local = runScript(path.join(repoRoot, 'ci', 'gitlab-resolve.sh'), work, { ...env, PACKAGE_SPEC: '' });
  assert.equal(local.status, 0, local.stderr);
  assert.equal(fs.readFileSync(path.join(work, 'prcheck-cli.path'), 'utf8').trim(), './dist/cli.js');
  assert.match(fs.readFileSync(log, 'utf8'), /ci --prefix \./);
  fs.writeFileSync(log, '');
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'shop' }));
  fs.writeFileSync(path.join(work, 'package-lock.json'), '{}\n');
  const external = runScript(path.join(repoRoot, 'ci', 'gitlab-resolve.sh'), work, { ...env, PACKAGE_SPEC: '@sprintsynergy/qa-core-prcheck@0.3.0' });
  assert.equal(external.status, 0, external.stderr);
  const logged = fs.readFileSync(log, 'utf8');
  assert.match(logged, /ci --prefix \./);
  assert.match(logged, /install --prefix .+ --no-save --ignore-scripts @sprintsynergy\/qa-core-prcheck@0\.3\.0/);
  const other = runScript(path.join(repoRoot, 'ci', 'gitlab-resolve.sh'), work, { ...env, PACKAGE_SPEC: '' });
  assert.equal(other.status, 1);
  assert.match(other.stdout, /not this package/);
});
