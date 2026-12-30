export interface ReasoningReviewInput {
  draft: string;
  toolResults?: readonly { name?: string; arguments?: unknown; result?: unknown }[];
}

export interface ReasoningReview {
  acceptable: boolean;
  issues: string[];
  failedToolNames: string[];
}

const SUCCESS_CLAIM = /\b(?:completed successfully|successfully completed|all done|everything is done|fully implemented|fixed it|created successfully|tests? (?:all )?(?:have |has |were |are )?passed|tests? (?:are )?passing|test suite (?:has |is )?passed|test suite is green|test run succeeded|tests? succeeded|build (?:has |is )?(?:passed|successful|succeeded|complete)|build (?:completed|finished) successfully|built successfully|build succeeded|compilation succeeded|typecheck passed|verified successfully|verification (?:has )?(?:passed|succeeded|is complete|successful)|independently verified|has been verified|is verified|verification succeeded|checks passed|all work (?:is )?(?:complete|completed|done)|the task is (?:complete|completed|done)|the work is (?:complete|completed|done))\b|(?:সব\s*(?:কাজ|কিছু|টেস্ট|পরীক্ষা).{0,45}(?:শেষ|সম্পন্ন|পাস)|(?:কাজ|সবকিছু).{0,35}সফলভাবে\s*(?:হয়েছে|সম্পন্ন)|যাচাই.{0,30}(?:সম্পন্ন|পাস))|\b(?:shob\s*(?:kaj|kichu|test).{0,45}(?:sesh|complete|pass)|(?:kaj|shobkichu).{0,35}safolbhabe\s*(?:hoyeche|complete)|verify\s*(?:hoyeche|complete|passed))\b/i;
const TEST_PASS_CLAIM = /\b(?:tests? (?:all )?(?:have |has |were |are )?passed|tests? (?:are )?passing|tests? passed successfully|test suite (?:has |is )?passed|test suite is green|test run succeeded|all tests are green|tests? succeeded)\b|(?:সব\s*(?:টেস্ট|পরীক্ষা).{0,25}(?:পাস|সফল)|সব\s*test.{0,25}(?:pass|passed|successful))|\b(?:shob\s*(?:test|tests).{0,25}(?:pass|passed|successful))\b/i;
const BUILD_PASS_CLAIM = /\b(?:build (?:has |is )?(?:passed|successful|succeeded|complete)|build passed|build (?:completed|finished) successfully|built successfully|build succeeded|compilation succeeded|typecheck passed)\b|(?:বিল্ড.{0,25}(?:পাস|সফল|সম্পন্ন))|\bbuild.{0,25}(?:pass|successful|complete|succeeded)\b/i;
const VERIFIED_CLAIM = /\b(?:verified successfully|verification (?:has )?(?:passed|succeeded|is complete|successful)|independently verified|has been verified|is verified|verification succeeded|checks passed)\b|(?:যাচাই.{0,30}(?:হয়েছে|সম্পন্ন|পাস)|ভেরিফাই.{0,30}(?:হয়েছে|সম্পন্ন|পাস))|\b(?:verify|verification).{0,30}(?:hoyeche|complete|passed|succeeded)\b/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeComparableText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
}

/**
 * Match affirmative claims without treating nearby explicit negation as proof.
 * This remains intentionally conservative: ambiguous phrasing is reviewed as a
 * claim rather than silently accepted as a denial.
 */
function hasAffirmativeClaim(text: string, pattern: RegExp): boolean {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
  const matcher = new RegExp(pattern.source, flags);
  for (const match of text.matchAll(matcher)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const prefix = text.slice(Math.max(0, start - 36), start).toLocaleLowerCase();
    const suffix = text.slice(end, Math.min(text.length, end + 24)).toLocaleLowerCase();
    const negatedBefore = /(?:\b(?:not(?:\s+(?:all|every|yet|fully))?|never|no|didn['’]?t|hasn['’]?t|haven['’]?t|cannot|can['’]?t|unable to|shouldn['’]?t|wouldn['’]?t)\b(?:\s+(?:claim|say|report|state|confirm|assert))?|(?:না|হয়নি|হয়নি|পারিনি|সম্ভব হয়নি|সম্ভব হয়নি)|\b(?:hoyni|parini|na)\s*)\s*[,;:—-]*\s*$/iu.test(prefix);
    const negatedAfter = /^\s*[?!.:,;—-]*\s*(?:(?:no|not really|not actually|did not|didn't|does not|doesn't|has not|hasn't|have not|haven't|was not|wasn't|were not|weren't)\b|(?:না|হয়নি|হয়নি|পারিনি|hoyni|parini|na))(?:\s|[।.!?,;:]|$)/iu.test(suffix);
    if (negatedBefore || negatedAfter) continue;
    return true;
  }
  return false;
}

