import { UserRequest } from '@virca/contracts';
import { RequestAnalysis } from './request-analyzer.js';

/**
 * Strategic Plan per Plan 5.03 §10.6
 */
export interface StrategicPlan {
  readonly requestId: string;
  readonly objective: string;
  readonly scope: string;
  readonly priority: 'High' | 'Medium' | 'Low';
  readonly constraints: readonly string[];
  readonly successCriteria: readonly string[];
  readonly dependencies: readonly string[];
  readonly risks: readonly string[];
}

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
  public createPlan(request: UserRequest, analysis: RequestAnalysis): StrategicPlan {
    const objective = `Complete the requested task: ${request.input.text.trim()}`;

    const scope = analysis.intent;

    const priority =
      analysis.complexity === 'High' ? 'High' : analysis.complexity === 'Medium' ? 'Medium' : 'Low';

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

    const dependencies: string[] = [];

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
