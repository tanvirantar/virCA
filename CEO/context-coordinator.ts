import { UserRequest } from '@virca/contracts';

/**
 * Context Coordination Result per Plan 5.03 §10.4
 */
export interface ContextBundle {
  readonly requestId: string;
  readonly conversationContext?: string;
  readonly projectContext?: string;
  readonly decisionHistory?: readonly string[];
  readonly userConstraints?: readonly string[];
  readonly knownDependencies?: readonly string[];
  readonly contextReliability: 'High' | 'Medium' | 'Low';
  readonly missingContext?: string[];
  readonly clarificationNeeded: boolean;
  readonly clarificationRecommendation?: string;
}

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
  public determineContext(request: UserRequest): ContextBundle {
    const text = request.input.text.trim().toLowerCase();

    const hasSensitive = /secret|password|credential|token|api[_-]?key/i.test(text);
    const hasDestructive = /delete|remove|wipe|format|destroy/i.test(text);
    const hasProject = /project|roadmap|task|issue/i.test(text);
    const hasConversation = /conversation|chat|discussion/i.test(text);

    const missingContext: string[] = [];
    const smallTalk = /^(hi|hello|hey|thanks|thank you|kemon acho|kemon achen|ok|okay|bye)\b/i.test(text) || text.length <= 2;
    let clarificationNeeded = !smallTalk && (hasSensitive || text.length < 20);
    let clarificationRecommendation: string | undefined;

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

    const contextBundle: ContextBundle = {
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
