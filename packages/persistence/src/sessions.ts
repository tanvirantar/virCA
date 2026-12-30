import { randomUUID } from 'node:crypto';
import { VirError } from '@virca/core';
import type { RecordStore } from './store.js';

export type SessionStatus = 'active' | 'interrupted' | 'completed';

export interface SessionMessage {
  id: string;
  role: string;
  content: string;
  createdAt: number;
  metadata?: Record<string, unknown>;
}

export interface SessionRecord {
  id: string;
  title?: string;
  status: SessionStatus;
  messages: SessionMessage[];
  createdAt: number;
  updatedAt: number;
  revision: number;
  metadata?: Record<string, unknown>;
}

export interface CreateSessionInput {
  id?: string;
  title?: string;
  metadata?: Record<string, unknown>;
}

export interface AppendSessionMessageInput {
  role: string;
  content: string;
  id?: string;
  metadata?: Record<string, unknown>;
  expectedRevision?: number;
}

export interface SessionStore {
  create(input?: CreateSessionInput): SessionRecord;
  import(session: SessionRecord): SessionRecord;
  get(id: string): SessionRecord | undefined;
  delete(id: string): boolean;
  list(options?: { status?: SessionStatus; limit?: number }): readonly SessionRecord[];
  append(id: string, input: AppendSessionMessageInput): SessionRecord;
  interrupt(id: string): SessionRecord;
  resume(id: string): SessionRecord;
  complete(id: string): SessionRecord;
  recoverable(): readonly SessionRecord[];
}

export interface SessionStoreOptions {
  store: RecordStore;
  now?: () => number;
  idFactory?: (prefix: string) => string;
}

const COLLECTION = 'agent_sessions';

function fail(code: string, message: string, category: 'validation' | 'not_found' | 'conflict' = 'validation'): never {
  throw new VirError(message, { code, category, retryable: false });
}

function validateSession(value: unknown): SessionRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_SESSION', 'Session must be an object');
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id.trim()) fail('INVALID_SESSION', 'Session id is required');
  if (!['active', 'interrupted', 'completed'].includes(String(v.status))) fail('INVALID_SESSION', 'Session status is invalid');
  if (!Array.isArray(v.messages)) fail('INVALID_SESSION', 'Session messages must be an array');
  if (!Number.isSafeInteger(v.revision) || Number(v.revision) < 1) fail('INVALID_SESSION', 'Session revision is invalid');
  if (typeof v.createdAt !== 'number' || !Number.isFinite(v.createdAt) ||
      typeof v.updatedAt !== 'number' || !Number.isFinite(v.updatedAt) || v.updatedAt < v.createdAt) {
    fail('INVALID_SESSION', 'Session timestamps are invalid');
  }
  if (v.title !== undefined && typeof v.title !== 'string') fail('INVALID_SESSION', 'Session title is invalid');
  if (v.metadata !== undefined && (!v.metadata || typeof v.metadata !== 'object' || Array.isArray(v.metadata))) {
    fail('INVALID_SESSION', 'Session metadata must be an object');
  }
  const messageIds = new Set<string>();
  for (const message of v.messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) fail('INVALID_SESSION', 'Session message is invalid');
    const m = message as Record<string, unknown>;
    if (typeof m.id !== 'string' || !m.id.trim() || typeof m.role !== 'string' || !m.role.trim() ||
        typeof m.content !== 'string' || typeof m.createdAt !== 'number' || !Number.isFinite(m.createdAt) ||
        m.createdAt < v.createdAt || m.createdAt > v.updatedAt) {
      fail('INVALID_SESSION', 'Session message fields are invalid');
    }
    if (messageIds.has(m.id)) fail('INVALID_SESSION', 'Session message ids must be unique');
    messageIds.add(m.id);
    if (m.metadata !== undefined && (!m.metadata || typeof m.metadata !== 'object' || Array.isArray(m.metadata))) {
      fail('INVALID_SESSION', 'Session message metadata must be an object');
    }
  }
  return structuredClone(v) as unknown as SessionRecord;
}

