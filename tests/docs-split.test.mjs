import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The README is the short front page. docs/reference.md holds the command and CI reference.
 * This checks the split stayed that way. It does not re-check every sentence.
 */

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
const reference = fs.readFileSync(path.join(repoRoot, 'docs', 'reference.md'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

test('the README is a short front page with the quick start, one example and the screenshot TODO', () => {
  assert.ok(readme.split('\n').length < 100);
  assert.ok(readme.includes('## Quick Start'));
  assert.ok(readme.includes('npx qa-core-prcheck check --base origin/main'));
  assert.ok(readme.includes('<!-- A screenshot of the sticky PR comment from a real pull request in this repo would help here. Capture a real run; do not use a generated image. -->'));
  assert.ok(readme.includes('](docs/reference.md)'));
  assert.equal(readme.includes('sprintsynergyhq'), false);
  assert.equal(readme.includes('sdet-muhammadusman'), false);
  assert.equal(readme.includes('## Diff Command'), false);
});

test('the reference keeps the command, CI and release sections and points at repo files from docs/', () => {
  for (const heading of ['## Status', '## Diff Command', '## Select Command', '## Run Command', '## Check Command', '## LLM Ranking (Optional)', '## Comment Command', '## GitHub Action', '## GitLab CI', '## Jenkins', '## License']) {
    assert.ok(reference.includes(heading), heading);
  }
  assert.ok(reference.split('\n').length > 1400);
  assert.ok(reference.includes('](../CHANGELOG.md)'));
  assert.ok(reference.includes('](../action.yml)'));
  assert.ok(reference.includes('](release-acceptance.md)'));
  assert.equal(reference.includes('](docs/'), false);
  assert.equal(reference.includes('sprintsynergyhq'), false);
  assert.equal(reference.includes('sdet-muhammadusman'), false);
  assert.ok(pkg.files.includes('docs/reference.md'));
});
