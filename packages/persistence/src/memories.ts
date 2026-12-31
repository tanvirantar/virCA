import { randomUUID } from 'node:crypto';
import { VirError } from '@virca/core';
import type { RecordStore } from './store.js';

export type MemoryKind = 'fact' | 'preference' | 'decision' | 'project' | 'task_outcome';
export type MemoryScope = 'global' | 'project' | 'session';

export interface MemoryRecord {
  id: string;
  content: string;
  kind: MemoryKind;
  scope: MemoryScope;
  scopeId?: string;
  importance: number;
  confidence: number;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  expiresAt?: number;
  accessCount: number;
  lastAccessedAt?: number;
  source?: string;
  supersedes?: string;
  supersededBy?: string;
  forgottenAt?: number;
  /** Monotonic revision for atomic updates; legacy records are treated as revision 1. */
  revision?: number;
}

export interface CreateMemoryInput {
  id?: string;
  content: string;
  kind?: MemoryKind;
  scope?: MemoryScope;
  scopeId?: string;
  importance?: number;
  confidence?: number;
  tags?: string[];
  expiresAt?: number;
  source?: string;
  supersedes?: string;
}

export interface MemoryStore {
  remember(input: CreateMemoryInput): { memory: MemoryRecord; created: boolean };
  create(input: CreateMemoryInput): MemoryRecord;
  get(id: string): MemoryRecord | undefined;
  update(id: string, patch: Partial<Pick<MemoryRecord, 'content' | 'kind' | 'scope' | 'scopeId' | 'importance' | 'confidence' | 'tags' | 'expiresAt' | 'source'>>): MemoryRecord;
  forget(id: string): boolean;
  recall(query: string, options?: { scope?: MemoryScope; scopeId?: string; projectScopeId?: string; sessionScopeId?: string; includeScopes?: MemoryScope[]; limit?: number; minImportance?: number; recencyHalfLifeMs?: number }): readonly MemoryRecord[];
  list(options?: { scopeId?: string; scope?: MemoryScope; limit?: number; includeExpired?: boolean; includeForgotten?: boolean }): readonly MemoryRecord[];
}

const COLLECTION = 'agent_memories';
const MAX_MEMORY_CONTENT_BYTES = 65_536;
const MAX_MEMORY_TAGS = 64;
const MAX_MEMORY_TAG_LENGTH = 128;
const MAX_MEMORY_RECORDS = 50_000;
const MAX_MEMORY_LIST_LIMIT = 1_000;
const MAX_MEMORY_QUERY_BYTES = 4_096;
const KINDS: MemoryKind[] = ['fact', 'preference', 'decision', 'project', 'task_outcome'];
const SCOPES: MemoryScope[] = ['global', 'project', 'session'];
const NEGATION_TERMS = new Set(['not', 'no', 'never', 'cannot', 'না', 'নয়', 'নেই', 'na', 'noy', 'nei', 'nai']);

function hasNegation(value: string): boolean {
  if (/\b(?:don't|doesn't|can't|won't)\b/i.test(value)) return true;
  for (const term of terms(value)) if (NEGATION_TERMS.has(term)) return true;
  return false;
}

function validMemoryId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256 &&
    !value.includes('/') && !value.includes(String.fromCharCode(92)) && !/[\\u0000-\\u001f\\u007f]/u.test(value);
}

function validTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function bad(code: string, message: string): never {
  throw new VirError(message, { code, category: 'validation', retryable: false });
}

function validateCreateInput(input: unknown): asserts input is CreateMemoryInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    bad('INVALID_MEMORY', 'Memory input must be an object');
  }
  const value = input as Record<string, unknown>;
  if (value.id !== undefined && !validMemoryId(value.id)) bad('INVALID_MEMORY', 'Memory id contains invalid characters or exceeds 256 characters');
  if (typeof value.content !== 'string' || Buffer.byteLength(value.content, 'utf8') > MAX_MEMORY_CONTENT_BYTES) {
    bad('INVALID_MEMORY', 'Memory content must be a string');
  }
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.length > MAX_MEMORY_TAGS ||
      !value.tags.every((tag) => typeof tag === 'string' && tag.trim().length > 0 && tag.length <= MAX_MEMORY_TAG_LENGTH))) {
    bad('INVALID_MEMORY', 'Memory tags must be an array of strings');
  }
  for (const field of ['id', 'scopeId', 'source', 'supersedes'] as const) {
    if (value[field] !== undefined && (typeof value[field] !== 'string' || value[field].length > (field === 'source' ? 512 : 256))) {
      bad('INVALID_MEMORY', field + ' must be a string');
    }
  }
}

