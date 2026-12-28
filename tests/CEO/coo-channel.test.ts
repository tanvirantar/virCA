import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { COOChannel, type COOResponse } from '../../CEO/coo-channel.js';
import { DirectiveBuilder, type CEODirective } from '../../CEO/directive-builder.js';
import { type StrategicPlan } from '../../CEO/planning.js';
import { type RequestId } from '@virca/contracts';

function createDirective(): CEODirective {
  const plan: StrategicPlan = {
    requestId: 'req_1234567890' as RequestId,
    objective: 'Complete the requested task: Implement feature X.',
    scope: 'Implement feature X.',
    priority: 'Medium',
    constraints: ['No hierarchy bypass.'],
    successCriteria: ['Objective achieved with evidence.'],
    dependencies: [],
    risks: [],
  };
  return new DirectiveBuilder().buildDirective({
    plan,
    expectedOutcome: 'Feature X implemented and verified.',
    approvalState: 'approved',
  });
}

describe('COOChannel', () => {
  const channel = new COOChannel();

  test('delivers a structured CEODirective to the COO endpoint and returns typed response', () => {
    const directive = createDirective();
    let received: CEODirective | undefined;
    const response = channel.sendDirective(directive, (d) => {
      received = d;
      return 'delivered';
    });

    assert.equal(received, directive);
    assert.equal(response.status, 'delivered');
    assert.equal(response.requestReference, 'req_1234567890');
  });

  test('returns rejected status from the COO endpoint', () => {
    const response = channel.sendDirective(createDirective(), () => 'rejected');
    assert.equal(response.status, 'rejected');
  });

  test('returns unavailable when the COO endpoint fails', () => {
    const response = channel.sendDirective(createDirective(), () => {
      throw new Error('COO offline');
    });
    assert.equal(response.status, 'unavailable');
  });

  test('rejects non-directive input fail-closed', () => {
    assert.throws(() => {
      channel.sendDirective({ not: 'a directive' } as unknown as CEODirective, () => 'delivered');
    });
  });

  test('exposes no Department-facing method (CEO talks only to COO)', () => {
    const proto = Object.getOwnPropertyNames(COOChannel.prototype);
    assert.ok(!proto.some((n) => /department/i.test(n)));
  });

  test('receiveCOOResponse preserves the request reference traceability', () => {
    const response: COOResponse = {
      requestReference: 'req_1234567890' as RequestId,
      status: 'delivered',
    };
    const received = channel.receiveCOOResponse(response);
    assert.equal(received.requestReference, 'req_1234567890');
    assert.equal(received.status, 'delivered');
  });
});
