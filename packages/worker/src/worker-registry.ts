import { workerRegistry } from '@virca/registry';
import { generateId } from '@virca/core';
import type { RecordStore } from '@virca/persistence';

export interface WorkerRecord {
  id?: string;
  name: string;
  capability: string;
  version: string;
  inputSchemaHint?: string;
  status?: string;
}

export interface WorkerRegistry {
  register(input: { name: string; capability: string; version: string; inputSchemaHint?: string }): WorkerRecord & { id: string };
  get(id: string): (WorkerRecord & { id: string }) | undefined;
  find(capability: string): (WorkerRecord & { id: string })[];
  list(): (WorkerRecord & { id: string })[];
  setStatus(id: string, next: string): void;
}

export function createWorkerRegistry(options: { store: RecordStore }): WorkerRegistry {
  const reg = workerRegistry(options.store);
  function toRec(r: Record<string, unknown>): WorkerRecord & { id: string } {
    const rec: WorkerRecord & { id: string } = {
      id: String(r.workerId ?? r.key ?? r.id),
      name: String(r.name),
      capability: String(r.capability),
      version: String(r.version),
    };
    if (r.inputSchemaHint !== undefined) rec.inputSchemaHint = r.inputSchemaHint as string;
    if (r.status !== undefined) rec.status = r.status as string;
    return rec;
  }
  return {
    register(input) {
      const workerId = generateId('wrk');
      const rec = reg.register({ key: input.name, name: input.name, capability: input.capability, version: input.version, inputSchemaHint: input.inputSchemaHint, workerId });
      return toRec(rec as unknown as Record<string, unknown>);
    },
    get(id) {
      const r = reg.get(id) ?? reg.findByKey(id);
      if (!r) return undefined;
      return toRec(r as unknown as Record<string, unknown>);
    },
    find(capability) {
      return reg.list({ status: 'active' }).map((r) => toRec(r as unknown as Record<string, unknown>)).filter((r) => r.capability === capability);
    },
    list() {
      return reg.list().map((r) => toRec(r as unknown as Record<string, unknown>));
    },
    setStatus(id, next) {
      try {
        const all = reg.list() as any[];
        const rec = all.find((r) => r.workerId === id || r.key === id || r.id === id);
        if (rec) reg.setStatus(rec.id, next as any);
      } catch { /* ignore */ }
    },
  };
}