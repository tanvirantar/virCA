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
    decide(input) {
        if (input === null || typeof input !== 'object' || input.plan === undefined) {
            throw new TypeError('DecisionManager.decide requires a DecisionInput with a StrategicPlan.');
        }
        const { plan, progress, escalation, userInstruction, cooResponse } = input;
        if (escalation !== undefined && (escalation.fromTier !== 2 || escalation.toTier !== 1)) {
            throw new Error('Hierarchy bypass rejected: escalations are accepted only from the COO (Tier 2 → Tier 1).');
        }
        let decision;
        let rationale;
        let newPriority;
        let userConsultationRequired = false;
        if (userInstruction !== undefined) {
            // A new User instruction at CEO level triggers replanning of direction.
            decision = 'replan';
            rationale = `New User instruction received: "${userInstruction.text}".`;
            userConsultationRequired = false;
        }
        else if (escalation !== undefined) {
            decision = 'escalate-to-user';
            rationale = `COO escalation: ${escalation.reason}.`;
            userConsultationRequired = true;
        }
        else if (progress !== undefined && progress.status === 'Blocked') {
            decision = 'replan';
            rationale = `Progress is Blocked (${progress.blockers.length} blocker(s)); replanning required.`;
        }
        else if (cooResponse !== undefined && cooResponse.status === 'rejected') {
            decision = 'reassess-priority';
            newPriority = 'High';
            rationale = 'COO rejected the directive; priority reassessed to High for reissue.';
        }
        else if (progress !== undefined && progress.status === 'At-risk') {
            decision = 'reassess-priority';
            newPriority = plan.priority === 'High' ? 'High' : 'Medium';
            rationale = 'Progress At-risk due to consistency issues; priority reassessed.';
        }
        else {
            decision = 'continue';
            rationale = 'No escalation, blocker, or new instruction; current plan continues.';
        }
        return Object.freeze({
            requestId: plan.requestId,
            decision,
            rationale,
            ...(newPriority !== undefined ? { newPriority } : {}),
            userConsultationRequired,
        });
    }
}
//# sourceMappingURL=decision-manager.js.map