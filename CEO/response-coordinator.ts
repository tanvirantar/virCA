import { type RequestId } from '@virca/contracts';
import { type ProgressAssessment } from './progress-reviewer.js';
import { type DecisionRecord } from './decision-manager.js';
import { type ApprovalOutcome } from './approval-coordinator.js';
import { type ResultReview } from './result-reviewer.js';

export type ResponseKind = 'progress-update' | 'final-response';

/**
 * User-facing response per Plan 5.03 §10.13. Modeled on CEOToUserResponse
 * (docs/contracts/delegation-and-reporting.md §3.9) — Tier 1 → Tier 0 only.
 * Every field is drawn exclusively from verified CEO-level inputs; nothing
 * is invented and no Department is accessed directly.
 */
export interface UserResponse {
  readonly fromTier: 1;
  readonly toTier: 0;
  readonly requestId: RequestId;
  readonly kind: ResponseKind;
  readonly status: string;
  readonly answerText: string;
  readonly evidence: readonly string[];
  readonly blockers: readonly string[];
  readonly pendingApprovals: readonly string[];
  readonly limitations: readonly string[];
}

export interface ResponseInput {
  readonly requestId: RequestId;
  readonly kind: ResponseKind;
  readonly progress?: ProgressAssessment | undefined;
  readonly decision?: DecisionRecord | undefined;
  readonly approval?: ApprovalOutcome | undefined;
  readonly result?: ResultReview | undefined;
}

/**
 * User-facing Response Preparation
 * Plan 5.03 §10.13
 * Responsibility: Preparing all user-facing updates and final responses.
 */
export class ResponseCoordinator {
  /**
   * Prepares a progress update exclusively from a verified ProgressAssessment
   * (which itself came through the COO boundary).
   */
  public prepareProgressUpdate(input: ResponseInput): UserResponse {
    if (input.progress === undefined) {
      throw new TypeError('prepareProgressUpdate requires a verified ProgressAssessment.');
    }
    const p = input.progress;
    return Object.freeze({
      fromTier: 1,
      toTier: 0,
      requestId: input.requestId,
      kind: 'progress-update',
      status: p.status,
      answerText: `Progress: ${p.status}. Milestones completed: ${p.milestonesCompleted}/${p.milestonesTotal}.`,
      evidence: Object.freeze([]),
      blockers: Object.freeze([...p.blockers]),
      pendingApprovals: Object.freeze(
        input.approval !== undefined &&
          input.approval.required &&
          input.approval.state === 'pending'
          ? [`Approval pending for request ${input.approval.requestId}.`]
          : [],
      ),
      limitations: Object.freeze([...p.consistencyIssues]),
    });
  }

  /**
   * Prepares the final response from a verified ResultReview plus optional
   * decision/approval context. Completion status is stated exactly as
   * reviewed — never upgraded beyond the evidence.
   */
  public prepareFinalResponse(input: ResponseInput): UserResponse {
    if (input.result === undefined) {
      throw new TypeError('prepareFinalResponse requires a verified ResultReview.');
    }
    const r = input.result;
    const status = `Recommendation: ${r.recommendation} (criteria met: ${r.criteriaMet}/${r.criteriaTotal}).`;
    const limitations: string[] = [...r.missingEvidence, ...r.inconsistencies];
    const pendingApprovals: string[] =
      input.approval !== undefined && input.approval.required && input.approval.state === 'pending'
        ? [`Approval still pending for request ${input.approval.requestId}.`]
        : [];
    return Object.freeze({
      fromTier: 1,
      toTier: 0,
      requestId: input.requestId,
      kind: 'final-response',
      status,
      answerText: `${r.rationale} ${status}`,
      evidence: Object.freeze([]),
      blockers: Object.freeze(input.progress !== undefined ? [...input.progress.blockers] : []),
      pendingApprovals: Object.freeze(pendingApprovals),
      limitations: Object.freeze(limitations),
    });
  }
}
