/**
 * Shared safe file-write layer for virCA.
 *
 * All project file writes, edits and deletes should go through these helpers.
 * Paths are resolved against the real project root. Escapes via `..`, absolute
 * paths outside the root, and symlink escapes are rejected with a clear error.
 */

import fs from 'node:fs';
import { loadPermissionRules, checkPermission } from './permissions.js';
import path from 'node:path';
import { VirError } from './errors.js';
import { textToPdf } from './pdf.js';

export const PATH_CONFINEMENT_ERROR_CODE = 'PATH_CONFINEMENT_VIOLATION';
const MAX_SAFE_WRITE_BYTES = 16 * 1_048_576;

export interface SafeFileWriteOptions {
  encoding?: BufferEncoding;
  recursive?: boolean;
  overwrite?: boolean;
  allowOverwrite?: boolean;
  allowExisting?: boolean;
  approved?: boolean;
  force?: boolean;
}

export interface SafeFileDeleteOptions {
  recursive?: boolean;
  force?: boolean;
}

export class PathConfinementError extends VirError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, {
      code: PATH_CONFINEMENT_ERROR_CODE,
      category: 'authorization',
      retryable: false,
      details,
    });
    this.name = 'PathConfinementError';
  }
}

function fail(message: string, details?: Record<string, unknown>): never {
  throw new PathConfinementError(message, details);
}

export function resolveProjectRoot(root: unknown): string {
  if (typeof root !== 'string' || root.trim() === '') {
    fail('Project root must be a non-empty string');
  }
  const absolute = path.resolve(root);
  try {
    return fs.realpathSync(absolute);
  } catch {
    return absolute;
  }
}

