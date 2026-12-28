export function resolveConflict(description: string): { resolved: boolean; rationale: string } {
  if (typeof description !== 'string' || description.trim().length === 0) {
    throw new Error('Conflict description must be non-blank');
  }
  const text = description.trim();
  // A conflict is only considered resolved when the description itself states
  // an explicit resolution decision. Otherwise it remains open for the COO.
  const lower = text.toLowerCase();
  const hasResolutionVerb = /\b(resolved|resolved by|choose|selected|adopted|use)\b/.test(lower);
  if (hasResolutionVerb && /\b(option|approach|plan|decision)\b/.test(lower)) {
    return { resolved: true, rationale: `Resolved per stated decision: ${text}` };
  }
  return { resolved: false, rationale: `Unresolved: ${text}` };
}
