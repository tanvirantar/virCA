export interface ReasoningReviewInput {
  draft: string;
  toolResults?: readonly { name?: string; result?: unknown }[];
}

export interface ReasoningReview {
  acceptable: boolean;
  issues: string[];
  failedToolNames: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Deterministic consistency check between the final user-facing draft and
 * observed tool outcomes. This does not prove correctness; it catches a narrow
 * but important class of unsupported success claims after tool failures.
 */
export function reviewReasoningDraft(input: ReasoningReviewInput): ReasoningReview {
  const draft = String(input.draft ?? '').trim();
  const failedToolNames: string[] = [];
  for (const call of input.toolResults ?? []) {
    const result = call?.result;
    if (!isRecord(result)) continue;
    if (result.error || result.denied || result.cancelled || result.ok === false || result.failed === true) {
      const name = typeof call.name === 'string' && call.name.trim() ? call.name.trim() : 'unknown tool';
      if (!failedToolNames.includes(name)) failedToolNames.push(name);
    }
  }
  const issues: string[] = [];
  if (!draft) issues.push('The final response is empty.');
  const claimsSuccess = /\b(?:completed successfully|successfully completed|all done|everything is done|fully implemented|fixed it|created successfully|tests? (?:all )?passed|build passed|verified successfully)\b/i.test(draft);
  if (failedToolNames.length && claimsSuccess) {
    issues.push('The draft claims success even though one or more tool operations reported failure, denial, or cancellation.');
  }
  return { acceptable: issues.length === 0, issues, failedToolNames };
}

export const validateReasoningDraft = reviewReasoningDraft;
