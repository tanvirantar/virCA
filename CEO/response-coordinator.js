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
    prepareProgressUpdate(input) {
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
            pendingApprovals: Object.freeze(input.approval !== undefined &&
                input.approval.required &&
                input.approval.state === 'pending'
                ? [`Approval pending for request ${input.approval.requestId}.`]
                : []),
            limitations: Object.freeze([...p.consistencyIssues]),
        });
    }
    /**
     * Prepares the final response from a verified ResultReview plus optional
     * decision/approval context. Completion status is stated exactly as
     * reviewed — never upgraded beyond the evidence.
     */
    prepareFinalResponse(input) {
        if (input.result === undefined) {
            throw new TypeError('prepareFinalResponse requires a verified ResultReview.');
        }
        const r = input.result;
        const status = `Recommendation: ${r.recommendation} (criteria met: ${r.criteriaMet}/${r.criteriaTotal}).`;
        const limitations = [...r.missingEvidence, ...r.inconsistencies];
        const pendingApprovals = input.approval !== undefined && input.approval.required && input.approval.state === 'pending'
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
//# sourceMappingURL=response-coordinator.js.map