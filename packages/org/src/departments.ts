import { VirError, generateId } from '@virca/core';
import type { RecordStore } from '@virca/persistence';
import { CANONICAL_DEPARTMENTS } from './hierarchy.js';

export { CANONICAL_DEPARTMENTS };

export const CANONICAL_DEPARTMENTS_FROZEN = Object.freeze([...CANONICAL_DEPARTMENTS]);

export interface CapabilityRecord {
  id: string;
  capability: string;
  departmentId: string;
  ownerRole: string;
  deliverable: string;
}

export interface CapabilityCatalog {
  register(input: { capability: string; departmentId: string; ownerRole: string; deliverable: string }): CapabilityRecord;
  assign(capability: string): CapabilityRecord;
  byDepartment(departmentId: string): CapabilityRecord[];
}

function fail(message: string, code = 'ORG_ERROR'): never {
  throw new VirError(message, { code, category: 'validation', retryable: false });
}

function isSlug(v: string): boolean {
  return /^[a-z][a-z0-9-]*$/.test(v);
}

export function createCapabilityCatalog(options: { store: RecordStore }): CapabilityCatalog {
  const store = options.store;
  const collection = 'capabilities';

  function clone<T>(v: T): T {
    return structuredClone(v);
  }

  function all(): CapabilityRecord[] {
    return store.list(collection).map((r) => clone(r as CapabilityRecord));
  }

  return {
    register(input) {
      if (typeof input.capability !== 'string' || !isSlug(input.capability)) {
        fail('capability must be a lowercase slug');
      }
      if (!CANONICAL_DEPARTMENTS.includes(input.departmentId)) {
        fail(`department must be canonical: ${input.departmentId}`);
      }
      if (typeof input.ownerRole !== 'string' || input.ownerRole.trim().length === 0) {
        fail('ownerRole must be non-blank');
      }
      if (all().some((r) => r.capability === input.capability)) {
        throw new VirError(`Capability already owned: ${input.capability}`, { code: 'conflict', category: 'conflict' as never, retryable: false });
      }
      const rec: CapabilityRecord = {
        id: generateId('res'),
        capability: input.capability,
        departmentId: input.departmentId,
        ownerRole: input.ownerRole,
        deliverable: input.deliverable,
      };
      store.put(collection, rec.id, rec);
      return clone(rec);
    },
    assign(capability) {
      const rec = all().find((r) => r.capability === capability);
      if (!rec) {
        throw new VirError(`Unknown capability: ${capability}`, { code: 'NOT_FOUND', category: 'not_found' as never, retryable: false });
      }
      return clone(rec);
    },
    byDepartment(departmentId) {
      return all()
        .filter((r) => r.departmentId === departmentId)
        .sort((a, b) => (a.capability < b.capability ? -1 : a.capability > b.capability ? 1 : 0))
        .map((r) => clone(r));
    },
  };
}