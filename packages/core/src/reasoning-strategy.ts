export type ReasoningStrategy =
  | 'direct_answer'
  | 'retrieve_and_verify'
  | 'decompose'
  | 'compare_options'
  | 'debug_hypotheses'
  | 'plan_and_execute'
  | 'clarify';

export interface ReasoningStrategySelection {
  strategy: ReasoningStrategy;
  confidence: number;
  rationale: string;
  guidance: string[];
}

export interface SelectReasoningStrategyOptions {
  prompt: string;
  history?: readonly { role?: string; content?: string }[];
  hasTools?: boolean;
}

const MULTI_STEP = /\b(step[- ]by[- ]step|multi[- ]step|several|multiple|all of|every|complete|end[- ]to[- ]end|implement|build|refactor|migrate|upgrade|finish|continue)\b/i;
const DEBUG = /\b(debug|bug|error|failing|failed|failure|stack trace|regression|broken|not working|doesn't work|why.*(fail|error))\b/i;
const COMPARE = /\b(compare|versus|\bvs\.?\b|trade[- ]offs?|pros and cons|which is better|choose between|alternatives)\b/i;
const RETRIEVE = /\b(latest|current|today|recent|look up|search|find|source|cite|verify|check whether|is it true|what happened)\b/i;
const ACTION = /\b(create|write|edit|fix|add|remove|delete|update|implement|run|execute|deploy|install|generate|change|modify|make|build)\b/i;
const QUESTION = /\b(what|who|when|where|why|how|explain|define|meaning)\b/i;
const AMBIGUOUS = /\b(this|that|it|them|those|same|there)\b/i;

export function selectReasoningStrategy(options: SelectReasoningStrategyOptions): ReasoningStrategySelection {
  const prompt = String(options.prompt ?? '').trim();
  const history = Array.isArray(options.history) ? options.history : [];
  const lower = prompt.toLowerCase();
  const words = prompt.split(/\s+/).filter(Boolean);
  const hasTools = options.hasTools === true;

  if (!prompt) return {
    strategy: 'clarify', confidence: 1,
    rationale: 'No actionable request text is available.',
    guidance: ['Ask one concise question about the intended outcome.'],
  };

  if (DEBUG.test(prompt)) return {
    strategy: 'debug_hypotheses', confidence: 0.9,
    rationale: 'The request describes a defect, failure, or unexpected behavior.',
    guidance: [
      'Reproduce or inspect the reported behavior before changing code.',
      'Form and rank plausible causes using evidence; change one cause at a time.',
      'Check the relevant regression path and report what was and was not verified.',
    ],
  };

  if (COMPARE.test(prompt)) return {
    strategy: 'compare_options', confidence: 0.9,
    rationale: 'The user asks to evaluate alternatives or trade-offs.',
    guidance: [
      'Identify the decision criteria and hard constraints first.',
      'Compare viable options on the same criteria, including material risks and trade-offs.',
      'Give a recommendation only when the evidence supports one; state uncertainty.',
    ],
  };

  if (RETRIEVE.test(prompt)) return {
    strategy: 'retrieve_and_verify', confidence: 0.82,
    rationale: 'The request depends on finding or validating information.',
    guidance: [
      'Gather relevant evidence from authoritative and current sources where needed.',
      'Cross-check important claims and distinguish evidence from inference.',
      'Cite sources for externally retrieved facts and state any remaining uncertainty.',
    ],
  };

  if (ACTION.test(prompt) && (MULTI_STEP.test(prompt) || words.length >= 14)) return {
    strategy: 'plan_and_execute', confidence: 0.86,
    rationale: 'The request combines an action with multiple steps or meaningful execution scope.',
    guidance: [
      'Define the requested outcome, constraints, and acceptance criteria.',
      'Inspect prerequisites, then execute in dependency order; parallelize only independent work.',
      'Preserve completed work on failure and verify each required outcome before reporting completion.',
    ],
  };

  if (MULTI_STEP.test(prompt) || words.length >= 28) return {
    strategy: 'decompose', confidence: 0.78,
    rationale: 'The request has broad scope or multiple deliverables that benefit from decomposition.',
    guidance: [
      'Break the request into a small ordered set of independently checkable outcomes.',
      'Track dependencies, constraints, blockers, and completion state.',
      'Avoid unnecessary ceremony; consolidate results against the original request.',
    ],
  };

  if (words.length <= 2 && history.length === 0 && !QUESTION.test(prompt) && !ACTION.test(prompt)) return {
    strategy: 'clarify', confidence: 0.65,
    rationale: 'The short request has no clear standalone intent or usable prior context.',
    guidance: ['Ask one focused clarification; do not ask for details that can be inferred safely.'],
  };

  if (ACTION.test(prompt)) return {
    strategy: hasTools ? 'plan_and_execute' : 'decompose',
    confidence: 0.72,
    rationale: hasTools
      ? 'The user requests an action and tools are available.'
      : 'The user requests an action, but execution tools are not confirmed.',
    guidance: [
      'Resolve references from conversation history and preserve explicit constraints.',
      hasTools ? 'Inspect before mutating, use only authorized tools, and verify the resulting state.' : 'Explain what can be completed without tools and do not claim external changes.',
    ],
  };

  return {
    strategy: 'direct_answer',
    confidence: 0.8,
    rationale: AMBIGUOUS.test(lower) && history.length > 0
      ? 'A short reference is best resolved using the supplied conversation context.'
      : 'The request is primarily conversational or informational.',
    guidance: [
      'Answer the actual question first using relevant context.',
      'Keep the response proportionate and distinguish facts from assumptions.',
      'Ask for clarification only if missing information materially changes the answer.',
    ],
  };
}

export function formatReasoningStrategy(selection: ReasoningStrategySelection): string {
  return [
    'Selected reasoning approach (internal guidance; do not expose this label unless useful): ' + selection.strategy,
    'Selection rationale: ' + selection.rationale,
    ...selection.guidance.map((item) => '- ' + item),
    'This is a lightweight routing hint, not proof of correctness. Reassess the approach when new evidence or user steering changes the task.',
  ].join('\n');
}

export interface AdaptiveReasoningInput {
  current: ReasoningStrategySelection;
  latestUserMessage?: string;
  latestToolOutcome?: { toolName?: string; result?: unknown };
  newEvidence?: boolean;
}

export function adaptReasoningStrategy(input: AdaptiveReasoningInput): ReasoningStrategySelection {
  const current = input.current;
  const latestUserMessage = String(input.latestUserMessage ?? '').trim();
  const outcome = input.latestToolOutcome?.result as any;
  const failed = !!outcome && typeof outcome === 'object' &&
    (outcome.error != null || outcome.ok === false || outcome.denied === true || outcome.cancelled === true || outcome.failed === true);
  const correction = /\b(actually|instead|correction|change of plan|not that|I meant|rather)\b/i.test(latestUserMessage);
  let next = current;
  let reason = '';
  if (failed) {
    next = selectReasoningStrategy({ prompt: 'Debug the failed tool outcome and determine a safe alternative.', hasTools: true });
    reason = 'A tool outcome failed; switch to evidence-led debugging before any retry or alternative.';
  } else if (correction && latestUserMessage) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The user corrected or redirected the task; re-evaluate the strategy against the latest instruction.';
  } else if (latestUserMessage && DEBUG.test(latestUserMessage)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'New failure evidence requires hypothesis-driven diagnosis.';
  } else if (latestUserMessage && COMPARE.test(latestUserMessage)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The user shifted the task toward evaluating alternatives.';
  } else if (latestUserMessage && RETRIEVE.test(latestUserMessage)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The latest instruction requires fresh information or verification.';
  } else if (latestUserMessage && ACTION.test(latestUserMessage) && MULTI_STEP.test(latestUserMessage)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The task now requires coordinated multi-step execution.';
  } else if (input.newEvidence && current.strategy === 'retrieve_and_verify') {
    next = { ...current, confidence: Math.min(0.95, current.confidence + 0.05) };
    reason = 'New evidence arrived; retain verification mode and cross-check it before concluding.';
  }
  if (!reason || (next.strategy === current.strategy && next.confidence === current.confidence)) return current;
  return { ...next, rationale: reason + ' ' + next.rationale };
}
