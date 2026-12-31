import { isSensitiveKey, containsCredentials } from '@virca/contracts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const LEVEL_RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const MAX_LOG_DEPTH = 8;
const MAX_LOG_NODES = 1_000;
const MAX_LOG_STRING = 8_192;

export interface LogRecord {
  readonly level: LogLevel;
  readonly time: string;
  readonly message: string;
  readonly [key: string]: unknown;
}
export type LogSink = (record: Record<string, unknown>) => void;
export interface LoggerOptions { level?: LogLevel; sink?: LogSink; bindings?: Record<string, unknown>; }
export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

function redact(value: unknown): unknown {
  const seen = new WeakSet<object>();
  let nodes = 0;
  const visit = (item: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > MAX_LOG_NODES || depth > MAX_LOG_DEPTH) return '[TRUNCATED]';
    if (item === null || item === undefined || typeof item === 'boolean' || typeof item === 'number') return item;
    if (typeof item === 'string') {
      const bounded = item.length > MAX_LOG_STRING ? item.slice(0, MAX_LOG_STRING) + '[TRUNCATED]' : item;
      return containsCredentials(bounded) ? '[REDACTED]' : bounded;
    }
    if (typeof item !== 'object') return String(item);
    if (seen.has(item)) return '[CIRCULAR]';
    seen.add(item);
    if (Array.isArray(item)) {
      const result = item.slice(0, 100).map((entry) => visit(entry, depth + 1));
      if (item.length > 100) result.push('[TRUNCATED]');
      seen.delete(item);
      return result;
    }
    const result: Record<string, unknown> = {};
    let count = 0;
    for (const [key, entry] of Object.entries(item as Record<string, unknown>)) {
      if (count >= 100) { result.__truncated = true; break; }
      result[key] = isSensitiveKey(key) ? '[REDACTED]' : visit(entry, depth + 1);
      count += 1;
    }
    seen.delete(item);
    return result;
  };
  return visit(value, 0);
}

function defaultSink(record: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(record) + '\n');
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? 'info';
  if (!(level in LEVEL_RANK)) throw new TypeError('Invalid log level');
  const sink = options.sink ?? defaultSink;
  const bindings = options.bindings ? { ...options.bindings } : {};
  const log = (lvl: LogLevel, message: string, fields?: Record<string, unknown>): void => {
    if (LEVEL_RANK[lvl] < LEVEL_RANK[level]) return;
    const safeMessage = typeof message === 'string' ? (containsCredentials(message) ? '[REDACTED]' : message.slice(0, MAX_LOG_STRING)) : '[INVALID MESSAGE]';
    const record: Record<string, unknown> = {
      level: lvl,
      time: new Date().toISOString(),
      message: safeMessage,
      ...(redact(bindings) as Record<string, unknown>),
      ...(fields ? (redact(fields) as Record<string, unknown>) : {}),
    };
    sink(record);
  };
  return {
    debug: (m, f) => log('debug', m, f),
    info: (m, f) => log('info', m, f),
    warn: (m, f) => log('warn', m, f),
    error: (m, f) => log('error', m, f),
    child: (fields) => createLogger({ level, sink, bindings: { ...bindings, ...fields } }),
  };
}
