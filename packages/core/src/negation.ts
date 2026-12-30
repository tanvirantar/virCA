/**
 * Returns true when a regex match represents an affirmative signal rather than
 * an explicitly negated command. Callers should keep the regex focused on the
 * action/intent phrase they want to classify.
 */
export function hasAffirmativeMatch(value: string, pattern: RegExp): boolean {
  const matcher = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  return [...value.matchAll(matcher)].some((match) => {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const before = value.slice(Math.max(0, start - 72), start);
    const negatedBefore = /(?:\b(?:do\s+not(?:\s+(?:ever|just|actually|really))?|don['’]?t(?:\s+(?:ever|just|actually|really))?|does\s+not|doesn['’]?t|did\s+not|didn['’]?t|never|avoid|without|stop|should\s+not|shouldn['’]?t|should\s+never|would\s+not|wouldn['’]?t|might\s+not|may\s+not|shall\s+not|must\s+not|mustn['’]?t|cannot|can['’]?t|not\s+allowed\s+to|refrain\s+from|no\s+need\s+to|not\s+necessary\s+to)\s+)$/iu.test(before) ||
      /\b(?:do\s+not|don't|doesn't|didn't|can't|cannot|shouldn't|should\s+not)\s+(?:want|need|intend)\s+(?:me\s+to\s+|you\s+to\s+|to\s+)?(?:\w+\s+){0,3}$/iu.test(before);
    const boundary = String.raw`(?:[\s.,!?;:،।]|$)`;
    const negatedAfter = new RegExp('^\\s*(?:না|নয়|নেই|nai|noy|na)' + boundary, 'iu').test(after) ||
      /^\\s+(?:not|na|noy)\\b/iu.test(after) ||
      new RegExp('^\\s+(?:koro|korbe|korben|korish|করো|করবেন|করবে)\\s+না' + boundary, 'iu').test(after);
    return !negatedBefore && !negatedAfter;
  });
}