function check(value: unknown): MemoryRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('INVALID_MEMORY', 'Memory must be an object');
  const memory = value as Record<string, unknown>;
  if (!validMemoryId(memory.id) || typeof memory.content !== 'string' || !memory.content.trim() || Buffer.byteLength(memory.content, 'utf8') > MAX_MEMORY_CONTENT_BYTES) {
    bad('INVALID_MEMORY', 'Memory id and content are required');
  }
  if (!KINDS.includes(memory.kind as MemoryKind) || !SCOPES.includes(memory.scope as MemoryScope)) {
    bad('INVALID_MEMORY', 'Invalid memory kind or scope');
  }
  if (memory.scopeId !== undefined && (typeof memory.scopeId !== 'string' || !memory.scopeId.trim() || memory.scopeId.length > 256 || memory.scopeId.includes('/') || memory.scopeId.includes(String.fromCharCode(92)) || /[\\u0000-\\u001f\\u007f]/u.test(memory.scopeId))) {
    bad('INVALID_MEMORY', 'scopeId must be a valid non-blank identifier');
  }
  if (memory.scope !== 'global' && (typeof memory.scopeId !== 'string' || !memory.scopeId.trim())) {
    bad('INVALID_MEMORY', 'Scoped memory requires scopeId');
  }
  if (typeof memory.importance !== 'number' || !Number.isFinite(memory.importance) || memory.importance < 0 || memory.importance > 1 ||
      typeof memory.confidence !== 'number' || !Number.isFinite(memory.confidence) || memory.confidence < 0 || memory.confidence > 1) {
    bad('INVALID_MEMORY', 'Importance and confidence must be between 0 and 1');
  }
  if (!Array.isArray(memory.tags) || memory.tags.length > MAX_MEMORY_TAGS || !memory.tags.every((tag) => typeof tag === 'string' && tag.trim().length > 0 && tag.length <= MAX_MEMORY_TAG_LENGTH) ||
      !validTimestamp(memory.createdAt) || !validTimestamp(memory.updatedAt) || memory.updatedAt < memory.createdAt || !Number.isSafeInteger(memory.accessCount)) {
    bad('INVALID_MEMORY', 'Invalid memory metadata');
  }
  if (memory.supersedes !== undefined && !validMemoryId(memory.supersedes)) {
    bad('INVALID_MEMORY', 'supersedes must be a non-blank memory id');
  }
  if (memory.supersededBy !== undefined && !validMemoryId(memory.supersededBy)) {
    bad('INVALID_MEMORY', 'supersededBy must be a non-blank memory id');
  }
  if (memory.expiresAt !== undefined && !validTimestamp(memory.expiresAt)) {
    bad('INVALID_MEMORY', 'expiresAt must be a finite timestamp');
  }
  if (memory.revision !== undefined && (!Number.isSafeInteger(memory.revision) || Number(memory.revision) < 1)) {
    bad('INVALID_MEMORY', 'Memory revision must be a positive safe integer');
  }
  if (memory.forgottenAt !== undefined && !validTimestamp(memory.forgottenAt)) {
    bad('INVALID_MEMORY', 'forgottenAt must be a finite timestamp');
  }
  if (typeof memory.accessCount !== 'number' || memory.accessCount < 0 || (memory.lastAccessedAt !== undefined && (!validTimestamp(memory.lastAccessedAt) || memory.lastAccessedAt < memory.createdAt))) {
    bad('INVALID_MEMORY', 'Invalid memory access metadata');
  }
  return structuredClone({ ...memory, revision: memory.revision ?? 1 }) as unknown as MemoryRecord;
}

function terms(value: string): Set<string> {
  return new Set(value.toLowerCase().normalize('NFKC').split(/[^a-z0-9_\u0980-\u09FF-]+/i).filter((term) => term.length > 1));
}

const RETRIEVAL_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'how', 'i', 'in',
  'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'please', 'the', 'this', 'to', 'us',
  'was', 'we', 'what', 'when', 'where', 'which', 'who', 'why', 'with', 'you', 'your',
  'আমার', 'আমি', 'এটা', 'ওটা', 'কি', 'কী', 'কেন', 'কিভাবে', 'কোন', 'কোনটা', 'এবং', 'এর',
  'থেকে', 'জন্য', 'হলো', 'হয়', 'হয়', 'করো', 'করুন', 'দাও', 'দিয়ে', 'নিয়ে',
  'ami', 'amar', 'eta', 'ota', 'ki', 'kivabe', 'keno', 'kon', 'ebong', 'theke', 'jonno',
]);

