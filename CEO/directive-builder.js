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
    buildDirective(input) {
        const { plan } = input;
        return Object.freeze({
            requestReference: plan.requestId,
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
//# sourceMappingURL=directive-builder.js.map