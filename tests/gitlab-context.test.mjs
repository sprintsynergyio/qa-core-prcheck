import test from 'node:test';
import assert from 'node:assert/strict';
import { noteWebUrl, readMergeRequestContext } from '../dist/gitlab/index.js';

const mr = {
  CI_PIPELINE_SOURCE: 'merge_request_event',
  CI_MERGE_REQUEST_IID: '11',
  CI_MERGE_REQUEST_PROJECT_ID: '5',
  CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '5',
  CI_MERGE_REQUEST_PROJECT_URL: 'https://gitlab.example.com/group/project',
};

test('a same-project merge request is posted, with the note URL prefix', () => {
  const context = readMergeRequestContext(mr);
  assert.equal(context.action, 'post');
  assert.equal(context.projectId, '5');
  assert.equal(context.iid, '11');
  assert.equal(context.webUrl, 'https://gitlab.example.com/group/project/-/merge_requests/11#note_');
});

test('a push pipeline is skipped and a missing source is an error', () => {
  assert.deepEqual(readMergeRequestContext({ CI_PIPELINE_SOURCE: 'push' }), { action: 'skip', reason: 'not a merge request pipeline' });
  assert.equal(readMergeRequestContext({}).action, 'error');
});

test('a fork merge request is skipped before any API call would be made', () => {
  const context = readMergeRequestContext({ ...mr, CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '9' });
  assert.deepEqual(context, { action: 'skip', reason: 'fork merge request, job log only' });
});

test('ids that are not decimal integers are errors', () => {
  assert.equal(readMergeRequestContext({ ...mr, CI_MERGE_REQUEST_IID: '11;rm' }).action, 'error');
  assert.equal(readMergeRequestContext({ ...mr, CI_MERGE_REQUEST_PROJECT_ID: '0' }).action, 'error');
  assert.equal(readMergeRequestContext({ ...mr, CI_MERGE_REQUEST_IID: '' }).action, 'error');
});

test('the printed project URL may be http, and a URL with a user or a line break is dropped', () => {
  assert.equal(noteWebUrl('http://192.168.10.15:3000/namespace/awesome-project', '11'), 'http://192.168.10.15:3000/namespace/awesome-project/-/merge_requests/11#note_');
  assert.equal(noteWebUrl('https://user:secret@gitlab.example.com/group/project', '11'), null);
  assert.equal(noteWebUrl('https://gitlab.example.com/group/project\n', '11'), null);
  assert.equal(noteWebUrl(undefined, '11'), null);
});
