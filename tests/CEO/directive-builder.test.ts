import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DirectiveBuilder } from '../../CEO/directive-builder.js';
import { type StrategicPlan } from '../../CEO/planning.js';
import { type RequestId } from '@virca/contracts';

function createMockPlan(overrides: Partial<StrategicPlan> = {}): StrategicPlan {
  return {
    requestId: 'req_1234567890' as RequestId,
    objective: 'Complete the requested task: Implement feature X.',
    scope: 'Implement feature X.',
    priority: 'Medium',
    constraints: ['No hierarchy bypass.'],
    successCriteria: ['Objective achieved with evidence.'],
    dependencies: [],
    risks: ['Possible delay.'],
    ...overrides,
  };
}

describe('DirectiveBuilder', () => {
  const builder = new DirectiveBuilder();

  test('builds a directive with all 14 approved fields', () => {
    const plan = createMockPlan();
    const directive = builder.buildDirective({
      plan,
      expectedOutcome: 'Feature X implemented and verified.',
      exclusions: ['No changes to unrelated modules.'],
      requirements: ['Use existing contracts.'],
      capabilityRequirements: ['Engineering capability.'],
      resourcePermissionConstraints: ['Local-only execution.'],
      approvalState: 'approved',
      deadline: '2026-12-31T00:00:00Z',
    });

    assert.equal(directive.requestReference, 'req_1234567890');
    assert.equal(directive.objective, plan.objective);
    assert.equal(directive.expectedOutcome, 'Feature X implemented and verified.');
    assert.equal(directive.scope, plan.scope);
    assert.deepEqual([...directive.exclusions], ['No changes to unrelated modules.']);
    assert.deepEqual([...directive.requirements], ['Use existing contracts.']);
    assert.deepEqual([...directive.constraints], ['No hierarchy bypass.']);
    assert.equal(directive.strategicPriority, 'Medium');
    assert.deepEqual([...directive.successCriteria], ['Objective achieved with evidence.']);
    assert.deepEqual([...directive.capabilityRequirements], ['Engineering capability.']);
    assert.deepEqual([...directive.dependenciesAndRisks], ['Possible delay.']);
    assert.deepEqual([...directive.resourcePermissionConstraints], ['Local-only execution.']);
    assert.equal(directive.approvalState, 'approved');
    assert.equal(directive.deadline, '2026-12-31T00:00:00Z');
  });

  test('omits deadline when not explicitly supplied by the User', () => {
    const directive = builder.buildDirective({
      plan: createMockPlan(),
      expectedOutcome: 'Outcome.',
      approvalState: 'not-required',
    });
    assert.equal('deadline' in directive, false);
  });

  test('reflects pending approval state without fabricating approval', () => {
    const directive = builder.buildDirective({
      plan: createMockPlan(),
      expectedOutcome: 'Outcome.',
      approvalState: 'pending',
    });
    assert.equal(directive.approvalState, 'pending');
  });

  test('contains no department-selection field (COO selects Departments)', () => {
    const directive = builder.buildDirective({
      plan: createMockPlan(),
      expectedOutcome: 'Outcome.',
      approvalState: 'approved',
    });
    assert.equal('department' in directive, false);
    assert.equal('departments' in directive, false);
    assert.equal('departmentSelection' in directive, false);
  });

  test('result is frozen', () => {
    const directive = builder.buildDirective({
      plan: createMockPlan(),
      expectedOutcome: 'Outcome.',
      approvalState: 'approved',
    });
    assert.ok(Object.isFrozen(directive));
  });
});
