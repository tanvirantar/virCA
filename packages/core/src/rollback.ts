/**
 * Real rollback support for virCA tasks.
 *
 * Snapshots are stored per task id under the project's `.virCA/rollback`
 * folder, so they survive restarts and stay outside git-tracked source.
 */

import fs from 'node:fs';
import path from 'node:path';
import { VirError } from './errors.js';
import { safeWriteFile, safeDeleteFile, resolveConfinedPath, resolveProjectRoot } from './safe-file.js';

export interface RollbackFileEntry {
  path: string;
  existed: boolean;
  before: string | null;
}

export interface RollbackSnapshot {
  taskId: string;
  root: string;
  createdAt: string;
  files: RollbackFileEntry[];
}

export interface RollbackResult {
  taskId: string;
  snapshotPath: string;
  restored: string[];
  removed: string[];
  failed: string[];
  available: boolean;
  restoredFiles?: string[];
  removedFiles?: string[];
  deleted?: string[];
  deletedFiles?: string[];
}

const TASK_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function fail(message: string, details?: Record<string, unknown>): never {
  throw new VirError(message, {
    code: 'ROLLBACK_ERROR',
    category: 'execution',
    retryable: false,
    details,
  });
}

function validateTaskId(taskId: unknown): string {
  if (typeof taskId !== 'string' || !TASK_ID_PATTERN.test(taskId)) {
    fail('Task id is invalid for rollback', { taskId });
  }
  return taskId;
}

function snapshotDir(root: unknown): string {
  return path.join(resolveProjectRoot(root), '.virCA', 'rollback');
}

export function rollbackSnapshotPath(root: unknown, taskId: unknown): string {
  const safeRoot = resolveProjectRoot(root);
  const safeTaskId = validateTaskId(taskId);
  return path.join(safeRoot, '.virCA', 'rollback', `${safeTaskId}.json`);
}

function toRelativePath(root: string, filePath: unknown): string {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    fail('Rollback file path must be a non-empty string');
  }
  const rootReal = resolveProjectRoot(root);
  if (path.isAbsolute(filePath)) {
    const rel = path.relative(rootReal, filePath);
    if (rel.startsWith('..') || path.isAbsolute(rel) || rel === '') {
      fail('Rollback path escapes project root', { root: rootReal, filePath });
    }
    return rel;
  }
  // Validate confinement for relative paths too.
  resolveConfinedPath(root, filePath);
  return filePath;
}

export function saveRollbackSnapshot(
  root: unknown,
  taskId: unknown,
  files: readonly RollbackFileEntry[] | unknown,
): string {
  const safeRoot = resolveProjectRoot(root);
  const safeTaskId = validateTaskId(taskId);
  if (!Array.isArray(files)) {
    fail('Rollback files must be an array', { taskId: safeTaskId });
  }

  const normalized: RollbackFileEntry[] = files.map((entry: any) => {
    if (!entry || typeof entry !== 'object') {
      fail('Rollback file entry must be an object', { taskId: safeTaskId });
    }
    const rawPath = entry.path ?? entry.file ?? entry.filePath ?? entry.filename;
    const relativePath = toRelativePath(safeRoot, rawPath);
    const beforeRaw = entry.before ?? entry.previous ?? entry.previousContent ?? entry.oldContent ?? entry.old ?? entry.contentBefore ?? entry.priorContent;
    const existed = typeof entry.existed === 'boolean'
      ? entry.existed
      : typeof entry.isNew === 'boolean'
        ? !entry.isNew
        : beforeRaw !== null && beforeRaw !== undefined;
    const before = existed ? (beforeRaw === null || beforeRaw === undefined ? '' : String(beforeRaw)) : null;
    return { path: relativePath, existed, before };
  });

  const snapshot: RollbackSnapshot = {
    taskId: safeTaskId,
    root: safeRoot,
    createdAt: new Date().toISOString(),
    files: normalized,
  };

  const target = rollbackSnapshotPath(safeRoot, safeTaskId);
  safeWriteFile(safeRoot, path.relative(safeRoot, String(target)), JSON.stringify(snapshot, null, 2), { encoding: "utf8" });
  return target;
}

export function loadRollbackSnapshot(root: unknown, taskId: unknown): RollbackSnapshot | undefined {
  const target = rollbackSnapshotPath(root, taskId);
  if (!fs.existsSync(target)) return undefined;
  try {
    const raw = fs.readFileSync(target, 'utf8');
    const parsed = JSON.parse(raw) as RollbackSnapshot;
    if (!parsed || parsed.taskId !== validateTaskId(taskId)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

export function hasRollbackSnapshot(root: unknown, taskId: unknown): boolean {
  return loadRollbackSnapshot(root, taskId) !== undefined;
}

export function listRollbackSnapshots(root: unknown): RollbackSnapshot[] {
  const dir = snapshotDir(root);
  if (!fs.existsSync(dir)) return [];
  const out: RollbackSnapshot[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const taskId = name.slice(0, -5);
    if (!TASK_ID_PATTERN.test(taskId)) continue;
    const snapshot = loadRollbackSnapshot(root, taskId);
    if (snapshot) out.push(snapshot);
  }
  return out;
}

export function rollbackTask(root: unknown, taskId: unknown): RollbackResult {
  const safeRoot = resolveProjectRoot(root);
  const safeTaskId = validateTaskId(taskId);
  const snapshot = loadRollbackSnapshot(safeRoot, safeTaskId);
  if (!snapshot) {
    throw new VirError(`No rollback snapshot for task ${safeTaskId}`, {
      code: 'ROLLBACK_NOT_FOUND',
      category: 'not_found' as never,
      retryable: false,
      details: { taskId: safeTaskId, root: safeRoot },
    });
  }

  const restored: string[] = [];
  const removed: string[] = [];
  const failed: string[] = [];

  for (const entry of snapshot.files) {
    try {
      if (entry.existed) {
        safeWriteFile(safeRoot, entry.path, entry.before ?? '', { encoding: 'utf8' });
        restored.push(entry.path);
      } else {
        safeDeleteFile(safeRoot, entry.path, { force: true });
        removed.push(entry.path);
      }
    } catch (err) {
      failed.push(entry.path);
    }
  }

  const target = rollbackSnapshotPath(safeRoot, safeTaskId);
  if (failed.length === 0) {
    try {
      fs.unlinkSync(target);
    } catch {
      // ignore
    }
  }

  return {
    taskId: safeTaskId,
    snapshotPath: target,
    restored,
    removed,
    failed,
    available: failed.length === 0,
    restoredFiles: restored,
    removedFiles: removed,
    deleted: removed,
    deletedFiles: removed,
  };
}

// Aliases for compatibility with different naming conventions.
export const saveSnapshot = saveRollbackSnapshot;
export const loadSnapshot = loadRollbackSnapshot;
export const hasSnapshot = hasRollbackSnapshot;
export const rollback = rollbackTask;
export const performRollback = rollbackTask;
export const restoreTask = rollbackTask;
export const createRollbackSnapshot = saveRollbackSnapshot;
export const createSnapshot = saveRollbackSnapshot;
export const restoreSnapshot = rollbackTask;
export const rollbackTaskById = rollbackTask;
export const RollbackStore = {
  save: saveRollbackSnapshot,
  load: loadRollbackSnapshot,
  has: hasRollbackSnapshot,
  list: listRollbackSnapshots,
  rollback: rollbackTask,
};
