import { type RequestId } from '@virca/contracts';
import { type StrategicPlan } from './planning.js';
import { type ProgressAssessment } from './progress-reviewer.js';
import { type COOResponse } from './coo-channel.js';

/**
 * Escalation raised by the COO through the official channel (Tier 2 → Tier 1).
 * Plan 5.03 §10.10 input: COO Escalation/Recommendation.
 */
export interface COOEscalation {
  readonly fromTier: 2;
  readonly toTier: 1;
  readonly requestId: RequestId;
  readonly reason: string;
  readonly recommendation?: string | undefined;
}

/**
 * New instruction from the User, re-entering at the CEO level only.
 */
export interface UserInstruction {
  readonly requestId: RequestId;
  readonly text: string;
}

export type DecisionKind =
  'continue' | 'reassess-priority' | 'replan' | 'escalate-to-user' | 'pause' | 'cancel';

/**
 * CEO-level strategic decision record per Plan 5.03 §10.10.
 * Note: this is a decision outcome only — no lifecycle state transitions.
 */
export interface DecisionRecord {
  readonly requestId: RequestId;
  readonly decision: DecisionKind;
  readonly rationale: string;
  /** New priority when reassessed; undefined when unchanged. */
  readonly newPriority?: 'High' | 'Medium' | 'Low' | undefined;
  /** Whether the User must be consulted (clarification/approval). */
  readonly userConsultationRequired: boolean;
}

export interface DecisionInput {
  readonly plan: StrategicPlan;
  readonly progress?: ProgressAssessment | undefined;
  readonly escalation?: COOEscalation | undefined;
  readonly userInstruction?: UserInstruction | undefined;
  readonly cooResponse?: COOResponse | undefined;
}

/**
 * Strategic Decision and Escalation
 * Plan 5.03 §10.10
 * Responsibility: Handling strategic decisions and high-level escalations.
 *
 * Boundary rules: inputs come only from verified CEO-level sources —
 * ProgressAssessment (COO boundary), COO escalation (Tier 2 → 1), or a
 * direct User instruction. The CEO never resolves Department-internal or
 * COO-operational conflicts itself, never ignores User approval needs, and
 * performs no lifecycle persistence here.
 */
export class DecisionManager {
  /**
   * Produces a strategic Decision Record from verified inputs.
   * Fail-closed on malformed input; COO boundary enforced on escalations.
   */
  public decide(input: DecisionInput): DecisionRecord {
    if (input === null || typeof input !== 'object' || input.plan === undefined) {
      throw new TypeError('DecisionManager.decide requires a DecisionInput with a StrategicPlan.');
    }
    const { plan, progress, escalation, userInstruction, cooResponse } = input;
    if (escalation !== undefined && (escalation.fromTier !== 2 || escalation.toTier !== 1)) {
      throw new Error(
        'Hierarchy bypass rejected: escalations are accepted only from the COO (Tier 2 → Tier 1).',
      );
    }

    let decision: DecisionKind;
    let rationale: string;
    let newPriority: 'High' | 'Medium' | 'Low' | undefined;
    let userConsultationRequired = false;

    if (userInstruction !== undefined) {
      // A new User instruction at CEO level triggers replanning of direction.
      decision = 'replan';
      rationale = `New User instruction received: "${userInstruction.text}".`;
      userConsultationRequired = false;
    } else if (escalation !== undefined) {
      decision = 'escalate-to-user';
      rationale = `COO escalation: ${escalation.reason}.`;
      userConsultationRequired = true;
    } else if (progress !== undefined && progress.status === 'Blocked') {
      decision = 'replan';
      rationale = `Progress is Blocked (${progress.blockers.length} blocker(s)); replanning required.`;
    } else if (cooResponse !== undefined && cooResponse.status === 'rejected') {
      decision = 'reassess-priority';
      newPriority = 'High';
      rationale = 'COO rejected the directive; priority reassessed to High for reissue.';
    } else if (progress !== undefined && progress.status === 'At-risk') {
      decision = 'reassess-priority';
      newPriority = plan.priority === 'High' ? 'High' : 'Medium';
      rationale = 'Progress At-risk due to consistency issues; priority reassessed.';
    } else {
      decision = 'continue';
      rationale = 'No escalation, blocker, or new instruction; current plan continues.';
    }

    return Object.freeze({
      requestId: plan.requestId as RequestId,
      decision,
      rationale,
      ...(newPriority !== undefined ? { newPriority } : {}),
      userConsultationRequired,
    });
  }
}
