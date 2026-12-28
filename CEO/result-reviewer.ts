import {
  assertValidId,
  type RequestId,
  type ArtifactReference,
  type DepartmentToCOOReport,
} from '@virca/contracts';
import { type StrategicPlan } from './planning.js';
import { type CEODirective } from './directive-builder.js';

/**
 * Consolidated final report relayed exclusively by the COO (Tier 2 → Tier 1).
 * Modeled on COOToCEOReport (docs/contracts/delegation-and-reporting.md §3.8).
 * Direct Department (Tier 3) reports are rejected — the CEO never accesses
 * Departments directly (Plan 5.03 §4.2, §7.2).
 */
export interface COOFinalReport {
  readonly fromTier: 2;
  readonly toTier: 1;
  readonly requestId: RequestId;
  readonly overallStatus: 'succeeded' | 'failed' | 'partial';
  readonly departmentReports: readonly DepartmentToCOOReport[];
  readonly deliverables: readonly ArtifactReference[];
  readonly evidence: readonly string[];
  readonly knownLimitations: readonly string[];
  readonly summary: string;
}

export type AcceptanceRecommendation =
  'accept' | 'accept-with-limitations' | 'revision-required' | 'reject';

/**
 * Result of the CEO's final deliverable and evidence review (Plan 5.03 §10.12).
 */
export interface ResultReview {
  readonly requestId: RequestId;
  readonly recommendation: AcceptanceRecommendation;
  readonly criteriaMet: number;
  readonly criteriaTotal: number;
  readonly missingEvidence: readonly string[];
  readonly inconsistencies: readonly string[];
  readonly rationale: string;
}

/**
 * Final Deliverable and Evidence Review
 * Plan 5.03 §10.12
 * Responsibility: Verification of final results and provided evidence.
 *
 * Rules: unsupported completion claims are rejected; incomplete or
 * inconsistent outcomes are identified, never declared complete without
 * evidence.
 */
export class ResultReviewer {
  /**
   * Verifies a consolidated final report (COO boundary only) against the
   * original directive/plan: success criteria, deliverables, and evidence.
   */
  public review(
    report: COOFinalReport,
    directive: CEODirective,
    plan: StrategicPlan,
  ): ResultReview {
    if (report === null || typeof report !== 'object') {
      throw new TypeError('ResultReviewer accepts only a consolidated COOFinalReport.');
    }
    if (report.fromTier !== 2 || report.toTier !== 1) {
      throw new Error(
        'Hierarchy bypass rejected: final results are accepted only from the COO (Tier 2 → Tier 1).',
      );
    }
    assertValidId(report.requestId, 'req');
    if (report.requestId !== directive.requestReference) {
      throw new Error('Report request reference does not match the directive.');
    }

    const inconsistencies: string[] = [];
    const missingEvidence: string[] = [];

    // Success criteria: each must be backed by evidence; unsupported claims rejected.
    const criteria =
      directive.successCriteria.length > 0 ? directive.successCriteria : plan.successCriteria;
    let criteriaMet = 0;
    for (const criterion of criteria) {
      const supported = report.evidence.some((e) =>
        e.toLowerCase().includes(criterion.toLowerCase().slice(0, 24)),
      );
      if (supported) {
        criteriaMet += 1;
      } else {
        missingEvidence.push(`No evidence for success criterion: "${criterion}".`);
      }
    }

    // Deliverables must exist for a succeeded claim.
    if (report.overallStatus === 'succeeded' && report.deliverables.length === 0) {
      inconsistencies.push('Status "succeeded" claimed without any deliverables.');
    }
    // Evidence must exist for a succeeded claim.
    if (report.overallStatus === 'succeeded' && report.evidence.length === 0) {
      inconsistencies.push('Status "succeeded" claimed without completion evidence.');
    }
    if (
      report.overallStatus === 'failed' &&
      report.knownLimitations.length === 0 &&
      report.summary.trim() === ''
    ) {
      inconsistencies.push('Status "failed" without any explanation.');
    }

    let recommendation: AcceptanceRecommendation;
    let rationale: string;
    if (report.overallStatus === 'failed') {
      recommendation = 'reject';
      rationale = 'COO reported overall failure.';
    } else if (inconsistencies.length > 0 || missingEvidence.length > 0) {
      recommendation =
        report.overallStatus === 'partial' ? 'accept-with-limitations' : 'revision-required';
      rationale = 'Completion claim is not fully supported by deliverables/evidence.';
    } else if (report.overallStatus === 'partial' || report.knownLimitations.length > 0) {
      recommendation = 'accept-with-limitations';
      rationale = 'Result accepted with known limitations reported through the COO.';
    } else {
      recommendation = 'accept';
      rationale = 'All success criteria evidenced; deliverables verified via COO report.';
    }

    return Object.freeze({
      requestId: report.requestId,
      recommendation,
      criteriaMet,
      criteriaTotal: criteria.length,
      missingEvidence: Object.freeze(missingEvidence),
      inconsistencies: Object.freeze(inconsistencies),
      rationale,
    });
  }
}
