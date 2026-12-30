/**
 * Returns true when a regex match represents an affirmative signal rather than
 * an explicitly negated command. Callers should keep the regex focused on the
 * action/intent phrase they want to classify.
 */
export function hasAffirmativeMatch(value: string, pattern: RegExp): boolean {
  // Use a private, non-sticky matcher so caller state and lastIndex are untouched.
  const flags = pattern.flags.replace(/y/g, '').includes('g')
    ? pattern.flags.replace(/y/g, '')
    : pattern.flags.replace(/y/g, '') + 'g';
  const matcher = new RegExp(pattern.source, flags);
  let match: RegExpExecArray | null;

  while ((match = matcher.exec(value)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const before = value.slice(Math.max(0, start - 72), start);
    const after = value.slice(end, Math.min(value.length, end + 48));
    const negatedBefore = /(?:\b(?:do\s+not(?:\s+(?:ever|just|actually|really))?|don['’]?t(?:\s+(?:ever|just|actually|really))?|does\s+not|doesn['’]?t|did\s+not|didn['’]?t|never|avoid|without|stop|should\s+not|shouldn['’]?t|should\s+never|would\s+not|wouldn['’]?t|might\s+not|may\s+not|shall\s+not|must\s+not|mustn['’]?t|cannot|can['’]?t|not(?:\s+(?:all|every|yet|fully))?|no(?:\s+(?:all|every))?|not\s+allowed\s+to|refrain\s+from|no\s+need\s+to|not\s+necessary\s+to)\s+(?:(?:claim|say|report|state|confirm|assert)\s+(?:(?:the|that|whether)\s+)?)?$/iu.test(before) ||
      /\b(?:do\s+not|don't|doesn't|didn't|can't|cannot|shouldn't|should\s+not)\s+(?:want|need|intend)\s+(?:me\s+to\s+|you\s+to\s+|to\s+)?(?:\w+\s+){0,3}$/iu.test(before);
    const boundary = '(?:[\\s.,!?;:،।]|$)';
    const negatedAfter = new RegExp('^\\s*(?:না|নয়|নেই|nai|noy|na)' + boundary, 'iu').test(after) ||
      /^\\s*[?!.:,;—-]*\\s*(?:(?:no|not(?:\\s+(?:really|actually))?|did not|didn['’]?t|does not|doesn['’]?t|has not|hasn['’]?t|have not|haven['’]?t|was not|wasn['’]?t|were not|weren['’]?t)\\b|(?:হয়নি|হয়নি|পারিনি|hoyni|parini|na))(?:\\s|[।.!?,;:]|$)/iu.test(after) ||
      /^\s+(?:not|na|noy)\b/iu.test(after) ||
      new RegExp('^\\s+(?:koro|korbe|korben|korish|করো|করবেন|করবে)\\s+না' + boundary, 'iu').test(after);
    if (!negatedBefore && !negatedAfter) return true;

    // Guard against zero-length patterns while preserving normal regex semantics.
    if (match[0].length === 0) matcher.lastIndex += 1;
  }
  return false;
}
