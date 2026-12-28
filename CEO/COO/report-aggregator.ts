import { validateDepartmentToCOOReport } from '@virca/contracts';

export function aggregateReports(reports: unknown[]): readonly unknown[] {
  const validated = reports.filter(Boolean).map((r) => validateDepartmentToCOOReport(r));
  return Object.freeze(validated);
}