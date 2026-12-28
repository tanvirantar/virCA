/**
 * User Approval Coordination
 * Plan 5.03 §10.11
 * Responsibility: Coordinating workflows for required user approvals.
 *
 * Hard rule (§7.2, §10.11): the CEO never fabricates or assumes User
 * approval. Without an explicit User decision, restricted actions remain
 * 'pending'. This coordinator is not a permission engine and does not run
 * restricted actions itself.
 */
export class ApprovalCoordinator {
    /**
     * Determines whether the proposed action requires User approval.
     * Conservative by design: high-risk, irreversible, restricted-data,
     * paid-service, or scope-changing actions require approval.
     */
    assessApprovalRequired(directive, riskLevel) {
        if (directive.approvalState === 'approved')
            return false;
        if (riskLevel === 'High')
            return true;
        const sensitive = directive.resourcePermissionConstraints.some((c) => /restricted|irreversible|paid|disclosure|scope/i.test(c));
        return sensitive;
    }
    /**
     * Builds the User-facing approval request. Returns an outcome with
     * state 'pending' — approval is never assumed.
     */
    requestApproval(directive, riskLevel) {
        const required = this.assessApprovalRequired(directive, riskLevel);
        if (!required) {
            return Object.freeze({
                requestId: directive.requestReference,
                required: false,
                state: directive.approvalState === 'approved' ? 'approved' : 'not-required',
            });
        }
        return Object.freeze({
            requestId: directive.requestReference,
            required: true,
            pendingRequest: Object.freeze({
                requestId: directive.requestReference,
                action: directive.objective,
                reason: 'This action is high-risk or touches restricted scope.',
                impact: directive.scope,
                risk: directive.dependenciesAndRisks.join('; ') || riskLevel,
            }),
            state: 'pending',
        });
    }
    /**
     * Records an explicit User decision. Only 'approve' yields 'approved';
     * anything else is recorded honestly and never upgraded silently.
     */
    recordUserDecision(outcome, decision) {
        if (!outcome.required) {
            return outcome.state;
        }
        switch (decision) {
            case 'approve':
                return 'approved';
            case 'reject':
            case 'modify':
            case 'cancel':
                return 'pending'; // not approved; routed back via DecisionManager
        }
    }
    /**
     * Derives the approval state to attach to a COO directive, combining the
     * directive's own state with a DecisionRecord. A pending decision that
     * requires User consultation keeps the directive 'pending'.
     */
    resolveApprovalState(directive, decision) {
        if (directive.approvalState === 'approved')
            return 'approved';
        if (decision !== undefined && decision.userConsultationRequired)
            return 'pending';
        return directive.approvalState;
    }
}
//# sourceMappingURL=approval-coordinator.js.map