import fs from 'node:fs';
import path from 'node:path';
import { resolveProjectRoot, resolveConfinedPath } from './safe-file.js';

export interface BinaryWriteResult {
  path: string;
  bytes: number;
  mime: string;
}

const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function mimeFor(filePath: string, fallback = 'application/octet-stream'): string {
  return MIME_BY_EXT[path.extname(filePath).toLowerCase()] ?? fallback;
}

function toBuffer(data: string | Buffer | Uint8Array, encoding?: string): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (typeof data === 'string') {
    if (encoding === 'base64') {
      const cleaned = data.replace(/\s/g, '');
      if (!/^[A-Za-z0-9+/]+=*$/.test(cleaned) || cleaned.length % 4 !== 0) {
        throw new Error('invalid base64 content');
      }
      const buf = Buffer.from(cleaned, 'base64');
      // round-trip check
      if (buf.toString('base64').replace(/=+$/, '') !== cleaned.replace(/=+$/, '')) {
        throw new Error('invalid base64 content');
      }
      return buf;
    }
    return Buffer.from(data, 'utf8');
  }
  throw new Error('unsupported binary data type');
}

export function writeBinaryFile(
  root: unknown,
  filePath: unknown,
  data: string | Buffer | Uint8Array,
  options?: { mime?: string; maxBytes?: number; encoding?: string },
): BinaryWriteResult {
  const safeRoot = resolveProjectRoot(root);
  const rel = String(filePath ?? '');
  if (!rel.trim()) throw new Error('file path is required');
  const confined = resolveConfinedPath(safeRoot, rel);
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const buf = toBuffer(data, options?.encoding);
  if (buf.byteLength > maxBytes) throw new Error(`file too large: ${buf.byteLength} bytes exceeds cap ${maxBytes}`);
  fs.mkdirSync(path.dirname(confined), { recursive: true });
  fs.writeFileSync(confined, buf);
  const mime = options?.mime ?? mimeFor(confined);
  return { path: confined, bytes: buf.byteLength, mime };
}

export function readBinaryFile(root: unknown, filePath: unknown): { path: string; bytes: number; mime: string; data: Buffer; base64: string } {
  const safeRoot = resolveProjectRoot(root);
  const confined = resolveConfinedPath(safeRoot, String(filePath ?? ''));
  const stat = fs.statSync(confined);
  if (!stat.isFile()) throw new Error('not a file');
  const buf = fs.readFileSync(confined);
  return { path: confined, bytes: buf.byteLength, mime: mimeFor(confined), data: buf, base64: buf.toString('base64') };
}

export function writeBase64File(root: unknown, filePath: unknown, base64: string, options?: { mime?: string; maxBytes?: number }): BinaryWriteResult {
  return writeBinaryFile(root, filePath, base64, { ...options, encoding: 'base64' });
}

// Aliases
export const writeBinary = writeBinaryFile;
export const saveBinaryFile = writeBinaryFile;
export const writeAssetFile = writeBinaryFile;
export const writeFileBinary = writeBinaryFile;
export const readBinary = readBinaryFile;
export const readAssetFile = readBinaryFile;
export const writeBase64 = writeBase64File;

export interface WriteAssetArgs {
  path: string;
  content: string;
  mime?: string;
  encoding?: string;
}

export function writeAsset(root: unknown, args: WriteAssetArgs): BinaryWriteResult {
  return writeBinaryFile(root, String(args.path), String(args.content), (args.mime ? { mime: args.mime, encoding: args.encoding ?? 'base64' } : { encoding: args.encoding ?? 'base64' }));
}

export const writeAssetTool = writeAsset;

export const assetToolDefinitions = [
  {
    name: 'write_asset',
    description: 'Write a base64-encoded asset file inside the project root.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        mime: { type: 'string' },
      },
      required: ['path', 'content'],
    },
  },
];

export function createAssetToolHandlers(root: unknown) {
  return {
    write_asset: async (args: any) => writeAsset(root, args),
  };
}