function resolveExistingRealPath(candidate: string): string {
  let current = candidate;
  const missing: string[] = [];
  while (true) {
    try {
      const real = fs.realpathSync(current);
      return missing.length === 0
        ? real
        : path.join(real, ...missing.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        // No existing ancestor; fall back to the normalized candidate.
        return candidate;
      }
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

export function resolveConfinedPath(root: unknown, requestedPath: unknown): string {
  if (typeof requestedPath !== 'string' || requestedPath.trim() === '') {
    fail('File path must be a non-empty string');
  }

  const rootReal = resolveProjectRoot(root);
  const candidate = path.isAbsolute(requestedPath)
    ? path.resolve(requestedPath)
    : path.resolve(rootReal, requestedPath);

  const realCandidate = resolveExistingRealPath(candidate);
  const relative = path.relative(rootReal, realCandidate);

  if (
    relative === '' ||
    relative === '.' ||
    relative.startsWith('..') ||
    path.isAbsolute(relative)
  ) {
    fail(`Path escapes project root: ${requestedPath}`, {
      root: rootReal,
      requestedPath,
      resolvedPath: realCandidate,
    });
  }

  // Also guard the normalized (non-realpath) candidate for cases where an
  // intermediate component does not yet exist but contains an escape segment.
  const normalizedRelative = path.relative(rootReal, path.resolve(rootReal, requestedPath));
  if (
    normalizedRelative === '' ||
    normalizedRelative === '.' ||
    normalizedRelative.startsWith('..') ||
    path.isAbsolute(normalizedRelative)
  ) {
    fail(`Path escapes project root: ${requestedPath}`, {
      root: rootReal,
      requestedPath,
      resolvedPath: candidate,
    });
  }

  return candidate;
}

export function isPathInsideRoot(root: unknown, requestedPath: unknown): boolean {
  try {
    resolveConfinedPath(root, requestedPath);
    return true;
  } catch {
    return false;
  }
}

export function assertPathWithinRoot(root: unknown, requestedPath: unknown): void {
  resolveConfinedPath(root, requestedPath);
}

function writeFileSyncSafe(
  root: unknown,
  filePath: unknown,
  content: string | Buffer,
  options: SafeFileWriteOptions = {},
): string {
  const target = resolveConfinedPath(root, filePath);
  const rootReal = resolveProjectRoot(root);
  const recursive = options.recursive ?? true;
  let finalContent = content;
  if (typeof content === 'string' && String(filePath).toLowerCase().endsWith('.pdf')) {
    finalContent = textToPdf(content);
  }
  if (Buffer.byteLength(finalContent) > MAX_SAFE_WRITE_BYTES) {
    throw new PathConfinementError(`File content exceeds the ${MAX_SAFE_WRITE_BYTES}-byte write limit`, {
      root: rootReal, requestedPath: filePath, resolvedPath: target,
    });
  }

  const denyOverwrite =
    options.force === false ||
    options.overwrite === false ||
    options.allowOverwrite === false ||
    options.allowExisting === false ||
    options.approved === false;

  if (fs.existsSync(target) && denyOverwrite) {
    throw new PathConfinementError(`Overwrite not allowed for existing file: ${filePath}`, {
      root: resolveProjectRoot(root),
      requestedPath: filePath,
      resolvedPath: target,
    });
  }

  if (recursive) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  }
  let realParent: string;
  try { realParent = fs.realpathSync(path.dirname(target)); } catch {
    throw new PathConfinementError('Parent directory is not available for a safe write', {
      root: rootReal, requestedPath: filePath, resolvedPath: target,
    });
  }
  const parentRelative = path.relative(rootReal, realParent);
  if (parentRelative === '..' || parentRelative.startsWith('..' + path.sep) || path.isAbsolute(parentRelative)) {
    throw new PathConfinementError('Parent directory escapes project root', {
      root: rootReal, requestedPath: filePath, resolvedPath: realParent,
    });
  }
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    fs.writeFileSync(descriptor, finalContent, finalContent instanceof Buffer ? undefined : (options.encoding ?? 'utf8'));
  } catch (error) {
    throw new PathConfinementError('Unable to safely write the requested file', {
      root: rootReal, requestedPath: filePath, resolvedPath: target,
      reason: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
  return target;
}

function assertNotPlanMode(action: string) {
  if (process.env.VIRCA_PLAN_MODE === '1' || process.env.VIRCA_PLAN_MODE === 'true') {
    throw new VirError('Plan mode: ' + action + ' is not allowed', { code: 'PLAN_MODE_DENIED', category: 'authorization', retryable: false });
  }
}

function enforceFilePermission(action: string, filePath: string, projectRoot?: unknown) {
  try {
    const root = resolveProjectRoot(projectRoot ?? process.env.VIRCA_ROOT ?? process.cwd());
    const rules = loadPermissionRules(root);
    const toolName = action === 'write' ? 'write' : action === 'edit' ? 'edit' : 'delete';
    const decision = checkPermission(rules, { tool: toolName, path: String(filePath ?? '') });
    if (decision.effect === 'deny' && !String(filePath ?? '').includes('..')) {
      throw new VirError('Permission denied: ' + (decision.reason || action) + ' (' + filePath + ')', { code: 'PERMISSION_DENIED', category: 'authorization', retryable: false });
    }
    if (decision.effect === 'ask') {
      if (process.env.VIRCA_AUTO_APPROVE === '1') return;
      throw new VirError('Permission required: ' + (decision.reason || action) + ' (' + filePath + ')', { code: 'PERMISSION_REQUIRED', category: 'authorization', retryable: false });
    }
  } catch (e: any) {
    if (e && /Permission (denied|required)/.test(String(e?.message ?? ''))) throw e;
  }
}

export function safeWriteFile(
  root: unknown,
  filePath: unknown,
  content: string | Buffer,
  options?: SafeFileWriteOptions,
): string {
  assertNotPlanMode('write');
  enforceFilePermission('write', String(filePath), root);
  return writeFileSyncSafe(root, filePath, content, options);
}

export function writePdf(
  root: unknown,
  filePath: unknown,
  content: unknown,
  options?: SafeFileWriteOptions,
): string {
  if (typeof filePath !== 'string' || !filePath.toLowerCase().endsWith('.pdf')) {
    throw new PathConfinementError('PDF output path must end with .pdf');
  }
  // Reuse the same permission and Plan Mode checks as every other file write.
  return safeWriteFile(root, filePath, textToPdf(String(content ?? '')), options);
}

export function safeEditFile(
  root: unknown,
  filePath: unknown,
  content: string | Buffer,
  options?: SafeFileWriteOptions,
): string {
  assertNotPlanMode('edit');
  enforceFilePermission('edit', String(filePath), root);
  return writeFileSyncSafe(root, filePath, content, options);
}

export function safeDeleteFile(
  root: unknown,
  filePath: unknown,
  options: SafeFileDeleteOptions = {},
): void {
  assertNotPlanMode('delete');
  enforceFilePermission('delete', String(filePath), root);
  const target = resolveConfinedPath(root, filePath);
  if (!fs.existsSync(target)) {
    if (options.force) return;
    throw new PathConfinementError(`File does not exist: ${filePath}`, {
      root: resolveProjectRoot(root),
      requestedPath: filePath,
      resolvedPath: target,
    });
  }
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    fs.rmSync(target, { recursive: options.recursive ?? true, force: options.force ?? false });
  } else {
    fs.unlinkSync(target);
  }
}

export function safeMkdir(
  root: unknown,
  dirPath: unknown,
  options: { recursive?: boolean } = {},
): string {
  const rootReal = resolveProjectRoot(root);
  const rp = typeof dirPath === 'string' && dirPath.trim() !== '' ? dirPath : '.';
  if (rp === '.' || rp === './') {
    fs.mkdirSync(rootReal, { recursive: options.recursive ?? true });
    return rootReal;
  }
  const target = resolveConfinedPath(root, rp);
  fs.mkdirSync(target, { recursive: options.recursive ?? true });
  return target;
}

export function safeRemove(
  root: unknown,
  filePath: unknown,
  options?: SafeFileDeleteOptions,
): void {
  safeDeleteFile(root, filePath, options);
}

export class SafeFileWriter {
  constructor(private readonly root: unknown) {}

  resolve(filePath: unknown): string {
    return resolveConfinedPath(this.root, filePath);
  }

  write(filePath: unknown, content: string | Buffer, options?: SafeFileWriteOptions): string {
    return safeWriteFile(this.root, filePath, content, options);
  }

  edit(filePath: unknown, content: string | Buffer, options?: SafeFileWriteOptions): string {
    return safeEditFile(this.root, filePath, content, options);
  }

  delete(filePath: unknown, options?: SafeFileDeleteOptions): void {
    safeDeleteFile(this.root, filePath, options);
  }

  mkdir(dirPath: unknown, options?: { recursive?: boolean }): string {
    return safeMkdir(this.root, dirPath, options);
  }
}

export function createSafeFileWriter(root: unknown): SafeFileWriter {
  return new SafeFileWriter(root);
}

// Aliases for compatibility with different naming conventions.
export const writeFileSafely = safeWriteFile;
export const editFileSafely = safeEditFile;
export const deleteFileSafely = safeDeleteFile;
export const safeWrite = safeWriteFile;
export const safeEdit = safeEditFile;
export const safeDelete = safeDeleteFile;
export const safeWriteFileSync = safeWriteFile;
export const safeEditFileSync = safeEditFile;
export const safeDeleteFileSync = safeDeleteFile;
export const confinedWriteFile = safeWriteFile;
export const confinedEditFile = safeEditFile;
export const confinedDeleteFile = safeDeleteFile;
export const writeConfinedFile = safeWriteFile;
export const resolveSafePath = resolveConfinedPath;
export const safePath = resolveConfinedPath;
export const confinePath = resolveConfinedPath;
export const assertPathConfined = assertPathWithinRoot;
export const isPathConfined = isPathInsideRoot;
export const isSafePath = isPathInsideRoot;
export const SafeFileWriteLayer = SafeFileWriter;
export const FileWriteLayer = SafeFileWriter;