export function isToolFailureResult(result: unknown): boolean {
  if (typeof result === 'string') {
    // Some adapters return plain-text failures instead of structured objects.
    // Require a clear failure prefix to avoid treating ordinary prose as an error.
    return /^\s*(?:error|failed|failure|denied|cancelled|canceled|timeout|timed[_ -]?out)\s*[:—-]/i.test(result);
  }
  if (!isRecord(result)) return false;
  const status = typeof result.status === 'string' ? result.status.trim().toLowerCase() : '';
  return Boolean(
    result.error ||
    result.denied ||
    result.cancelled ||
    result.ok === false ||
    result.success === false ||
    result.failed === true ||
    ['error', 'failed', 'failure', 'cancelled', 'canceled', 'denied', 'timeout', 'timed_out'].includes(status)
  );
}

/**
 * Deterministic consistency check between the final user-facing draft and
 * observed tool outcomes. This does not prove correctness; it catches a narrow
 * but important class of unsupported success claims after tool failures.
 */
export function reviewReasoningDraft(input: ReasoningReviewInput): ReasoningReview {
  const draft = String(input.draft ?? '').trim();
  const failedToolNames: string[] = [];
  const calls = input.toolResults ?? [];
  const stableArguments = (value: unknown): string | undefined => {
    // Compare complete JSON-like argument graphs only. Bound total traversal,
    // reject cycles/non-plain objects, and fail closed on hostile accessors/proxies.
    const seen = new WeakSet<object>();
    let visited = 0;
    const serialize = (current: unknown, depth: number): string | undefined => {
      if (depth > 32 || ++visited > 10_000) return undefined;
      if (current === undefined) return '"[Undefined]"';
      if (current === null || typeof current !== 'object') {
        if (typeof current === 'number' && !Number.isFinite(current)) return JSON.stringify(String(current));
        try {
          const encoded = JSON.stringify(current);
          return encoded === undefined ? undefined : encoded;
        } catch {
          return undefined;
        }
      }
      if (seen.has(current)) return undefined;
      seen.add(current);
      try {
        if (Array.isArray(current)) {
          if (current.length > 1_000) return undefined;
          const items: string[] = [];
          for (const item of current) {
            const encoded = serialize(item, depth + 1);
            if (encoded === undefined) return undefined;
            items.push(encoded);
          }
          return '[' + items.join(',') + ']';
        }
        const prototype = Object.getPrototypeOf(current);
        if (prototype !== Object.prototype && prototype !== null) return undefined;
        const keys = Object.keys(current).sort();
        if (keys.length > 1_000) return undefined;
        const entries: string[] = [];
        for (const key of keys) {
          const encoded = serialize((current as Record<string, unknown>)[key], depth + 1);
          if (encoded === undefined) return undefined;
          entries.push(JSON.stringify(key) + ':' + encoded);
        }
        return '{' + entries.join(',') + '}';
      } catch {
        // Getters and proxy traps are not trusted input; comparison must not throw.
        return undefined;
      } finally {
        seen.delete(current);
      }
    };
    return serialize(value, 0);
  };
  const argumentKeys = new Map<number, string | undefined>();
  const getArgumentKey = (index: number): string | undefined => {
    if (!argumentKeys.has(index)) argumentKeys.set(index, stableArguments(calls[index]?.arguments));
    return argumentKeys.get(index);
  };
  // Walk backwards so each failed call can only be cleared by a later
  // successful call with the exact same tool name and complete argument key.
  // This avoids allocating a suffix slice and rescanning it for every failure.
  const laterSuccessfulOperations = new Set<string>();
  const unresolvedFailures = new Set<number>();
  for (let index = calls.length - 1; index >= 0; index--) {
    const call = calls[index];
    const result = call?.result;
    const operationKey = call?.arguments === undefined ? undefined : getArgumentKey(index);
    const identity = operationKey === undefined ? undefined : JSON.stringify([call?.name, operationKey]);
    if (result !== undefined && result !== null && isToolFailureResult(result)) {
      if (identity === undefined || !laterSuccessfulOperations.has(identity)) unresolvedFailures.add(index);
    }
    if (identity !== undefined && isRecord(result) && isExplicitlySuccessfulToolResult(result)) {
      laterSuccessfulOperations.add(identity);
    }
  }
  for (let index = 0; index < calls.length; index++) {
    if (!unresolvedFailures.has(index)) continue;
    const call = calls[index];
    const name = typeof call?.name === 'string' && call.name.trim() ? call.name.trim() : 'unknown tool';
    if (!failedToolNames.includes(name)) failedToolNames.push(name);
  }
  const issues: string[] = [];
  if (!draft) issues.push('The final response is empty.');
  const claimsSuccess = hasAffirmativeClaim(draft, SUCCESS_CLAIM);
  if (failedToolNames.length && claimsSuccess) {
    issues.push('The draft claims success even though one or more tool operations reported failure, denial, or cancellation.');
  }
  return { acceptable: issues.length === 0, issues, failedToolNames };
}

