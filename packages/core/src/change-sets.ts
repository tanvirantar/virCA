/**
 * Change sets for virCA: snapshot before an agent run, undo/redo.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { resolveConfinedPath, safeWriteFile, safeDeleteFile } from './safe-file.js';

const MAX_CHANGESET_FILES = 200;
const MAX_CHANGESET_FILE_BYTES = 16 * 1_048_576;
const MAX_CHANGESET_TOTAL_BYTES = 32 * 1_048_576;

export interface ChangeSetFile {
  path: string;
  before: string | null;
  after: string | null;
}

export interface ChangeSet {
  id: string;
  ts: number;
  files: ChangeSetFile[];
  undone: boolean;
}

function csDir(root: string): string {
  return path.join(root, '.virca', 'changesets');
}

function csFile(root: string): string {
  return path.join(csDir(root), 'index.json');
}

function loadAll(root: string): ChangeSet[] {
  try {
    return JSON.parse(fs.readFileSync(csFile(root), 'utf8'));
  } catch {
    return [];
  }
}

function saveAll(root: string, list: ChangeSet[]): void {
  fs.mkdirSync(csDir(root), { recursive: true });
  fs.writeFileSync(csFile(root), JSON.stringify(list, null, 2));
}

export function recordChangeSet(root: string, files: ChangeSetFile[]): ChangeSet {
  validateChangeSetFiles(root, files);
  const cs: ChangeSet = { id: 'cs_' + Date.now(), ts: Date.now(), files: structuredClone(files), undone: false };
  const list = loadAll(root);
  list.push(cs);
  while (list.length > 20) list.shift();
  saveAll(root, list);
  return cs;
}

export function getLastChangeSet(root: string): ChangeSet | null {
  const list = loadAll(root);
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    if (c && !c.undone) return c;
  }
  return null;
}

export function getLastUndoneChangeSet(root: string): ChangeSet | null {
  const list = loadAll(root);
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    if (c && c.undone) return c;
  }
  return null;
}

export function markUndone(root: string, id: string): void {
  const list = loadAll(root);
  for (const c of list) if (c.id === id) c.undone = true;
  saveAll(root, list);
}

export function markRedone(root: string, id: string): void {
  const list = loadAll(root);
  for (const c of list) if (c.id === id) c.undone = false;
  saveAll(root, list);
}

function isGitRepo(root: string): boolean {
  try {
    execSync('git rev-parse --is-inside-work-tree', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

export function hasForeignChanges(root: string, csFiles: string[]): boolean {
  if (!isGitRepo(root)) return false;
  try {
    const out1 = execSync('git diff --name-only HEAD', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const out2 = execSync('git diff --cached --name-only', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const changed = [...out1.split(/\r?\n/), ...out2.split(/\r?\n/)].map((s) => s.trim()).filter(Boolean);
    const set = new Set(csFiles);
    for (const f of changed) {
      if (!set.has(f)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function validateChangeSetFiles(root: string, files: unknown): asserts files is ChangeSetFile[] {
  if (!Array.isArray(files) || files.length > MAX_CHANGESET_FILES) throw new Error('Change set contains too many files');
  const seen = new Set<string>();
  let total = 0;
  for (const entry of files) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Change set file entry is invalid');
    const file = entry as Record<string, unknown>;
    if (typeof file.path !== 'string' || !file.path.trim() || file.path.length > 4096 ||
        (file.before !== null && typeof file.before !== 'string') || (file.after !== null && typeof file.after !== 'string')) {
      throw new Error('Change set file entry is invalid');
    }
    resolveConfinedPath(root, file.path);
    if (seen.has(file.path)) throw new Error('Change set contains duplicate file paths');
    seen.add(file.path);
    for (const content of [file.before, file.after]) {
      if (content !== null) {
        const bytes = Buffer.byteLength(content as string, 'utf8');
        if (bytes > MAX_CHANGESET_FILE_BYTES) throw new Error('Change set file content exceeds its size limit');
        total += bytes;
        if (total > MAX_CHANGESET_TOTAL_BYTES) throw new Error('Change set content exceeds its total size limit');
      }
    }
  }
}

export function applyUndo(root: string, cs: ChangeSet): string[] {
  if (!cs || typeof cs !== 'object') throw new Error('Change set is invalid');
  validateChangeSetFiles(root, cs.files);
  const restored: string[] = [];
  for (const file of cs.files) {
    if (file.before === null) safeDeleteFile(root, file.path, { force: true });
    else safeWriteFile(root, file.path, file.before, { recursive: true });
    restored.push(file.path);
  }
  return restored;
}

export function applyRedo(root: string, cs: ChangeSet): string[] {
  if (!cs || typeof cs !== 'object') throw new Error('Change set is invalid');
  validateChangeSetFiles(root, cs.files);
  const restored: string[] = [];
  for (const file of cs.files) {
    if (file.after === null) safeDeleteFile(root, file.path, { force: true });
    else safeWriteFile(root, file.path, file.after, { recursive: true });
    restored.push(file.path);
  }
  return restored;
}

export function autoCommit(root: string, message: string, files: string[]): boolean {
  if (!isGitRepo(root)) return false;
  try {
    for (const f of files) {
      execSync('git add ' + JSON.stringify(f), { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
    }
    execSync('git commit -m ' + JSON.stringify(message), { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}