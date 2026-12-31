/**
 * Read-only project inspection helpers for virCA.
 *
 * All paths are confined to the project root. Symlink escapes, binary files,
 * and heavy folders are skipped. Results are capped.
 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveProjectRoot, resolveConfinedPath } from './safe-file.js';

export interface InspectOptions {
  maxDepth?: number;
  maxEntries?: number;
  maxResults?: number;
  maxFiles?: number;
  maxBytes?: number;
  includeHidden?: boolean;
}

export interface ReadRangeResult {
  path: string;
  content: string;
  lines: string[];
  startLine: number;
  endLine: number;
  offset: number;
  limit: number;
  totalLines: number;
  total: number;
  truncated: boolean;
  hasMore: boolean;
  nextOffset: number;
}

export interface DirEntry {
  path: string;
  name: string;
  type: 'file' | 'directory';
  kind: 'file' | 'directory';
  size: number;
}

export interface ListDirResult {
  root: string;
  path: string;
  dir: string;
  entries: DirEntry[];
  files: DirEntry[];
  directories: DirEntry[];
  paths: string[];
  truncated: boolean;
  total: number;
}

export interface GlobResult {
  root: string;
  pattern: string;
  matches: string[];
  files: string[];
  truncated: boolean;
  total: number;
}

export interface GrepMatch {
  file: string;
  path: string;
  line: number;
  column: number;
  text: string;
  match: string;
}

export interface GrepResult {
  root: string;
  pattern: string;
  matches: GrepMatch[];
  results: GrepMatch[];
  total: number;
  truncated: boolean;
  filesSearched: number;
}

const HEAVY = new Set(['node_modules', '.git', 'dist', 'coverage', '.next', '.turbo', '.cache']);
const BINARY_CHECK_BYTES = 8192;

function isHeavyName(name: string): boolean {
  return HEAVY.has(name);
}

function isBinaryFile(fullPath: string): boolean {
  try {
    const fd = fs.openSync(fullPath, 'r');
    const buf = Buffer.alloc(BINARY_CHECK_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, BINARY_CHECK_BYTES, 0);
    fs.closeSync(fd);
    for (let i = 0; i < bytesRead; i++) {
      if (buf[i] === 0) return true;
    }
    // Try UTF-8 decode; invalid sequences indicate binary.
    try {
      buf.toString('utf8', 0, bytesRead);
    } catch {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function safeRel(root: string, requested: string): string {
  const req = requested && requested.trim() !== '' ? requested : '.';
  if (req === '.') return '.';
  const confined = resolveConfinedPath(root, req);
  const rel = path.relative(resolveProjectRoot(root), confined);
  return rel === '' ? '.' : rel;
}

export function readFileRange(
  root: unknown,
  filePath: unknown,
  offsetOrOptions?: number | { offset?: number; limit?: number; maxBytes?: number },
  limitArg?: number,
): ReadRangeResult {
  const safeRoot = resolveProjectRoot(root);
  const rel = safeRel(safeRoot, String(filePath ?? ''));
  const full = path.resolve(safeRoot, rel);
  // confinement check (also catches symlink escapes)
  resolveConfinedPath(safeRoot, rel);

  let offset = 0;
  let limit = 200;
  if (typeof offsetOrOptions === 'number') {
    offset = offsetOrOptions;
    if (typeof limitArg === 'number') limit = limitArg;
  } else if (offsetOrOptions && typeof offsetOrOptions === 'object') {
    if (typeof offsetOrOptions.offset === 'number') offset = offsetOrOptions.offset;
    if (typeof offsetOrOptions.limit === 'number') limit = offsetOrOptions.limit;
  }
  if (offset < 0) offset = 0;
  if (limit < 1) limit = 1;
  if (limit > 10000) limit = 10000;

  const raw = fs.readFileSync(full, 'utf8');
  const allLines = raw.split(/\r?\n/);
  // If file ends with newline, split produces trailing empty; keep count consistent with wc -l? We'll trim one trailing empty.
  if (allLines.length > 1 && allLines[allLines.length - 1] === '' && raw.endsWith('\n')) {
    allLines.pop();
  }
  const totalLines = allLines.length;

  // Normalize 1-based offsets: offset 0 or 1 => first line.
  const startLine = offset <= 1 ? 1 : offset;
  const startIndex = startLine - 1;
  const selected = allLines.slice(startIndex, startIndex + limit);
  const endLine = selected.length > 0 ? startIndex + selected.length : startIndex;
  const content = selected.join('\n');

  return {
    path: rel,
    content,
    lines: selected,
    startLine,
    endLine,
    offset: startIndex,
    limit,
    totalLines,
    total: totalLines,
    truncated: startIndex + selected.length < totalLines,
    hasMore: startIndex + selected.length < totalLines,
    nextOffset: startIndex + selected.length + 1,
  };
}

export function readLines(
  root: unknown,
  filePath: unknown,
  offset?: number,
  limit?: number,
): ReadRangeResult {
  return readFileRange(root, filePath, offset, limit);
}

export function readFile(
  root: unknown,
  filePath: unknown,
  options?: { offset?: number; limit?: number },
): ReadRangeResult {
  return readFileRange(root, filePath, options);
}

export function listDirectory(
  root: unknown,
  dirPath?: unknown,
  options?: InspectOptions,
): ListDirResult {
  const safeRoot = resolveProjectRoot(root);
  const rel = safeRel(safeRoot, String(dirPath ?? '.'));
  if (rel !== '.') resolveConfinedPath(safeRoot, rel);

  const maxDepth = Math.max(1, Math.min(options?.maxDepth ?? 3, 10));
  const maxEntries = Math.max(1, Math.min(options?.maxEntries ?? 200, 5000));
  const includeHidden = options?.includeHidden ?? false;

  const entries: DirEntry[] = [];
  let truncated = false;

  function walk(currentRel: string, depth: number) {
    if (entries.length >= maxEntries) { truncated = true; return; }
    if (depth > maxDepth) return;
    const currentFull = path.resolve(safeRoot, currentRel === '.' ? '' : currentRel);
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(currentFull, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (entries.length >= maxEntries) { truncated = true; break; }
      if (!includeHidden && item.name.startsWith('.')) continue;
      if (isHeavyName(item.name)) continue;
      const itemRel = currentRel === '.' ? item.name : path.join(currentRel, item.name);
      // confinement check for symlink escapes
      try {
        resolveConfinedPath(safeRoot, itemRel);
      } catch {
        continue;
      }
      const itemFull = path.resolve(safeRoot, itemRel);
      const type: 'file' | 'directory' = item.isDirectory() ? 'directory' : 'file';
      let size = 0;
      try {
        if (type === 'file') size = fs.statSync(itemFull).size;
      } catch { /* ignore */ }
      entries.push({ path: itemRel, name: item.name, type, kind: type, size });
      if (type === 'directory' && depth < maxDepth) {
        walk(itemRel, depth + 1);
      }
    }
  }

  walk(rel === '.' ? '.' : rel, 1);

  const files = entries.filter((e) => e.type === 'file');
  const directories = entries.filter((e) => e.type === 'directory');

  return {
    root: safeRoot,
    path: rel,
    dir: rel,
    entries,
    files,
    directories,
    paths: entries.map((e) => e.path),
    truncated,
    total: entries.length,
  };
}