const CONCEPT_GROUPS: readonly string[][] = [
  ['concise', 'brief', 'short', 'compact', 'সংক্ষিপ্ত', 'ছোট', 'short'],
  ['detailed', 'thorough', 'comprehensive', 'বিস্তারিত', 'বিস্তর'],
  ['error', 'bug', 'failure', 'ত্রুটি', 'সমস্যা', 'ভুল'],
  ['build', 'create', 'make', 'implement', 'তৈরি', 'বানাও', 'নির্মাণ'],
  ['continue', 'proceed', 'resume', 'চালিয়ে', 'এগিয়ে', 'অব্যাহত'],
  ['compare', 'comparison', 'versus', 'তুলনা', 'পার্থক্য'],
  ['memory', 'remember', 'recall', 'মনে', 'স্মৃতি'],
];

function retrievalTerms(value: string): Set<string> {
  const source = [...terms(value)].filter((term) => !RETRIEVAL_STOP_WORDS.has(term));
  const expanded = new Set(source);
  for (const group of CONCEPT_GROUPS) {
    if (source.some((term) => group.includes(term))) for (const alias of group) expanded.add(alias);
  }
  return expanded;
}

function relevance(query: string, memory: MemoryRecord, timestamp: number, recencyHalfLifeMs: number): number {
  const queryTerms = retrievalTerms(query);
  if (queryTerms.size === 0) return 0;
  const memoryTerms = retrievalTerms(memory.content + ' ' + memory.tags.join(' '));
  let overlap = 0;
  for (const term of queryTerms) if (memoryTerms.has(term)) overlap++;
  // Relevance is a hard gate; metadata cannot surface unrelated memories.
  if (overlap === 0) return 0;
  // Filter contradictory preferences only when the query itself makes a
  // preference assertion. Neutral topic queries may legitimately retrieve both.
  const explicitPolarity = hasNegation(query) ||
    /\b(?:prefer|prefers|preferred|like|likes|want|wants|don't|doesn't|cannot)\b/i.test(query) ||
    /(?:পছন্দ|চাই|চায়|চায়|ভালো লাগে)/u.test(query) || /\b(?:chai|chay|pochondo|valo lage)\b/i.test(query);
  if (explicitPolarity && hasNegation(query) !== hasNegation(memory.content)) return 0;
  // Long, mixed-topic prompts should not retrieve a memory from one incidental
  // shared word; short, focused queries remain eligible.
  if (queryTerms.size >= 5 && overlap / queryTerms.size < 0.12) return 0;
  const lexical = overlap / Math.sqrt(queryTerms.size * Math.max(1, memoryTerms.size));
  const age = Math.max(0, timestamp - memory.updatedAt);
  const recency = Math.pow(0.5, age / recencyHalfLifeMs);
  return lexical * 0.72 + memory.importance * 0.1 + memory.confidence * 0.08 + recency * 0.1;
}

