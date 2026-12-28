import { assertValidId, } from '@virca/contracts';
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
    review(report, directive, plan) {
        if (report === null || typeof report !== 'object') {
            throw new TypeError('ResultReviewer accepts only a consolidated COOFinalReport.');
        }
        if (report.fromTier !== 2 || report.toTier !== 1) {
            throw new Error('Hierarchy bypass rejected: final results are accepted only from the COO (Tier 2 → Tier 1).');
        }
        assertValidId(report.requestId, 'req');
        if (report.requestId !== directive.requestReference) {
            throw new Error('Report request reference does not match the directive.');
        }
        const inconsistencies = [];
        const missingEvidence = [];
        // Success criteria: each must be backed by evidence; unsupported claims rejected.
        const criteria = directive.successCriteria.length > 0 ? directive.successCriteria : plan.successCriteria;
        let criteriaMet = 0;
        for (const criterion of criteria) {
            const supported = report.evidence.some((e) => e.toLowerCase().includes(criterion.toLowerCase().slice(0, 24)));
            if (supported) {
                criteriaMet += 1;
            }
            else {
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
        if (report.overallStatus === 'failed' &&
            report.knownLimitations.length === 0 &&
            report.summary.trim() === '') {
            inconsistencies.push('Status "failed" without any explanation.');
        }
        let recommendation;
        let rationale;
        if (report.overallStatus === 'failed') {
            recommendation = 'reject';
            rationale = 'COO reported overall failure.';
        }
        else if (inconsistencies.length > 0 || missingEvidence.length > 0) {
            recommendation =
                report.overallStatus === 'partial' ? 'accept-with-limitations' : 'revision-required';
            rationale = 'Completion claim is not fully supported by deliverables/evidence.';
        }
        else if (report.overallStatus === 'partial' || report.knownLimitations.length > 0) {
            recommendation = 'accept-with-limitations';
            rationale = 'Result accepted with known limitations reported through the COO.';
        }
        else {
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
//# sourceMappingURL=result-reviewer.js.map