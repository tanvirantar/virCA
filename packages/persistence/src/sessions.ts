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
const MAX_SESSION_MESSAGES = 10_000;
const MAX_SESSION_MESSAGE_BYTES = 1_048_576;
const MAX_SESSION_TOTAL_BYTES = 16 * 1_048_576;
const MAX_SESSION_ID_LENGTH = 256;
const MAX_SESSION_TITLE_LENGTH = 512;
const MAX_SESSION_METADATA_BYTES = 65_536;
const MAX_SESSION_LIST_LIMIT = 1_000;

function safeTimestamp(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function safeIdentifier(value: string): boolean {
  return value.length > 0 && value.trim().length > 0 && value.length <= MAX_SESSION_ID_LENGTH &&
    !value.includes('/') && !value.includes(String.fromCharCode(92)) && !/[\u0000-\u001f\u007f]/u.test(value);
}

function timestamp(now: () => number): number {
  const value = now();
  if (!safeTimestamp(value)) fail('INVALID_SESSION_TIME', 'Session clock must return a non-negative safe-integer timestamp');
  return value;
}

function fail(code: string, message: string, category: 'validation' | 'not_found' | 'conflict' = 'validation'): never {
  throw new VirError(message, { code, category, retryable: false });
}

function validateSession(value: unknown): SessionRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_SESSION', 'Session must be an object');
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !safeIdentifier(v.id)) fail('INVALID_SESSION', 'Session id contains invalid characters or exceeds 256 characters');
  if (!['active', 'interrupted', 'completed'].includes(String(v.status))) fail('INVALID_SESSION', 'Session status is invalid');
  if (!Array.isArray(v.messages) || v.messages.length > MAX_SESSION_MESSAGES) fail('INVALID_SESSION', `Session messages must contain at most ${MAX_SESSION_MESSAGES} entries`);
  if (!Number.isSafeInteger(v.revision) || Number(v.revision) < 1) fail('INVALID_SESSION', 'Session revision is invalid');
  if (!safeTimestamp(v.createdAt) || !safeTimestamp(v.updatedAt) || v.updatedAt < v.createdAt) {
    fail('INVALID_SESSION', 'Session timestamps are invalid');
  }
  if (v.title !== undefined && (typeof v.title !== 'string' || v.title.length > MAX_SESSION_TITLE_LENGTH)) fail('INVALID_SESSION', 'Session title is invalid');
  const validateMetadata = (metadata: unknown, label: string): void => {
    if (metadata === undefined) return;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) ||
        (Object.getPrototypeOf(metadata) !== Object.prototype && Object.getPrototypeOf(metadata) !== null)) {
      fail('INVALID_SESSION', `${label} must be a plain object`);
    }
    let serialized: string;
    try { serialized = JSON.stringify(metadata); } catch {
      fail('INVALID_SESSION', `${label} must contain JSON-safe values`);
    }
    if (Buffer.byteLength(serialized!, 'utf8') > MAX_SESSION_METADATA_BYTES) {
      fail('INVALID_SESSION', `${label} exceeds the metadata size limit`);
    }
  };
  validateMetadata(v.metadata, 'Session metadata');
  const messageIds = new Set<string>();
  let totalMessageBytes = 0;
  for (const message of v.messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) fail('INVALID_SESSION', 'Session message is invalid');
    const m = message as Record<string, unknown>;
    if (typeof m.id !== 'string' || !safeIdentifier(m.id) || typeof m.role !== 'string' || !m.role.trim() || m.role.length > 128 ||
        typeof m.content !== 'string' || Buffer.byteLength(m.content, 'utf8') > MAX_SESSION_MESSAGE_BYTES || !safeTimestamp(m.createdAt) ||
        m.createdAt < v.createdAt || m.createdAt > v.updatedAt) {
      fail('INVALID_SESSION', 'Session message fields are invalid');
    }
    if (messageIds.has(m.id)) fail('INVALID_SESSION', 'Session message ids must be unique');
    messageIds.add(m.id);
    totalMessageBytes += Buffer.byteLength(m.content as string, 'utf8');
    if (totalMessageBytes > MAX_SESSION_TOTAL_BYTES) fail('INVALID_SESSION', 'Session message history exceeds the total size limit');
    validateMetadata(m.metadata, 'Session message metadata');
  }
  return structuredClone(v) as unknown as SessionRecord;
}

