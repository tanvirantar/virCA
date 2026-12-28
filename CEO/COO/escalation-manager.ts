export function classifyEscalation(reason: string): string {
  if (typeof reason !== 'string' || reason.trim().length === 0) {
    throw new Error('Escalation reason must be non-blank');
  }
  const lower = reason.toLowerCase();
  if (/approval|permission|user decision/.test(lower)) return 'user-approval-required';
  if (/security|vulnerability|secret|credential/.test(lower)) return 'security-escalation';
  if (/blocked|dependency|prerequisite/.test(lower)) return 'blocked-dependency';
  if (/budget|cost|resource|capacity/.test(lower)) return 'resource-constraint';
  return 'CEO-decision-required';
}