export function createPersistentMemoryStore(options: {
  store: RecordStore;
  now?: () => number;
  idFactory?: () => string;
}): MemoryStore {
  const now = options.now ?? Date.now;
  const makeId = options.idFactory ?? (() => `memory_${randomUUID()}`);
  const readClock = (): number => {
    const value = now();
    if (!validTimestamp(value)) bad('INVALID_MEMORY_TIME', 'Memory clock must return a non-negative safe-integer timestamp');
    return value;
  };
  const get = (id: string): MemoryRecord | undefined => {
    const value = options.store.get(COLLECTION, id);
    return value === undefined ? undefined : check(value);
  };

  const saveRevision = (previous: MemoryRecord, candidate: Omit<MemoryRecord, 'revision'> | MemoryRecord): MemoryRecord => {
    const raw = options.store.get(COLLECTION, previous.id) as Record<string, unknown> | undefined;
    if (!raw) bad('MEMORY_NOT_FOUND', 'Memory not found');
    // Revision 0 denotes a legacy record with no stored revision. Both store
    // backends upgrade it atomically to revision 1.
    const expectedRevision = raw.revision === undefined ? 0 : previous.revision;
    const next = check({ ...candidate, revision: expectedRevision + 1 });
    if (!options.store.compareAndSwap(COLLECTION, previous.id, expectedRevision, next)) {
      bad('MEMORY_CONFLICT', 'Memory changed concurrently; reload before updating');
    }
    return structuredClone(next);
  };

  const update = (id: string, patch: Parameters<MemoryStore['update']>[1]): MemoryRecord => {
    const previous = get(id);
    if (!previous) bad('MEMORY_NOT_FOUND', 'Memory not found');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) bad('INVALID_MEMORY_PATCH', 'Memory update must be an object');
    const allowed = new Set(['content', 'kind', 'scope', 'scopeId', 'importance', 'confidence', 'tags', 'expiresAt', 'source']);
    if (Object.keys(patch).some((key) => !allowed.has(key))) bad('INVALID_MEMORY_PATCH', 'Memory update contains unsupported fields');
    if (previous.supersededBy) bad('MEMORY_SUPERSEDED', 'A superseded memory is immutable');
    if ((patch.scope !== undefined && patch.scope !== previous.scope) ||
        (patch.scopeId !== undefined && patch.scopeId !== previous.scopeId)) {
      bad('MEMORY_SCOPE_IMMUTABLE', 'Memory scope cannot be changed after creation');
    }
    return saveRevision(previous, { ...previous, ...patch, updatedAt: Math.max(previous.updatedAt, readClock()) });
  };

  const create = (input: CreateMemoryInput): MemoryRecord => {
    validateCreateInput(input);
    if (options.store.list(COLLECTION).length >= MAX_MEMORY_RECORDS) bad('MEMORY_STORE_LIMIT', 'Memory store has reached the supported record limit');
    const timestamp = readClock();
    const memory = check({
      id: input.id ?? makeId(),
      content: input.content?.trim(),
      kind: input.kind ?? 'fact',
      scope: input.scope ?? 'global',
      scopeId: input.scopeId,
      importance: input.importance ?? 0.5,
      confidence: input.confidence ?? 0.8,
      tags: [...new Set((input.tags ?? []).map((tag) => tag.trim()).filter(Boolean))],
      createdAt: timestamp,
      updatedAt: timestamp,
      expiresAt: input.expiresAt,
      accessCount: 0,
      revision: 1,
      source: input.source,
      supersedes: input.supersedes,
    });
    let previous: MemoryRecord | undefined;
    if (memory.supersedes) {
      previous = get(memory.supersedes);
      if (!previous) bad('MEMORY_NOT_FOUND', 'The memory being superseded does not exist');
      if (previous.supersededBy) bad('MEMORY_CONFLICT', 'The previous memory has already been superseded');
      if (previous.scope !== memory.scope || previous.scopeId !== memory.scopeId) {
        bad('INVALID_MEMORY_SCOPE', 'A memory can only supersede a memory in the same scope');
      }
      if (previous.id === memory.id) bad('INVALID_MEMORY', 'A memory cannot supersede itself');
      if (previous.forgottenAt !== undefined || (previous.expiresAt !== undefined && previous.expiresAt <= timestamp)) {
        bad('MEMORY_CONFLICT', 'An expired or forgotten memory cannot be superseded');
      }
    }

    // Create through the store's atomic absent-record CAS. A preflight get
    // followed by put would leave duplicate-ID races to backend-specific errors.
    if (!options.store.compareAndSwap(COLLECTION, memory.id, null, memory)) {
      bad('MEMORY_CONFLICT', 'Memory already exists or was created concurrently');
    }
    if (previous) {
      try {
        saveRevision(previous, { ...previous, supersededBy: memory.id, updatedAt: Math.max(previous.updatedAt, timestamp) });
      } catch (error) {
        // CAS makes only one concurrent successor authoritative. Remove this
        // candidate only if it is still the exact revision created above.
        try {
          options.store.compareAndDelete(COLLECTION, memory.id, 1);
        } catch (rollbackError) {
          throw new VirError('Memory supersession failed and rollback could not remove the candidate', {
            code: 'MEMORY_SUPERSESSION_ROLLBACK_FAILED',
            category: 'storage',
            retryable: false,
            details: { memoryId: memory.id, supersededMemoryId: previous.id },
            cause: rollbackError,
          });
        }
        throw error;
      }
    }
    return structuredClone(memory);
  };

  const list = (listOptions: Parameters<MemoryStore['list']>[0] = {}): readonly MemoryRecord[] => {
    const timestamp = readClock();
    const limit = listOptions.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_MEMORY_LIST_LIMIT) bad('INVALID_LIMIT', 'Memory limit must be an integer between 1 and 1000');
    const records = options.store.list(COLLECTION);
    if (records.length > MAX_MEMORY_RECORDS) bad('MEMORY_STORE_LIMIT', 'Memory store exceeds the supported record limit');
    return records.map(check)
      .filter((memory) => listOptions.includeForgotten || memory.forgottenAt === undefined)
      .filter((memory) => listOptions.includeExpired || memory.expiresAt === undefined || memory.expiresAt > timestamp)
      .filter((memory) => listOptions.scope === undefined || memory.scope === listOptions.scope)
      .filter((memory) => listOptions.scopeId === undefined || memory.scope === 'global' || memory.scopeId === listOptions.scopeId)
      .sort((a, b) => b.importance - a.importance || b.updatedAt - a.updatedAt)
      .slice(0, limit);
  };

  return {
    remember(input) {
      validateCreateInput(input);
      const content = input.content.trim();
      const scope = input.scope ?? 'global';
      const timestamp = readClock();
      const incomingTerms = terms(content);
      const incomingNegated = hasNegation(content);
      const records = options.store.list(COLLECTION);
      if (records.length > MAX_MEMORY_RECORDS) bad('MEMORY_STORE_LIMIT', 'Memory store exceeds the supported record limit');
      const allMemories = records.map(check);
      const successorGroups = new Map<string, MemoryRecord[]>();
      for (const candidate of allMemories) {
        if (!candidate.supersedes) continue;
        const group = successorGroups.get(candidate.supersedes) ?? [];
        group.push(candidate);
        successorGroups.set(candidate.supersedes, group);
      }
      const hiddenIds = new Set<string>();
      for (const [previousId, successors] of successorGroups) {
        const previous = allMemories.find((item) => item.id === previousId);
        const linked = previous?.supersededBy ? successors.find((item) => item.id === previous.supersededBy) : undefined;
        const winner = linked ?? [...successors].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
        hiddenIds.add(previousId);
        for (const successor of successors) if (successor.id !== winner?.id) hiddenIds.add(successor.id);
      }
      const candidates = allMemories
        .filter((memory) => memory.scope === scope && memory.scopeId === input.scopeId &&
          (memory.expiresAt === undefined || memory.expiresAt > timestamp) && memory.forgottenAt === undefined &&
          !memory.supersededBy && !hiddenIds.has(memory.id) &&
          hasNegation(memory.content) === incomingNegated)
        .map((memory) => {
          const existing = terms(memory.content);
          let overlap = 0;
          for (const term of incomingTerms) if (existing.has(term)) overlap++;
          const unionSize = new Set([...incomingTerms, ...existing]).size;
          return { memory, ratio: unionSize === 0 ? 0 : overlap / unionSize };
        })
        .filter((candidate) => candidate.ratio >= 0.9)
        .sort((a, b) => b.ratio - a.ratio);
      const match = candidates[0]?.memory;
      if (match) {
        const memory = update(match.id, {
          content,
          kind: input.kind ?? match.kind,
          importance: Math.max(match.importance, input.importance ?? 0.5),
          confidence: Math.max(match.confidence, input.confidence ?? 0.8),
          tags: [...new Set([...match.tags, ...(input.tags ?? [])])],
        });
        return { memory, created: false };
      }
      return { memory: create(input), created: true };
    },
    create,
    get,
    update,
    forget(id) {
      const memory = get(id);
      if (!memory || memory.forgottenAt !== undefined) return false;
      const timestamp = readClock();
      saveRevision(memory, { ...memory, forgottenAt: timestamp, updatedAt: Math.max(memory.updatedAt, timestamp) });
      return true;
    },
    list,
    recall(query, recallOptions = {}) {
      if (typeof query !== 'string' || Buffer.byteLength(query, 'utf8') > MAX_MEMORY_QUERY_BYTES) bad('INVALID_MEMORY_QUERY', 'Memory query must be a string no longer than 4096 bytes');
      const timestamp = readClock();
      const limit = recallOptions.limit ?? 5;
      const recencyHalfLifeMs = recallOptions.recencyHalfLifeMs ?? 30 * 24 * 60 * 60 * 1000;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) bad('INVALID_LIMIT', 'Recall limit must be a positive safe integer no greater than 100');
      if (!Number.isFinite(recencyHalfLifeMs) || recencyHalfLifeMs <= 0) bad('INVALID_RECENCY_HALF_LIFE', 'recencyHalfLifeMs must be a positive finite number');
      if (recallOptions.scope !== undefined && !SCOPES.includes(recallOptions.scope)) bad('INVALID_MEMORY_SCOPE', 'Invalid memory scope');
      if (recallOptions.scopeId !== undefined && (typeof recallOptions.scopeId !== 'string' || !recallOptions.scopeId.trim())) bad('INVALID_MEMORY_SCOPE', 'scopeId must be a non-blank string');
      for (const [name, value] of [['projectScopeId', recallOptions.projectScopeId], ['sessionScopeId', recallOptions.sessionScopeId]] as const) {
        if (value !== undefined && (typeof value !== 'string' || !value.trim())) bad('INVALID_MEMORY_SCOPE', name + ' must be a non-blank string');
      }
      if (recallOptions.includeScopes !== undefined && (!Array.isArray(recallOptions.includeScopes) || recallOptions.includeScopes.some((scope) => !SCOPES.includes(scope)))) {
        bad('INVALID_MEMORY_SCOPE', 'includeScopes must contain only valid memory scopes');
      }
      if (recallOptions.minImportance !== undefined &&
          (typeof recallOptions.minImportance !== 'number' || !Number.isFinite(recallOptions.minImportance) ||
           recallOptions.minImportance < 0 || recallOptions.minImportance > 1)) {
        bad('INVALID_MEMORY_IMPORTANCE', 'minImportance must be between 0 and 1');
      }
      const records = options.store.list(COLLECTION);
      if (records.length > MAX_MEMORY_RECORDS) bad('MEMORY_STORE_LIMIT', 'Memory store exceeds the supported record limit');
      const all = records.map(check);
      const successors = new Map<string, MemoryRecord[]>();
      for (const candidate of all) {
        if (!candidate.supersedes) continue;
        const group = successors.get(candidate.supersedes) ?? [];
        group.push(candidate);
        successors.set(candidate.supersedes, group);
      }
      const supersededIds = new Set<string>();
      for (const [previousId, candidates] of successors) {
        const previous = all.find((item) => item.id === previousId);
        const linked = previous?.supersededBy ? candidates.find((item) => item.id === previous.supersededBy) : undefined;
        const winner = linked ?? [...candidates].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
        for (const candidate of candidates) if (candidate.id !== winner?.id) supersededIds.add(candidate.id);
        if (winner) supersededIds.add(previousId);
      }
      return all
        .filter((memory) => memory.expiresAt === undefined || memory.expiresAt > timestamp)
        .filter((memory) => memory.forgottenAt === undefined)
        .filter((memory) => !memory.supersededBy && !supersededIds.has(memory.id))
        .filter((memory) => {
          if (memory.scope === 'global') return true;
          if (recallOptions.includeScopes !== undefined) {
            if (!recallOptions.includeScopes.includes(memory.scope)) return false;
            if (memory.scope === 'project') return recallOptions.projectScopeId !== undefined && memory.scopeId === recallOptions.projectScopeId;
            if (memory.scope === 'session') return recallOptions.sessionScopeId !== undefined && memory.scopeId === recallOptions.sessionScopeId;
            return false;
          }
          if (recallOptions.scope !== undefined && memory.scope !== recallOptions.scope) return false;
          return recallOptions.scopeId !== undefined && memory.scopeId === recallOptions.scopeId;
        })
        .filter((memory) => memory.importance >= (recallOptions.minImportance ?? 0))
        .map((memory) => ({ memory, score: relevance(query, memory, timestamp, recencyHalfLifeMs) }))
        .filter((entry) => entry.score > 0.08)
        .sort((a, b) => b.score - a.score || b.memory.updatedAt - a.memory.updatedAt || a.memory.id.localeCompare(b.memory.id))
        .slice(0, limit)
        .map(({ memory }) => {
          const raw = options.store.get(COLLECTION, memory.id) as Record<string, unknown> | undefined;
          if (!raw) return structuredClone(memory);
          const expectedRevision = raw.revision === undefined ? 0 : memory.revision;
          if (!Number.isSafeInteger(memory.accessCount + 1)) return structuredClone(memory);
          const accessed = check({ ...memory, accessCount: memory.accessCount + 1, lastAccessedAt: Math.max(memory.lastAccessedAt ?? memory.createdAt, timestamp), revision: expectedRevision + 1 });
          if (options.store.compareAndSwap(COLLECTION, memory.id, expectedRevision, accessed)) return structuredClone(accessed);
          return structuredClone(memory);
        });
    },
  };
}
