export function classifyOperationalShape(workPackages: unknown[]): string {
  if (!Array.isArray(workPackages) || workPackages.length <= 1) return 'single-domain';
  return 'multi-domain';
}