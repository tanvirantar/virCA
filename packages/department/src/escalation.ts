import { VirError, generateId } from '@virca/core';
import { currentCorrelation } from '@virca/audit';
import type { TaskStore } from '@virca/taskstore';
import type { OrgRegistry } from '@virca/org';

export interface EscalationRecord {
  readonly id: string;
  readonly taskId: string;
  readonly reason: string;
  readonly requestedBy: string;
  readonly departmentPath: readonly string[];
  readonly correlationId: string;
  readonly createdAt: number;
}

export function escalate(options: {
  taskId: string;
  reason: string;
  requestedBy: string | { id?: string };
  tasks: TaskStore;
  org: OrgRegistry;
  audit?: { record: (input: any) => any };
  clock?: () => number;
}): EscalationRecord {
  const clock = options.clock ?? (() => Date.now());
  const task = options.tasks.get(options.taskId);
  if (!task) {
    throw new VirError('Task not found', { code: 'NOT_FOUND', category: 'not_found' as never, retryable: false });
  }
  if (typeof options.reason !== 'string' || options.reason.trim().length === 0) {
    throw new VirError('Reason must be non-blank', { code: 'INVALID_INPUT', category: 'validation', retryable: false });
  }
  const requestedBy = typeof options.requestedBy === 'string' ? options.requestedBy : String((options.requestedBy as { id?: string })?.id ?? '');
  // task.department is a department id (dept_...) which is the org node id for that department
  const deptPath = options.org.path(task.department as string);
  const record: EscalationRecord = {
    id: generateId('asn'),
    taskId: options.taskId,
    reason: options.reason,
    requestedBy,
    departmentPath: deptPath.map(String),
    correlationId: (currentCorrelation() ?? generateId('cor')),
    createdAt: clock(),
  };
  if (options.audit) {
    try {
      options.audit.record({
        actor: requestedBy,
        action: 'escalate',
        target: options.taskId,
        outcome: 'success',
        correlationId: record.correlationId,
        details: { taskId: options.taskId, reason: options.reason },
      });
    } catch {
      // ignore
    }
  }
  return Object.freeze(record) as EscalationRecord;
}