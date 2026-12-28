import { VirError } from '@virca/core';
import type { RecordStore } from '@virca/persistence';
import { createRegistry, type Registry, type RegistryKind } from './registry.js';

function fail(message: string): never {
  throw new VirError(message, { code: 'INVALID_REGISTRY', category: 'validation', retryable: false });
}

function requireString(record: Record<string, unknown>, field: string): void {
  if (typeof record[field] !== 'string' || (record[field] as string).trim().length === 0) {
    fail(`Missing required field: ${field}`);
  }
}

function requireStringArray(record: Record<string, unknown>, field: string): void {
  const v = record[field];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    fail(`Missing required field: ${field}`);
  }
}

function collectionFor(kind: RegistryKind): string {
  switch (kind) {
    case 'model': return 'models';
    case 'provider': return 'providers';
    case 'worker': return 'workers';
    case 'capability': return 'capabilities';
    case 'organization': return 'organizations';
  }
}

function makeValidate(kind: RegistryKind): (record: Record<string, unknown>) => void {
  return (record) => {
    switch (kind) {
      case 'model':
        requireString(record, 'name');
        break;
      case 'provider':
        requireString(record, 'name');
        requireStringArray(record, 'capabilities');
        break;
      case 'worker':
        requireString(record, 'name');
        requireString(record, 'capability');
        requireString(record, 'version');
        break;
      case 'capability':
        requireString(record, 'name');
        break;
      case 'organization':
        requireString(record, 'name');
        break;
    }
  };
}

function make(store: RecordStore, kind: RegistryKind): Registry {
  return createRegistry({ store, collection: collectionFor(kind), kind, validate: makeValidate(kind) });
}

export function modelRegistry(store: RecordStore): Registry {
  return make(store, 'model');
}

export function providerRegistry(store: RecordStore): Registry {
  return make(store, 'provider');
}

export function workerRegistry(store: RecordStore): Registry {
  return make(store, 'worker');
}

export function capabilityRegistry(store: RecordStore): Registry {
  return make(store, 'capability');
}

export function organizationRegistry(store: RecordStore): Registry {
  return make(store, 'organization');
}