export const validateReasoningDraft = reviewReasoningDraft;

export interface ReasoningQualityInput extends ReasoningReviewInput {
  userRequest?: string;
  requiredConstraints?: readonly string[];
}

export interface ReasoningQualityReport extends ReasoningReview {
  score: number;
  dimensions: { evidenceConsistency: boolean; completionClaims: boolean; constraintCoverage: boolean; responseClarity: boolean };
  missingConstraints: string[];
}

export function isExplicitlySuccessfulToolResult(result: Record<string, unknown>): boolean {
  if (isToolFailureResult(result)) return false;
  const status = typeof result.status === 'string' ? result.status.trim().toLowerCase() : '';
  return result.ok === true || result.success === true ||
    ['success', 'succeeded', 'passed', 'completed'].includes(status) ||
    result.exitCode === 0 || result.exit_code === 0;
}

function successfulEvidence(toolResults: ReasoningReviewInput['toolResults'], pattern: RegExp): boolean {
  // Tool names come from providers and integrations, so separators vary:
  // "run_tests", "npm test", "pnpm:build", and "tsc --noEmit" are all common.
  // Normalize separators before matching while preserving execution order.
  let latestMatchingResult: unknown;
  let found = false;
  for (const call of toolResults ?? []) {
    const name = String(call?.name ?? '').normalize('NFKC').toLocaleLowerCase();
    const comparableName = name.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
    pattern.lastIndex = 0;
    if (!pattern.test(comparableName)) continue;
    latestMatchingResult = call?.result;
    found = true;
  }
  return found && isRecord(latestMatchingResult) && isExplicitlySuccessfulToolResult(latestMatchingResult);
}

/**
 * Conservative, deterministic final-answer quality gate. It checks only claims
 * that can be compared with explicit request constraints and recorded tool outcomes;
 * it does not pretend to establish factual truth or replace independent tests.
 */
export function reviewReasoningQuality(input: ReasoningQualityInput): ReasoningQualityReport {
  const base = reviewReasoningDraft(input);
  const draft = String(input.draft ?? '').trim();
  const issues = [...base.issues];
  const comparableDraft = ' ' + normalizeComparableText(draft) + ' ';
  const missingConstraints = (input.requiredConstraints ?? []).filter((constraint) => {
    const value = normalizeComparableText(String(constraint ?? ''));
    return value.length > 0 && !comparableDraft.includes(' ' + value + ' ');
  });
  if (missingConstraints.length) issues.push('The response does not explicitly address all supplied constraints: ' + missingConstraints.join('; ') + '.');
  const claimsTestsPassed = hasAffirmativeClaim(draft, TEST_PASS_CLAIM);
  const claimsBuildPassed = hasAffirmativeClaim(draft, BUILD_PASS_CLAIM);
  const claimsVerified = hasAffirmativeClaim(draft, VERIFIED_CLAIM);
  const testsEvidence = successfulEvidence(input.toolResults, /(?:^|_)(?:run_?)?(?:test|tests|vitest|jest|pytest|check)(?:s)?(?:$|_)/i);
  const buildEvidence = successfulEvidence(input.toolResults, /(?:^|_)(?:build|compile|typecheck|tsc)(?:$|_)/i);
  const verificationEvidence = successfulEvidence(input.toolResults, /(?:verify|verification|test|check|lint|build|compile|typecheck|tsc)/i);
  if (claimsTestsPassed && !testsEvidence) issues.push('The response claims tests passed, but no successful test-tool result is recorded.');
  if (claimsBuildPassed && !buildEvidence) issues.push('The response claims the build passed, but no successful build-tool result is recorded.');
  if (claimsVerified && !verificationEvidence) issues.push('The response claims verification, but no successful verification evidence is recorded.');
  const responseClarity = draft.length > 0 && !/(.)\1{9,}/.test(draft);
  if (!responseClarity && draft) issues.push('The response contains an unusually repeated character sequence and may be malformed.');
  const uniqueIssues = [...new Set(issues)];
  const unsupportedCompletionAfterFailure = base.failedToolNames.length > 0 && hasAffirmativeClaim(draft, SUCCESS_CLAIM);
  const dimensions = {
    evidenceConsistency: !unsupportedCompletionAfterFailure,
    completionClaims: !unsupportedCompletionAfterFailure && !(claimsTestsPassed && !testsEvidence) && !(claimsBuildPassed && !buildEvidence) && !(claimsVerified && !verificationEvidence),
    constraintCoverage: missingConstraints.length === 0,
    responseClarity,
  };
  const score = Math.round(Object.values(dimensions).filter(Boolean).length * 25);
  return { acceptable: uniqueIssues.length === 0, issues: uniqueIssues, failedToolNames: base.failedToolNames, score, dimensions, missingConstraints };
}

export const validateReasoningQuality = reviewReasoningQuality;
