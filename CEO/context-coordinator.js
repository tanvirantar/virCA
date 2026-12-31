/**
 * Context Selection and Coordination
 * Plan 5.03 §10.4
 * Responsibility: Determining and requesting relevant context selection.
 */
export class ContextCoordinator {
    /**
     * Determines and coordinates relevant context for a UserRequest.
     * Implements a heuristic baseline per Plan 5.03 §10.4.
     */
    determineContext(request) {
        const text = request.input.text.trim().toLowerCase();
        const hasSensitive = /secret|password|credential|token|api[_-]?key/i.test(text);
        const hasDestructive = /delete|remove|wipe|format|destroy/i.test(text);
        const hasProject = /project|roadmap|task|issue/i.test(text);
        const hasConversation = /conversation|chat|discussion/i.test(text);
        const missingContext = [];
        let clarificationNeeded = hasSensitive || text.length < 20;
        let clarificationRecommendation;
        if (hasSensitive) {
            missingContext.push('Sensitive information handling requires explicit user confirmation.');
            clarificationNeeded = true;
            clarificationRecommendation =
                'Sensitive data detected. Please confirm if you want to proceed.';
        }
        if (hasDestructive) {
            missingContext.push('Destructive operation detected. This action may cause data loss.');
            clarificationNeeded = true;
            clarificationRecommendation =
                'Destructive operation detected. Please confirm if you want to proceed.';
        }
        const contextBundle = {
            requestId: request.id,
            ...(hasConversation
                ? { conversationContext: 'Relevant conversation history identified.' }
                : {}),
            ...(hasProject ? { projectContext: 'Project context and dependencies identified.' } : {}),
            decisionHistory: [],
            userConstraints: [],
            knownDependencies: [],
            contextReliability: hasSensitive || hasDestructive ? 'Low' : 'High',
            missingContext,
            clarificationNeeded,
            ...(clarificationRecommendation !== undefined ? { clarificationRecommendation } : {}),
        };
        return Object.freeze(contextBundle);
    }
}
//# sourceMappingURL=context-coordinator.js.map