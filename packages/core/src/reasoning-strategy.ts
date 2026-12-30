import { hasAffirmativeMatch } from './negation.js';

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

const MULTI_STEP = /\b(step[- ]by[- ]step|multi[- ]step|several|multiple|all of|every|complete|end[- ]to[- ]end|implement|build|refactor|migrate|upgrade|finish|continue)\b|(?:ধাপে ধাপে|একাধিক|সবগুলো|সম্পূর্ণ|শেষ করো|চালিয়ে যাও|এগিয়ে যাও)|\b(?:step by step|onek kaj|sobgulo|shesh koro|chaliye jao|egiye jao)\b/i;
const DEBUG = /\b(debug|bug|error|failing|failed|failure|stack trace|regression|broken|not working|doesn't work|why.*(fail|error))\b|(?:সমস্যা|ত্রুটি|কাজ করছে না|ব্যর্থ|এরর|বাগ|কেন হচ্ছে না)|\b(?:somossa|kaj korche na|fail hocche|error hocche|bug)\b/i;
const COMPARE = /\b(compare|versus|\bvs\.?\b|trade[- ]offs?|pros and cons|which is better|choose between|alternatives)\b|(?:তুলনা|কোনটা ভালো|সুবিধা অসুবিধা|পার্থক্য)|\b(?:tulona|konta valo|subidha osubidha|parthokko)\b/i;
const RETRIEVE = /\b(latest|current|today|recent|look up|search|find|source|cite|verify|check whether|is it true|what happened)\b|(?:সর্বশেষ|বর্তমান|আজকে|খুঁজে দেখ|যাচাই কর|সূত্র দাও|সত্যি কিনা)|\b(?:sorbosesh|bortoman|ajke|khuje dekho|jachai koro|sotti kina)\b/i;
const ACTION = /\b(create|write|edit|fix|add|remove|delete|update|implement|run|execute|deploy|install|generate|change|modify|make|build)\b|(?:তৈরি কর|লিখে দাও|ঠিক কর|যোগ কর|বাদ দাও|মুছে ফেল|চালাও|বাস্তবায়ন কর|বানাও)|\b(?:toiri koro|likhe dao|thik koro|jog koro|bad dao|muche felo|banao|chalao|bastobayon koro)\b/i;
const QUESTION = /\b(what|who|when|where|why|how|explain|define|meaning)\b|(?:কি|কী|কে|কখন|কোথায়|কেন|কিভাবে|ব্যাখ্যা|মানে)|\b(?:ki|ke|kokhon|kothay|keno|kivabe|bujhiye bolo|mane ki)\b/i;
const SHORT_EXECUTION_CONFIRMATION = /^(?:do|go ahead|proceed|continue|next|yes|ok|okay|koro|kor|chaliye jao|egiye jao|shuru koro|kaj chalu koro|eta koro|eta chalao|hya|ha|thik ache|thik ase|kore felo|করো|চালাও|চালিয়ে যাও|এগিয়ে যাও|শুরু করো|কাজ চালু করো|এটা করো|এটা চালাও|হ্যাঁ|ঠিক আছে|করে ফেলো)$/iu;
const AMBIGUOUS = /\b(this|that|it|them|those|same|there)\b|(?:এটা|ওটা|সেটা|আগেরটা|একইটা)|\b(?:eta|ota|seta|ager ta|eki)\b/i;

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

  if (SHORT_EXECUTION_CONFIRMATION.test(prompt) && history.length > 0 && hasTools) return {
    strategy: 'plan_and_execute', confidence: 0.84,
    rationale: 'A short execution confirmation relies on the preceding conversation and available tools.',
    guidance: [
      'Resolve the confirmation against the latest actionable request and any later corrections in conversation history.',
      'Continue only the still-authorized, unfinished portion; do not repeat completed work or infer new permissions.',
      'Inspect current state before acting and report concrete outcomes and verification status.',
    ],
  };

  if (hasAffirmativeMatch(prompt, DEBUG)) return {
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

  if (hasAffirmativeMatch(prompt, ACTION) && (MULTI_STEP.test(prompt) || words.length >= 14)) return {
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

  if (words.length <= 2 && history.length === 0 && !QUESTION.test(prompt) && !hasAffirmativeMatch(prompt, ACTION)) return {
    strategy: 'clarify', confidence: 0.65,
    rationale: 'The short request has no clear standalone intent or usable prior context.',
    guidance: ['Ask one focused clarification; do not ask for details that can be inferred safely.'],
  };

  if (hasAffirmativeMatch(prompt, ACTION)) return {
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

function isFailedOutcome(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const outcome = value as Record<string, unknown>;
  const status = typeof outcome.status === 'string' ? outcome.status.trim().toLowerCase() : '';
  return Boolean(
    outcome.error ||
    outcome.ok === false ||
    outcome.success === false ||
    outcome.denied === true ||
    outcome.cancelled === true ||
    outcome.failed === true ||
    ['error', 'failed', 'failure', 'cancelled', 'canceled', 'denied', 'timeout', 'timed_out'].includes(status)
  );
}

export function adaptReasoningStrategy(input: AdaptiveReasoningInput): ReasoningStrategySelection {
  const current = input.current;
  const latestUserMessage = String(input.latestUserMessage ?? '').trim();
  const failed = isFailedOutcome(input.latestToolOutcome?.result);
  const correction = /\b(actually|instead|correction|change of plan|not that|I meant|rather)\b|(?:না\s*[,،:-].{0,180}(?:বলতে চেয়েছি|বলেছি|বলতে চেয়েছিলাম|জানতে চেয়েছি|আমার মানে|বোঝাতে চেয়েছি)|(?:আসলে|আমার মানে).{0,120}(?:বলতে চেয়েছি|বলেছি|জানতে চেয়েছি|ভুল হয়েছে)|সংশোধন|ভুল হয়েছে)|\b(?:na[, :-].{0,180}(?:bolte cheyechi|bolechi|amar mane|meant)|ashole.{0,120}(?:bolte cheyechi|bolechi|jante cheyechi|vul hoyeche)|amar mane.{0,120}(?:bolte cheyechi|bolechi|jante cheyechi)|na[, :-].{0,180}(?:jante cheyechi|sudhu.{0,80}meaning))\b/i.test(latestUserMessage);
  let next = current;
  let reason = '';
  if (failed) {
    next = selectReasoningStrategy({ prompt: 'Debug the failed tool outcome and determine a safe alternative.', hasTools: true });
    reason = 'A tool outcome failed; switch to evidence-led debugging before any retry or alternative.';
  } else if (correction && latestUserMessage) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The user corrected or redirected the task; re-evaluate the strategy against the latest instruction.';
  } else if (latestUserMessage && hasAffirmativeMatch(latestUserMessage, DEBUG)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'New failure evidence requires hypothesis-driven diagnosis.';
  } else if (latestUserMessage && COMPARE.test(latestUserMessage)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The user shifted the task toward evaluating alternatives.';
  } else if (latestUserMessage && RETRIEVE.test(latestUserMessage)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The latest instruction requires fresh information or verification.';
  } else if (latestUserMessage && hasAffirmativeMatch(latestUserMessage, ACTION) && MULTI_STEP.test(latestUserMessage)) {
    next = selectReasoningStrategy({ prompt: latestUserMessage, hasTools: true });
    reason = 'The task now requires coordinated multi-step execution.';
  } else if (input.newEvidence && current.strategy === 'retrieve_and_verify') {
    next = { ...current, confidence: Math.min(0.95, current.confidence + 0.05) };
    reason = 'New evidence arrived; retain verification mode and cross-check it before concluding.';
  }
  if (!reason || (next.strategy === current.strategy && next.confidence === current.confidence)) return current;
  return { ...next, rationale: reason + ' ' + next.rationale };
}
