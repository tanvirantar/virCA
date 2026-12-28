import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveConfinedPath, resolveProjectRoot, safeWriteFile, safeEditFile, safeDeleteFile, safeMkdir } from './safe-file.js';
import { runShellCommand } from './safe-shell.js';

export interface StorageToolsOptions { root?: string; }

export function storageRoot(opts?: StorageToolsOptions | string): string {
  if (typeof opts === 'string') return path.resolve(opts);
  return path.resolve((opts as any)?.root ?? process.cwd());
}

function resolve(root: string, p: string): string {
  if (!p || p === '.' || p === './') {
    throw new Error('A file path is required; project root is only valid for directory listing/search');
  }
  return resolveConfinedPath(root, p);
}

function resolveDirectory(root: string, p: string): string {
  if (!p || p === '.' || p === './') return resolveProjectRoot(root);
  return resolveConfinedPath(root, p);
}

export function storageLs(root: string, dir: string = '.'): { name: string; type: string; path: string }[] {
  const base = resolveDirectory(root, dir);
  const entries = fs.readdirSync(base, { withFileTypes: true });
  return entries.map((e) => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file', path: path.join(dir === '.' ? '' : dir, e.name) }));
}

export const lsStorage = storageLs;

export function storageRead(root: string, filePath: string, encoding: BufferEncoding = 'utf8'): string {
  const target = resolve(root, filePath);
  return fs.readFileSync(target, encoding);
}

export const readFileStorage = storageRead;
export const readStorage = storageRead;

export function storageWrite(root: string, filePath: string, content: string): string {
  return safeWriteFile(root, filePath, content, { encoding: 'utf8', allowOverwrite: true, force: true, approved: true });
}

export const writeFileStorage = storageWrite;
export const writeStorage = storageWrite;

export function storageEdit(root: string, filePath: string, oldText: string, newText: string): boolean {
  const target = resolve(root, filePath);
  const current = fs.readFileSync(target, 'utf8');
  if (!current.includes(oldText)) return false;
  safeEditFile(root, filePath, current.replace(oldText, newText), { encoding: 'utf8', allowOverwrite: true, force: true, approved: true });
  return true;
}

export const editFileStorage = storageEdit;
export const editStorage = storageEdit;

export function storageMkdir(root: string, dirPath: string): string {
  return safeMkdir(root, dirPath, { recursive: true });
}

export const mkdirStorage = storageMkdir;
export const createDir = storageMkdir;

export function storageRemove(root: string, targetPath: string, recursive: boolean = true): void {
  safeDeleteFile(root, targetPath, { recursive, force: false });
}

export const rmStorage = storageRemove;
export const removeStorage = storageRemove;
export const deleteStorage = storageRemove;

export function storageRename(root: string, fromPath: string, toPath: string): string {
  const from = resolve(root, fromPath);
  const to = resolve(root, toPath);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  return to;
}

export const renameStorage = storageRename;
export const moveStorage = storageRename;
export const move = storageRename;

export function storageCopy(root: string, fromPath: string, toPath: string): string {
  const from = resolve(root, fromPath);
  const to = resolve(root, toPath);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.cpSync(from, to, { recursive: true });
  } else {
    fs.copyFileSync(from, to);
  }
  return to;
}

export const copyStorage = storageCopy;
export const copy = storageCopy;

export function storageGrep(root: string, pattern: string, dir: string = '.'): { file: string; line: number; text: string }[] {
  const base = resolveDirectory(root, dir);
  const results: { file: string; line: number; text: string }[] = [];
  const regex = new RegExp(pattern);
  function walk(d: string) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(full); }
      else {
        try {
          const content = fs.readFileSync(full, 'utf8');
          content.split(/\r?\n/).forEach((line, i) => {
            if (regex.test(line)) results.push({ file: path.relative(base, full), line: i + 1, text: line });
          });
        } catch {
          // Ignore unreadable files while scanning the project.
        }
      }
    }
  }
  walk(base);
  return results;
}

export const grepStorage = storageGrep;

