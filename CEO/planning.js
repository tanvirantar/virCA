/**
 * Strategic Planning
 * Plan 5.03 §10.6
 * Responsibility: Creating strategic plans based on analysis findings.
 */
export class Planning {
    /**
     * Creates a StrategicPlan from a UserRequest and its RequestAnalysis.
     * Plan 5.03 §10.6: Strategic Planning.
     */
    createPlan(request, analysis) {
        const objective = `Complete the requested task: ${request.input.text.trim()}`;
        const scope = analysis.intent;
        const priority = analysis.complexity === 'High' ? 'High' : analysis.complexity === 'Medium' ? 'Medium' : 'Low';
        const constraints = [
            'Strict adherence to organizational hierarchy and delegation rules.',
            'All actions must preserve user-provided scope, priority, and success criteria.',
            'Every delegated action must include verifiable evidence and limitation disclosure.',
            ...(analysis.risks || []),
        ];
        const successCriteria = [
            'Objective fully achieved with documented evidence.',
            'All constraints honored without exception.',
            'Success criteria verified and accepted by CEO.',
        ];
        const dependencies = [];
        const risks = analysis.risks || [];
        return Object.freeze({
            requestId: request.id,
            objective,
            scope,
            priority,
            constraints: Object.freeze(constraints),
            successCriteria: Object.freeze(successCriteria),
            dependencies: Object.freeze(dependencies),
            risks: Object.freeze(risks),
        });
    }
}
//# sourceMappingURL=planning.js.map