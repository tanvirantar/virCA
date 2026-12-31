import { type RequestId } from '@virca/contracts';
import { type StrategicPlan } from './planning.js';

/**
 * Genuine User approval state. CEO must never fabricate an approval.
 * Plan 5.03 §7.2: without User Approval, restricted/irreversible actions
 * must not be treated as approved.
 */
export type ApprovalState = 'approved' | 'not-required' | 'pending';

/**
 * CEO → COO Directive per Plan 5.03 §16.1 — exactly the 14 approved fields.
 *
 * Authority rules enforced by construction:
 * - No department-selection field exists: Department selection is the COO's
 *   exclusive responsibility (Plan 5.03 §4.1, §10.7).
 * - approvalState reflects only genuine User approval.
 * - deadline is present only when explicitly supplied by the User.
 */
export interface CEODirective {
  /** 1. Request Reference */
  readonly requestReference: RequestId;
  /** 2. Objective */
  readonly objective: string;
  /** 3. Expected Outcome */
  readonly expectedOutcome: string;
  /** 4. Scope */
  readonly scope: string;
  /** 5. Exclusions */
  readonly exclusions: readonly string[];
  /** 6. Requirements */
  readonly requirements: readonly string[];
  /** 7. Constraints */
  readonly constraints: readonly string[];
  /** 8. Strategic Priority */
  readonly strategicPriority: 'High' | 'Medium' | 'Low';
  /** 9. Success Criteria */
  readonly successCriteria: readonly string[];
  /** 10. Capability Requirements */
  readonly capabilityRequirements: readonly string[];
  /** 11. Dependencies / Risks */
  readonly dependenciesAndRisks: readonly string[];
  /** 12. Resource / Permission Constraints */
  readonly resourcePermissionConstraints: readonly string[];
  /** 13. Approval State / Conditions */
  readonly approvalState: ApprovalState;
  /** 14. Deadline — only when explicitly supplied by the User */
  readonly deadline?: string | undefined;
}

export interface DirectiveBuildInput {
  readonly plan: StrategicPlan;
  readonly expectedOutcome: string;
  readonly exclusions?: readonly string[] | undefined;
  readonly requirements?: readonly string[] | undefined;
  readonly capabilityRequirements?: readonly string[] | undefined;
  readonly resourcePermissionConstraints?: readonly string[] | undefined;
  readonly approvalState: ApprovalState;
  /** Must be an explicit User-supplied deadline; omitted otherwise. */
  readonly deadline?: string | undefined;
}

/**
 * COO Directive Construction
 * Plan 5.03 §10.7 / §16.1
 * Responsibility: Transforming strategic plans into COO-ready directives.
 */
export class DirectiveBuilder {
  /**
   * Converts an approved StrategicPlan into the structured 14-field CEO→COO
   * directive defined by Plan 5.03 §16.1.
   */
  public buildDirective(input: DirectiveBuildInput): CEODirective {
    const { plan } = input;

    return Object.freeze({
      requestReference: plan.requestId as RequestId,
      objective: plan.objective,
      expectedOutcome: input.expectedOutcome,
      scope: plan.scope,
      exclusions: Object.freeze([...(input.exclusions ?? [])]),
      requirements: Object.freeze([...(input.requirements ?? [])]),
      constraints: Object.freeze([...plan.constraints]),
      strategicPriority: plan.priority,
      successCriteria: Object.freeze([...plan.successCriteria]),
      capabilityRequirements: Object.freeze([...(input.capabilityRequirements ?? [])]),
      dependenciesAndRisks: Object.freeze([...plan.dependencies, ...plan.risks]),
      resourcePermissionConstraints: Object.freeze([
        ...(input.resourcePermissionConstraints ?? []),
      ]),
      approvalState: input.approvalState,
      ...(input.deadline !== undefined ? { deadline: input.deadline } : {}),
    });
  }
}