export function storageFind(root: string, namePattern: string, dir: string = '.'): string[] {
  const base = resolveDirectory(root, dir);
  const regex = new RegExp(namePattern);
  const results: string[] = [];
  function walk(d: string) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (regex.test(e.name)) results.push(path.relative(base, full));
      if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') walk(full);
    }
  }
  walk(base);
  return results;
}

export const findStorage = storageFind;
export const find = storageFind;

export function storageBash(command: string, cwd?: string, timeoutMs: number = 30000, root: string = process.cwd()): { stdout: string; stderr: string; status: number } {
  const safeCwd = cwd ? resolveDirectory(root, cwd) : resolveProjectRoot(root);
  const result = runShellCommand({ command, cwd: safeCwd, timeoutMs, root });
  return { stdout: result.stdout, stderr: result.stderr, status: result.exitCode };
}

export const bashStorage = storageBash;
export const bash = storageBash;
export const runBash = storageBash;

export function storageClipboardSet(text: string): void {
  spawnSync('termux-clipboard-set', { input: text, encoding: 'utf8' });
}

export const clipboardSet = storageClipboardSet;
export const termuxClipboardSet = storageClipboardSet;

export function storageClipboardGet(): string {
  const r = spawnSync('termux-clipboard-get', { encoding: 'utf8' });
  return r.stdout || '';
}

export const clipboardGet = storageClipboardGet;
export const termuxClipboardGet = storageClipboardGet;

export function storageOpen(filePath: string): void {
  spawnSync('termux-open', [filePath], { encoding: 'utf8' });
}

export const openFile = storageOpen;
export const termuxOpen = storageOpen;

export function createStorageTools(rootOrOpts?: string | StorageToolsOptions) {
  const root = storageRoot(rootOrOpts as any);
  return {
    root,
    ls: (dir?: string) => storageLs(root, dir),
    list: (dir?: string) => storageLs(root, dir),
    read: (filePath: string, encoding?: BufferEncoding) => storageRead(root, filePath, encoding),
    write: (filePath: string, content: string) => storageWrite(root, filePath, content),
    edit: (filePath: string, oldText: string, newText: string) => storageEdit(root, filePath, oldText, newText),
    mkdir: (dirPath: string) => storageMkdir(root, dirPath),
    rm: (targetPath: string, recursive?: boolean) => storageRemove(root, targetPath, recursive),
    remove: (targetPath: string, recursive?: boolean) => storageRemove(root, targetPath, recursive),
    rename: (fromPath: string, toPath: string) => storageRename(root, fromPath, toPath),
    move: (fromPath: string, toPath: string) => storageRename(root, fromPath, toPath),
    copy: (fromPath: string, toPath: string) => storageCopy(root, fromPath, toPath),
    grep: (pattern: string, dir?: string) => storageGrep(root, pattern, dir),
    find: (namePattern: string, dir?: string) => storageFind(root, namePattern, dir),
    bash: (command: string, cwd?: string, timeoutMs?: number) => storageBash(command, cwd ?? '.', timeoutMs, root),
    clipboardSet: storageClipboardSet,
    clipboardGet: storageClipboardGet,
    open: storageOpen,
  };
}

export const createTermuxStorageTools = createStorageTools;
export const createTermuxStorage = createStorageTools;
export const termuxStorageTools = createStorageTools;

export function ensureTermuxStorageSymlink(): void {
  try {
    const home = process.env.HOME || '';
    const storage = path.join(home, 'storage');
    if (home && !fs.existsSync(storage)) {
      try { spawnSync('termux-setup-storage', { encoding: 'utf8' }); } catch {
        // Termux storage setup is optional; keep the helper non-fatal.
      }
    }
  } catch {
    // Storage discovery must not prevent the application from starting.
  }
}

export function termuxStoragePaths(): string[] {
  const home = process.env.HOME || '';
  return ['/storage/emulated/0', path.join(home, 'storage'), path.join(home, 'storage', 'shared')].filter(Boolean);
}
