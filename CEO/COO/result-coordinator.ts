export function determineHandoffStatus(packageResults: { status: string }[]): string {
  const succeeded = packageResults.filter((r) => r.status === 'completed' || r.status === 'completed_with_warnings').length;
  const total = packageResults.length;
  const awaiting = packageResults.some((r) => r.status === 'awaiting_approval');
  const failedAny = packageResults.some((r) => r.status === 'failed' || r.status === 'denied');
  const warnings = packageResults.some((r) => r.status === 'completed_with_warnings');
  if (awaiting) return 'awaiting_approval';
  if (failedAny && succeeded === 0) return 'failed';
  if (failedAny) return 'partial';
  if (warnings) return 'completed_with_warnings';
  if (succeeded === total) return 'completed';
  return 'partial';
}