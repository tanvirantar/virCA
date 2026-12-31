import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { loadConfig, DEFAULT_CONFIG } from '@virca/config';

const MAX_CONFIG_FILE_BYTES = 1_048_576;

export function resolveDir(argv: string[]): string {
  let dir = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --dir');
      dir = argv[i + 1]!;
      i++;
    }
  }
  return path.resolve(dir);
}

function pathEntryExists(filePath: string): boolean {
  try { fs.lstatSync(filePath); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
    throw error;
  }
}

export function configPath(dir: string): string {
  const preferred = path.join(dir, 'virCA.config.json');
  if (pathEntryExists(preferred)) return preferred;
  const legacy = path.join(dir, 'virca.config.json');
  if (pathEntryExists(legacy)) return legacy;
  return preferred;
}

function readBoundedConfigFile(filePath: string): string {
  const before = fs.lstatSync(filePath);
  if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_CONFIG_FILE_BYTES) {
    throw new Error('Config file must be a regular, non-symlink file no larger than 1 MiB');
  }
  const descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size !== before.size || opened.size > MAX_CONFIG_FILE_BYTES ||
        (before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) {
      throw new Error('Config file changed or exceeded the 1 MiB limit');
    }
    const buffer = Buffer.alloc(MAX_CONFIG_FILE_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const count = fs.readSync(descriptor, buffer, total, buffer.length - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > MAX_CONFIG_FILE_BYTES || total !== opened.size) {
      throw new Error('Config file changed or exceeded the 1 MiB limit');
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, total));
    } catch {
      throw new Error('Config file must contain valid UTF-8 text');
    }
  } finally {
    fs.closeSync(descriptor);
  }
}

export function readConfig(dir: string): any {
  const p = configPath(dir);
  if (!pathEntryExists(p)) return null;
  const raw = readBoundedConfigFile(p);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Config file contains invalid JSON');
  }
  return loadConfig({ file: parsed });
}

export function writeConfigIfAbsent(dir: string): { path: string; written: boolean } {
  const p = configPath(dir);
  fs.mkdirSync(dir, { recursive: true });
  const cfg = { ...DEFAULT_CONFIG, persistence: { driver: 'file', dir: '.virca' }, org: { enabledDepartments: [] } };
  const content = JSON.stringify(cfg, null, 2) + '\n';
  let descriptor: number;
  try {
    descriptor = fs.openSync(p, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') return { path: p, written: false };
    throw error;
  }
  try {
    fs.writeFileSync(descriptor, content, 'utf8');
    fs.fsyncSync(descriptor);
  } catch (error) {
    try {
      const opened = fs.fstatSync(descriptor);
      const current = fs.lstatSync(p);
      if (current.isFile() && current.dev === opened.dev && current.ino === opened.ino) fs.unlinkSync(p);
    } catch {}
    throw error;
  } finally {
    fs.closeSync(descriptor);
  }
  return { path: p, written: true };
}

export function readBoundedFileBase64(filePath: string, maxBytes = 10 * 1_048_576): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 64 * 1_048_576) {
    throw new Error('Invalid file read limit');
  }
  const before = fs.lstatSync(filePath);
  if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > maxBytes) {
    throw new Error(`Input must be a regular, non-symlink file between 1 byte and ${maxBytes} bytes`);
  }
  const descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size !== before.size || opened.size < 1 || opened.size > maxBytes ||
        (before.ino !== 0 && opened.ino !== 0 && (before.dev !== opened.dev || before.ino !== opened.ino))) {
      throw new Error('Input file changed or exceeded its size limit');
    }
    const bytes = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total < bytes.length) {
      const count = fs.readSync(descriptor, bytes, total, bytes.length - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > maxBytes || total !== opened.size) {
      throw new Error('Input file changed or exceeded its size limit');
    }
    return bytes.subarray(0, total).toString('base64');
  } finally {
    fs.closeSync(descriptor);
  }
}
