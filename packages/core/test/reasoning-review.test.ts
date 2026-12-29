import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reviewReasoningDraft } from '../src/index.js';

describe('reasoning review', () => {
  it('rejects a success claim contradicted by a failed tool result', () => {
    const review = reviewReasoningDraft({
      draft: 'Everything is done successfully.',
      toolResults: [{ name: 'write_file', result: { error: 'permission denied' } }],
    });
    assert.equal(review.acceptable, false);
    assert.deepEqual(review.failedToolNames, ['write_file']);
  });

  it('allows an honest partial-result report after tool failure', () => {
    const review = reviewReasoningDraft({
      draft: 'The write was denied, so the file was not changed.',
      toolResults: [{ name: 'write_file', result: { denied: true } }],
    });
    assert.equal(review.acceptable, true);
  });

  it('does not infer failure from successful or opaque tool results', () => {
    const review = reviewReasoningDraft({
      draft: 'The operation completed.',
      toolResults: [{ name: 'read_file', result: { content: 'hello' } }],
    });
    assert.equal(review.acceptable, true);
    assert.deepEqual(review.failedToolNames, []);
  });

  it('rejects empty final drafts', () => {
    assert.equal(reviewReasoningDraft({ draft: '  ' }).acceptable, false);
  });
});
