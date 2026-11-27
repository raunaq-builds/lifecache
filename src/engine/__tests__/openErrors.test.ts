import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyOpenError } from '../../openErrors';

test('ActivityNotFound means no compatible viewer', () => {
  assert.equal(
    classifyOpenError(
      'Error: No Activity found to handle Intent { act=android.intent.action.VIEW dat=content://... typ=application/pdf }',
    ),
    'no-viewer',
  );
  assert.equal(
    classifyOpenError('android.content.ActivityNotFoundException: No Activity found'),
    'no-viewer',
  );
});

test('permission, malformed uri and other failures are NOT no-viewer', () => {
  assert.equal(classifyOpenError('SecurityException: Permission Denial reading uri'), 'other');
  assert.equal(classifyOpenError('FileNotFoundException: /data/... No such file'), 'other');
  assert.equal(classifyOpenError(''), 'other');
});