export function createSessionStore(options: SessionStoreOptions): SessionStore {
  const { store } = options;
  const now = options.now ?? Date.now;
  const idFactory = options.idFactory ?? ((prefix: string) => `${prefix}_${randomUUID()}`);

  function read(id: string): SessionRecord {
    if (typeof id !== 'string' || !id.trim()) fail('INVALID_ID', 'Session id must be a non-blank string');
    const value = store.get(COLLECTION, id);
    if (!value) fail('SESSION_NOT_FOUND', `Session not found: ${id}`, 'not_found');
    return validateSession(value);
  }

  function save(session: SessionRecord, expectedRevision: number): SessionRecord {
    const current = store.get(COLLECTION, session.id) as SessionRecord | undefined;
    if (!current || current.revision !== expectedRevision) {
      fail('SESSION_CONFLICT', 'Session changed since it was read; reload before updating', 'conflict');
    }
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
        expectedRevision >= Number.MAX_SAFE_INTEGER) {
      fail('SESSION_REVISION_EXHAUSTED', 'Session revision cannot be safely incremented', 'conflict');
    }
    const next = validateSession({ ...session, revision: expectedRevision + 1, updatedAt: now() });
    if (!store.compareAndSwap(COLLECTION, next.id, expectedRevision, next)) {
      fail('SESSION_CONFLICT', 'Session changed during update; reload before retrying', 'conflict');
    }
    return structuredClone(next);
  }

  function listSessions(listOptions: { status?: SessionStatus; limit?: number } = {}): readonly SessionRecord[] {
    const limit = listOptions.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1) fail('INVALID_LIMIT', 'Session list limit must be a positive integer');
    return store.list(COLLECTION)
      .map(validateSession)
      .filter((session) => !listOptions.status || session.status === listOptions.status)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  return {
    create(input = {}) {
      const id = input.id ?? idFactory('session');
      if (typeof id !== 'string' || !id.trim()) fail('INVALID_ID', 'Session id must be a non-blank string');
      if (store.get(COLLECTION, id)) fail('SESSION_CONFLICT', `Session already exists: ${id}`, 'conflict');
      const timestamp = now();
      const session = validateSession({
        id, title: input.title, metadata: input.metadata, status: 'active',
        messages: [], createdAt: timestamp, updatedAt: timestamp, revision: 1,
      });
      store.put(COLLECTION, id, session);
      return structuredClone(session);
    },
    import(session) {
      const imported = validateSession(session);
      if (store.get(COLLECTION, imported.id) !== undefined) {
        fail('SESSION_CONFLICT', `Session already exists: ${imported.id}`, 'conflict');
      }
      store.put(COLLECTION, imported.id, imported);
      return structuredClone(imported);
    },
    get(id) {
      const value = store.get(COLLECTION, id);
      return value === undefined ? undefined : validateSession(value);
    },
    list: listSessions,
    delete(id) {
      const current = store.get(COLLECTION, id);
      if (current === undefined) return false;
      const session = validateSession(current);
      if (!store.compareAndDelete(COLLECTION, id, session.revision)) {
        fail('SESSION_CONFLICT', 'Session changed during deletion; reload before retrying', 'conflict');
      }
      return true;
    },
    append(id, input) {
      if (typeof input.role !== 'string' || !input.role.trim() || typeof input.content !== 'string' ||
          (input.metadata !== undefined && (!input.metadata || typeof input.metadata !== 'object' || Array.isArray(input.metadata)))) {
        fail('INVALID_MESSAGE', 'Message role, string content and object metadata are required');
      }
      const current = read(id);
      if (current.status === 'completed') fail('SESSION_COMPLETED', 'Cannot append to a completed session', 'conflict');
      if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
        fail('SESSION_CONFLICT', 'Session revision does not match', 'conflict');
      }
      const message: SessionMessage = {
        id: input.id ?? idFactory('message'),
        role: input.role,
        content: input.content,
        createdAt: now(),
        ...(input.metadata ? { metadata: structuredClone(input.metadata) } : {}),
      };
      if (!message.id.trim()) fail('INVALID_MESSAGE', 'Message id must be a non-blank string');
      if (current.messages.some((existing) => existing.id === message.id)) {
        fail('MESSAGE_CONFLICT', `Message already exists in session: ${message.id}`, 'conflict');
      }
      return save({ ...current, messages: [...current.messages, message] }, current.revision);
    },
    interrupt(id) {
      const current = read(id);
      if (current.status === 'completed') return current;
      if (current.status === 'interrupted') return current;
      return save({ ...current, status: 'interrupted' }, current.revision);
    },
    resume(id) {
      const current = read(id);
      if (current.status === 'completed') fail('SESSION_COMPLETED', 'Completed sessions cannot be resumed', 'conflict');
      if (current.status === 'active') return current;
      return save({ ...current, status: 'active' }, current.revision);
    },
    complete(id) {
      const current = read(id);
      if (current.status === 'completed') return current;
      return save({ ...current, status: 'completed' }, current.revision);
    },
    recoverable() {
      return listSessions().filter((session) => session.status === 'active' || session.status === 'interrupted');
    },
  };
}
