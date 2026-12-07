import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The Jenkins shared step and the documented Jenkinsfile, read as text. The shell they run is
 * ci/prcheck.sh, already executed in tests/gitlab-ci.test.mjs. No Jenkins controller.
 */

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const GROOVY = fs.readFileSync(path.join(repoRoot, 'vars', 'qaCorePrcheck.groovy'), 'utf8');
const JENKINSFILE = fs.readFileSync(path.join(repoRoot, 'jenkins', 'Jenkinsfile'), 'utf8');
const SCRIPT = fs.readFileSync(path.join(repoRoot, 'ci', 'prcheck.sh'), 'utf8');
const RESOURCE = fs.readFileSync(path.join(repoRoot, 'resources', 'qa-core-prcheck.sh'), 'utf8');

test('the shared library resource is the same script the GitLab component inlines', () => {
  assert.equal(RESOURCE, SCRIPT);
});

test('qaCorePrcheck passes arguments as environment variables and runs a fixed shell command', () => {
  assert.ok(GROOVY.includes("libraryResource('qa-core-prcheck.sh')"));
  assert.ok(GROOVY.includes("sh 'bash .qa-core-prcheck.sh'"));
  assert.equal(GROOVY.includes('sh "'), false);
  assert.equal(GROOVY.includes('sh """'), false);
  assert.equal(GROOVY.includes('${config'), false);
  assert.ok(GROOVY.includes("'PRCHECK_PUBLISH=none'"));
  assert.ok(GROOVY.includes('currentBuild.description = "qa-core-prcheck: ${verdict}"'));
  assert.ok(GROOVY.includes("archiveArtifacts artifacts: 'prcheck-summary.md,prcheck-selection.json,prcheck-results.json,prcheck-status.txt'"));
  assert.ok(GROOVY.includes('env.CHANGE_TARGET'));
  assert.equal(GROOVY.includes('sprintsynergyhq'), false);
  assert.ok(/^[\t\n\x20-\x7e]*$/.test(GROOVY));
});

test('the Jenkinsfile builds this repo and runs ci/prcheck.sh without publishing a note', () => {
  assert.ok(JENKINSFILE.includes("sh 'npm ci'"));
  assert.ok(JENKINSFILE.includes("sh 'npm run build'"));
  assert.ok(JENKINSFILE.includes("sh 'bash ci/prcheck.sh'"));
  assert.ok(JENKINSFILE.includes("sh 'cat prcheck-status.txt'"));
  assert.ok(JENKINSFILE.includes("PRCHECK_PUBLISH = 'none'"));
  assert.ok(JENKINSFILE.includes('env.CHANGE_TARGET ?: \'main\''));
  assert.equal(JENKINSFILE.includes('sh "'), false);
  assert.equal(JENKINSFILE.includes('PRCHECK_GITLAB_TOKEN'), false);
  assert.equal(JENKINSFILE.includes('GITHUB_TOKEN'), false);
  assert.equal(JENKINSFILE.includes('sprintsynergyhq'), false);
  assert.ok(/^[\t\n\x20-\x7e]*$/.test(JENKINSFILE));
});
