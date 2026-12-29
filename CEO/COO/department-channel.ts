import { VirError } from '@virca/core';

export function isDepartmentId(id: string): boolean {
  return typeof id === 'string' && id.startsWith('dept_');
}

export function getDepartmentRuntime(departments: unknown, id: string): { execute: (a: unknown, c?: string, taskId?: string, signal?: AbortSignal, onTaskCreated?: (task: { taskId: string; departmentId: string; capability: string }) => void) => Promise<any> } | undefined {
  if (departments instanceof Map) return departments.get(id) as any;
  if (departments && typeof departments === 'object') {
    const d = departments as Record<string, unknown>;
    if (typeof d.get === 'function') return (d as { get: (id: string) => any }).get(id);
    return d[id] as any;
  }
  return undefined;
}

export function validateDepartmentRecipient(id: string): void {
  if (!isDepartmentId(id)) {
    throw new VirError('COO may address Departments only', { code: 'INVALID_TARGET', category: 'validation', retryable: false });
  }
}