export type ConversationIntent = 'conversation' | 'information' | 'decision' | 'delegated_action' | 'uncertain';

export interface ConversationIntentResult {
  intent: ConversationIntent;
  confidence: number;
  signals: string[];
  advisory: true;
}

export interface IntentMessage {
  role?: string;
  content?: unknown;
  metadata?: Record<string, unknown>;
}

const patterns: Array<{ intent: ConversationIntent; pattern: RegExp; signal: string; weight: number }> = [
  { intent: 'delegated_action', pattern: /\b(?:build|create|implement|write|edit|fix|debug|refactor|run|execute|install|deploy|generate|design|make|update|remove|delete|commit|push)\b/i, signal: 'explicit action verb', weight: 3 },
  { intent: 'delegated_action', pattern: /(?:বানাও|তৈরি করো|লিখে দাও|ঠিক করো|সমাধান করো|চালাও|ইমপ্লিমেন্ট করো)|\b(?:koro|kore dao|banao|likhe dao|thik koro|implement koro|chalao)\b/i, signal: 'Bangla/Banglish action phrase', weight: 3 },
  { intent: 'decision', pattern: /\b(?:which should|which one|choose|select|decide|recommend|should i|what do you recommend|pros and cons|trade.?off)\b/i, signal: 'decision request', weight: 3 },
  { intent: 'decision', pattern: /(?:কোনটা|কোনটি|সিদ্ধান্ত|বেছে নেব|কী করা উচিত)|\b(?:konta|konটা|ki kora uchit|select korbo|decision nao)\b/i, signal: 'Bangla/Banglish decision phrase', weight: 3 },
  { intent: 'information', pattern: /(?:^|\s)(?:why|what|when|where|who|how|which|explain|define|tell me|meaning)(?:\b|\s)/i, signal: 'information question', weight: 2 },
  { intent: 'information', pattern: /(?:কেন|কি|কী|কখন|কোথায়|কে|কিভাবে|ব্যাখ্যা করো|মানে কী)|\b(?:keno|ki|kokhon|kothay|ke|kivabe|mane ki|bujhiye bolo)\b/i, signal: 'Bangla/Banglish information question', weight: 2 },
  { intent: 'conversation', pattern: /^(?:hi|hello|hey|thanks|thank you|good morning|good night|হ্যালো|ধন্যবাদ|সুপ্রভাত|শুভরাত্রি)[!. ]*$/i, signal: 'greeting or social exchange', weight: 3 },
];

function hasAffirmativeActionSignal(value: string, pattern: RegExp): boolean {
  const matcher = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  const matches = [...value.matchAll(matcher)];
  return matches.some((match) => {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const before = value.slice(Math.max(0, start - 36), start);
    const after = value.slice(end, Math.min(value.length, end + 24));
    const negatedBefore = /(?:\b(?:do\s+not(?:\s+ever)?|don['’]?t(?:\s+ever)?|does\s+not|doesn['’]?t|did\s+not|didn['’]?t|never|avoid|without|stop|should\s+not|shouldn['’]?t|should\s+never|would\s+not|wouldn['’]?t|might\s+not|may\s+not|shall\s+not|must\s+not|mustn['’]?t|cannot|can['’]?t|not\s+allowed\s+to|refrain\s+from)\s+)$/iu.test(before);
    const negatedAfter = /^\s*(?:না|নয়|নেই|nai|noy|na)(?:\s|$)/iu.test(after) ||
      /^\s+(?:not|na|noy)\b/iu.test(after) ||
      /^\s+(?:koro|korbe|korben|korish|করো|করবেন|করবে)\s+না(?:\s|$)/iu.test(after);
    return !negatedBefore && !negatedAfter;
  });
}

function isShortFollowUp(value: string): boolean {
  const normalized = value.normalize('NFKC').toLocaleLowerCase().trim()
    .replace(/[.!?,;:،।！？।]+$/gu, '')
    .replace(/\s+/g, ' ');
  return /^(?:continue|go on|next|do|yes|ok|okay|why|how|that one|the same|এগিয়ে যাও|চালিয়ে যাও|পরেরটা|কেন|কিভাবে|হ্যাঁ|ঠিক আছে|হুম|egiye jao|chaliye jao|porer ta|hya|ha|thik ache|thik ase)$/iu.test(normalized);
}

export function classifyConversationIntent(
  prompt: string,
  history: readonly IntentMessage[] = [],
): ConversationIntentResult {
  const current = String(prompt ?? '').trim();
  if (!current) return { intent: 'uncertain', confidence: 0, signals: ['empty current turn'], advisory: true };

  const scores = new Map<ConversationIntent, number>();
  const evidence = new Map<ConversationIntent, string[]>();
  for (const item of patterns) {
    const matched = item.intent === 'delegated_action'
      ? hasAffirmativeActionSignal(current, item.pattern)
      : item.pattern.test(current);
    if (!matched) continue;
    scores.set(item.intent, (scores.get(item.intent) ?? 0) + item.weight);
    evidence.set(item.intent, [...(evidence.get(item.intent) ?? []), item.signal]);
  }

  const shortFollowUp = isShortFollowUp(current);
  const informationalFollowUp = /^(?:why|how|কেন|কিভাবে)$/iu.test(current.normalize('NFKC').toLocaleLowerCase().trim().replace(/[.!?,;:،。！？।]+$/gu, ''));
  if (shortFollowUp && !informationalFollowUp) {
    // Use the same normalizer for current and historical turns so punctuation
    // and multilingual acknowledgements cannot break a follow-up chain.
    const previousSubstantive = [...history].reverse().find((message) =>
      message?.role === 'user' && message.metadata?.contextualReference !== true &&
      typeof message.content === 'string' && message.content.trim() &&
      !isShortFollowUp(message.content),
    );
    if (previousSubstantive) {
      const previousText = String(previousSubstantive.content);
      const inherited = patterns
        .filter((item) => item.intent === 'delegated_action' && hasAffirmativeActionSignal(previousText, item.pattern))
        .map((item) => item.signal);
      if (inherited.length) {
        scores.set('delegated_action', Math.max(scores.get('delegated_action') ?? 0, 2));
        evidence.set('delegated_action', [...(evidence.get('delegated_action') ?? []), 'short follow-up chain inherits the latest substantive task context']);
      }
    }
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return { intent: 'uncertain', confidence: 0.25, signals: ['no reliable intent signal; preserve full context'], advisory: true };
  const [intent, top] = ranked[0]!;
  const second = ranked[1]?.[1] ?? 0;
  if (top === second) return { intent: 'uncertain', confidence: 0.35, signals: ['conflicting intent signals'], advisory: true };
  const confidence = Math.max(0.35, Math.min(0.95, 0.45 + (top - second) * 0.12));
  return { intent, confidence, signals: evidence.get(intent) ?? [], advisory: true };
}

export function formatConversationIntentHint(result: ConversationIntentResult): string {
  return [
    'Advisory conversation-intent estimate (heuristic, not authoritative):',
    '- Intent: ' + result.intent,
    '- Confidence: ' + result.confidence.toFixed(2),
    '- Signals: ' + (result.signals.join('; ') || 'none'),
    '- Interpret the complete user request and conversation history yourself. If this estimate conflicts with context, ignore it; never let it override explicit user intent.',
  ].join('\n');
}