export function listDir(
  root: unknown,
  dirPath?: unknown,
  options?: InspectOptions,
): ListDirResult {
  return listDirectory(root, dirPath, options);
}

export function globFiles(
  root: unknown,
  pattern: unknown,
  options?: InspectOptions & { cwd?: string },
): GlobResult {
  const safeRoot = resolveProjectRoot(root);
  const maxResults = Math.max(1, Math.min(options?.maxResults ?? 200, 5000));
  let matches: string[] = [];
  try {
    matches = fs.globSync(String(pattern), {
      cwd: safeRoot,
      withFileTypes: false,
    }) as string[];
  } catch {
    matches = [];
  }
  // Filter heavy paths and enforce confinement.
  const filtered: string[] = [];
  for (const m of matches) {
    const parts = m.split(path.sep);
    if (parts.some(isHeavyName)) continue;
    try {
      resolveConfinedPath(safeRoot, m);
    } catch {
      continue;
    }
    // skip directories: keep files only
    const full = path.resolve(safeRoot, m);
    try {
      if (fs.statSync(full).isDirectory()) continue;
    } catch {
      continue;
    }
    filtered.push(m);
    if (filtered.length >= maxResults) break;
  }
  const truncated = filtered.length >= maxResults && matches.length > filtered.length;
  return {
    root: safeRoot,
    pattern: String(pattern),
    matches: filtered,
    files: filtered,
    truncated,
    total: filtered.length,
  };
}

export function glob(
  root: unknown,
  pattern: unknown,
  options?: InspectOptions,
): GlobResult {
  return globFiles(root, pattern, options);
}

export function grepFiles(
  root: unknown,
  pattern: unknown,
  options?: InspectOptions & { filePattern?: string; glob?: string },
): GrepResult {
  const safeRoot = resolveProjectRoot(root);
  const maxResults = Math.max(1, Math.min(options?.maxResults ?? 100, 5000));
  const maxFiles = Math.max(1, Math.min(options?.maxFiles ?? 200, 5000));
  let regex: RegExp;
  try {
    regex = new RegExp(String(pattern));
  } catch {
    regex = new RegExp(String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }

  const matches: GrepMatch[] = [];
  let filesSearched = 0;
  let truncated = false;

  const filePattern = options?.glob ?? options?.filePattern;
  let candidateFiles: string[];
  if (filePattern) {
    candidateFiles = globFiles(safeRoot, filePattern, { maxResults: maxFiles }).matches;
  } else {
    candidateFiles = listDirectory(safeRoot, '.', { maxEntries: maxFiles, maxDepth: 10 }).paths.filter((p) => {
      // keep files only
      try { return fs.statSync(path.resolve(safeRoot, p)).isFile(); } catch { return false; }
    });
  }

  for (const rel of candidateFiles) {
    if (filesSearched >= maxFiles) break;
    const full = path.resolve(safeRoot, rel);
    try {
      if (rel !== '.') resolveConfinedPath(safeRoot, rel);
    } catch {
      continue;
    }
    if (isBinaryFile(full)) continue;
    let content: string;
    try {
      content = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    filesSearched++;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      regex.lastIndex = 0;
      const m = regex.exec(line);
      if (m) {
        matches.push({
          file: rel,
          path: rel,
          line: i + 1,
          column: m.index + 1,
          text: line,
          match: m[0],
        });
        if (matches.length >= maxResults) {
          truncated = true;
          break;
        }
      }
    }
    if (truncated) break;
  }

  return {
    root: safeRoot,
    pattern: String(pattern),
    matches,
    results: matches,
    total: matches.length,
    truncated,
    filesSearched,
  };
}

export function grep(
  root: unknown,
  pattern: unknown,
  options?: InspectOptions & { filePattern?: string; glob?: string },
): GrepResult {
  return grepFiles(root, pattern, options);
}

// Aliases for compatibility.
export const read_file = readFileRange;
export const read_file_range = readFileRange;
export const read_lines = readLines;
export const list_dir = listDirectory;
export const list_directory = listDirectory;
export const glob_search = globFiles;
export const search_files = grepFiles;
export const grep_search = grepFiles;
