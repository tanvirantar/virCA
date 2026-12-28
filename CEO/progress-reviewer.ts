import { assertValidId, type RequestId, type DepartmentToCOOReport } from '@virca/contracts';

/**
 * Consolidated Department-level progress report as relayed by the COO.
 * Modeled on COOToCEOReport (docs/contracts/delegation-and-reporting.md §3.8)
 * plus the milestone/blocker fields required by Plan 5.03 §10.9.
 *
 * Boundary rule: only Tier 2 (COO) → Tier 1 (CEO) reports are accepted here.
 * Direct Department (Tier 3) reports are rejected — CEO never accesses
 * Departments directly (Plan 5.03 §4.2, §7.2).
 */
export interface COOProgressReport {
  readonly fromTier: 2;
  readonly toTier: 1;
  readonly requestId: RequestId;
  readonly departmentReports: readonly DepartmentToCOOReport[];
  readonly milestones: readonly MilestoneReport[];
  readonly blockers: readonly string[];
  readonly completionEstimate?: string | undefined;
  readonly summary: string;
}

export interface MilestoneReport {
  readonly name: string;
  readonly status: 'completed' | 'in-progress' | 'pending' | 'blocked';
  readonly evidence?: readonly string[] | undefined;
}

export type ProgressAssessmentStatus = 'On-track' | 'At-risk' | 'Blocked' | 'Delayed';

/**
 * Result of the CEO's department-level progress review per Plan 5.03 §10.9.
 */
export interface ProgressAssessment {
  readonly requestId: RequestId;
  readonly status: ProgressAssessmentStatus;
  readonly milestonesCompleted: number;
  readonly milestonesTotal: number;
  readonly blockers: readonly string[];
  readonly consistencyIssues: readonly string[];
  readonly recommendation?: string | undefined;
}

/**
 * Department-level Progress Review
 * Plan 5.03 §10.9
 * Responsibility: Reviewing consolidated progress reports from the COO.
 */
export class ProgressReviewer {
  /**
   * Reviews a consolidated progress report received only through the COO
   * boundary (fromTier 2 → toTier 1). Evaluates milestones, completion
   * evidence, blockers, and progress consistency against the report itself.
   */
  public review(report: COOProgressReport): ProgressAssessment {
    // Fail closed: only the COO→CEO boundary is accepted.
    if (report === null || typeof report !== 'object') {
      throw new TypeError('ProgressReviewer accepts only a consolidated COOProgressReport.');
    }
    if (report.fromTier !== 2 || report.toTier !== 1) {
      throw new Error(
        'Hierarchy bypass rejected: CEO accepts progress reports only from the COO (Tier 2 → Tier 1).',
      );
    }
    assertValidId(report.requestId, 'req');

    const milestones = report.milestones ?? [];
    const completed = milestones.filter((m) => m.status === 'completed');
    const blockedMilestones = milestones.filter((m) => m.status === 'blocked');

    const consistencyIssues: string[] = [];
    // Evidence rule: a completed milestone must carry completion evidence.
    for (const m of completed) {
      if (!m.evidence || m.evidence.length === 0) {
        consistencyIssues.push(`Milestone "${m.name}" marked completed without evidence.`);
      }
    }
    // Consistency: blockers reported but no milestone marked blocked is suspicious.
    if (report.blockers.length > 0 && blockedMilestones.length === 0) {
      consistencyIssues.push('Blockers reported but no milestone is marked blocked.');
    }

    let status: ProgressAssessmentStatus;
    let recommendation: string | undefined;
    if (report.blockers.length > 0 || blockedMilestones.length > 0) {
      status = 'Blocked';
      recommendation = 'Escalate blockers through the COO; do not bypass hierarchy.';
    } else if (consistencyIssues.length > 0) {
      status = 'At-risk';
      recommendation = 'Request corrected evidence from the COO before accepting progress.';
    } else if (milestones.length > 0 && completed.length === milestones.length) {
      status = 'On-track';
    } else {
      status = 'On-track';
    }

    return Object.freeze({
      requestId: report.requestId,
      status,
      milestonesCompleted: completed.length,
      milestonesTotal: milestones.length,
      blockers: Object.freeze([...report.blockers]),
      consistencyIssues: Object.freeze(consistencyIssues),
      ...(recommendation !== undefined ? { recommendation } : {}),
    });
  }
}