export function createSessionStore(options: SessionStoreOptions): SessionStore {
  const { store } = options;
  const now = options.now ?? Date.now;
  const idFactory = options.idFactory ?? ((prefix: string) => `${prefix}_${randomUUID()}`);

  function read(id: string): SessionRecord {
    if (typeof id !== 'string' || !safeIdentifier(id)) fail('INVALID_ID', 'Session id is invalid');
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
    const next = validateSession({ ...session, revision: expectedRevision + 1, updatedAt: Math.max(session.updatedAt, timestamp(now)) });
    if (!store.compareAndSwap(COLLECTION, next.id, expectedRevision, next)) {
      fail('SESSION_CONFLICT', 'Session changed during update; reload before retrying', 'conflict');
    }
    return structuredClone(next);
  }

  function listSessions(listOptions: { status?: SessionStatus; limit?: number } = {}): readonly SessionRecord[] {
    const limit = listOptions.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SESSION_LIST_LIMIT) fail('INVALID_LIMIT', `Session list limit must be between 1 and ${MAX_SESSION_LIST_LIMIT}`);
    return store.list(COLLECTION)
      .map(validateSession)
      .filter((session) => !listOptions.status || session.status === listOptions.status)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  return {
    create(input = {}) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_SESSION_INPUT', 'Session creation input must be an object');
      const id = input.id ?? idFactory('session');
      if (typeof id !== 'string' || !safeIdentifier(id)) fail('INVALID_ID', 'Session id contains invalid characters or exceeds 256 characters');
      const createdAt = timestamp(now);
      const session = validateSession({
        id, title: input.title, metadata: input.metadata, status: 'active',
        messages: [], createdAt, updatedAt: createdAt, revision: 1,
      });
      if (!store.compareAndSwap(COLLECTION, id, null, session)) {
        fail('SESSION_CONFLICT', `Session already exists or was created concurrently: ${id}`, 'conflict');
      }
      return structuredClone(session);
    },
    import(session) {
      const imported = validateSession(session);
      if (!store.compareAndSwap(COLLECTION, imported.id, null, imported)) {
        fail('SESSION_CONFLICT', `Session already exists or was imported concurrently: ${imported.id}`, 'conflict');
      }
      return structuredClone(imported);
    },
    get(id) {
      if (typeof id !== 'string' || !safeIdentifier(id)) fail('INVALID_ID', 'Session id is invalid');
      const value = store.get(COLLECTION, id);
      return value === undefined ? undefined : validateSession(value);
    },
    list: listSessions,
    delete(id) {
      if (typeof id !== 'string' || !safeIdentifier(id)) fail('INVALID_ID', 'Session id is invalid');
      const current = store.get(COLLECTION, id);
      if (current === undefined) return false;
      const session = validateSession(current);
      if (!store.compareAndDelete(COLLECTION, id, session.revision)) {
        fail('SESSION_CONFLICT', 'Session changed during deletion; reload before retrying', 'conflict');
      }
      return true;
    },
    append(id, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          typeof input.role !== 'string' || !input.role.trim() || input.role.length > 128 ||
          typeof input.content !== 'string' || Buffer.byteLength(input.content, 'utf8') > MAX_SESSION_MESSAGE_BYTES ||
          (input.id !== undefined && (typeof input.id !== 'string' || !input.id.trim() || input.id.length > 256))) {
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
        createdAt: Math.max(current.updatedAt, timestamp(now)),
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      };
      if (typeof message.id !== 'string' || !safeIdentifier(message.id)) fail('INVALID_MESSAGE', 'Message id contains invalid characters or exceeds 256 characters');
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
      return listSessions({ limit: MAX_SESSION_LIST_LIMIT }).filter((session) => session.status === 'active' || session.status === 'interrupted');
    },
  };
}
