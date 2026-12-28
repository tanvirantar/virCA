/**
 * Intent and Requirement Analysis
 * Plan 5.03 §10.5
 * Responsibility: Analysis of user intent, requirements, and risks.
 */
export class RequestAnalyzer {
    /**
     * Analyzes a UserRequest to determine intent, type, complexity, and risks.
     * Implementation provides a heuristic-based baseline per Plan 5.03 requirements.
     */
    analyze(request) {
        const text = request.input.text.trim();
        const lowerText = text.toLowerCase();
        // 1. Intent Extraction (Basic: first sentence or first 100 chars)
        const intent = text.split(/[.!?\n]/)[0]?.slice(0, 100) || 'Unknown Intent';
        // 2. Request Type Classification (Heuristic)
        let type = 'Information';
        if (lowerText.includes('fix') || lowerText.includes('bug') || lowerText.includes('patch')) {
            type = 'Maintenance';
        }
        else if (lowerText.includes('research') ||
            lowerText.includes('compare') ||
            lowerText.includes('analyze')) {
            type = 'Research';
        }
        else if (lowerText.includes('create') ||
            lowerText.includes('build') ||
            lowerText.includes('generate')) {
            type = 'Creation';
        }
        else if (lowerText.includes('design') || lowerText.includes('architect')) {
            type = 'Engineering';
        }
        else if (lowerText.includes('project') || lowerText.includes('roadmap')) {
            type = 'Project';
        }
        // 3. Complexity Assessment (Heuristic based on length and keywords)
        let complexity = 'Low';
        if (text.length > 1000 || lowerText.includes('complex') || lowerText.includes('large-scale')) {
            complexity = 'High';
        }
        else if (text.length > 200 || lowerText.includes('detailed')) {
            complexity = 'Medium';
        }
        // 4. Risk Assessment (Detection of destructive or sensitive keywords)
        const identifiedRisks = [];
        if (lowerText.includes('delete') ||
            lowerText.includes('remove') ||
            lowerText.includes('wipe') ||
            lowerText.includes('format')) {
            identifiedRisks.push('Potential destructive operation detected');
        }
        if (lowerText.includes('credential') ||
            lowerText.includes('password') ||
            lowerText.includes('secret') ||
            lowerText.includes('token')) {
            identifiedRisks.push('Sensitive information handling potential');
        }
        const riskLevel = identifiedRisks.length > 1 ? 'High' : identifiedRisks.length === 1 ? 'Medium' : 'Low';
        // 5. Clarification Check
        const clarificationNeeded = text.length < 10 && type === 'Information';
        const clarificationRecommendation = clarificationNeeded
            ? 'The request is too brief for a meaningful response.'
            : undefined;
        return Object.freeze({
            intent,
            type,
            complexity,
            riskLevel,
            requirements: [], // Placeholder for future extraction logic
            risks: Object.freeze(identifiedRisks),
            clarificationNeeded,
            ...(clarificationRecommendation ? { clarificationRecommendation } : {}),
        });
    }
}
//# sourceMappingURL=request-analyzer.js.map