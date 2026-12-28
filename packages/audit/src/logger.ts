import { isSensitiveKey, containsCredentials } from '@virca/contracts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export interface LogRecord {
  readonly level: LogLevel;
  readonly time: string;
  readonly message: string;
  readonly [key: string]: unknown;
}

export type LogSink = (record: Record<string, unknown>) => void;

export interface LoggerOptions {
  level?: LogLevel;
  sink?: LogSink;
  bindings?: Record<string, unknown>;
}

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

function redact(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (containsCredentials(value)) return '[REDACTED]';
    return value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redact(item));
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redact(val);
    }
  }
  return out;
}

function defaultSink(record: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(record) + '\n');
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const level: LogLevel = options.level ?? 'info';
  const sink: LogSink = options.sink ?? defaultSink;
  const bindings: Record<string, unknown> = options.bindings ? { ...options.bindings } : {};

  const log = (lvl: LogLevel, message: string, fields?: Record<string, unknown>): void => {
    if (LEVEL_RANK[lvl] < LEVEL_RANK[level]) return;
    const record: Record<string, unknown> = {
      level: lvl,
      time: new Date().toISOString(),
      message,
      ...redact(bindings) as Record<string, unknown>,
      ...(fields ? (redact(fields) as Record<string, unknown>) : {}),
    };
    // correlationId handling: if bindings/fields include correlationId, keep; redact already applied.
    sink(record);
  };

  const logger: Logger = {
    debug: (m, f) => log('debug', m, f),
    info: (m, f) => log('info', m, f),
    warn: (m, f) => log('warn', m, f),
    error: (m, f) => log('error', m, f),
    child: (fields) => {
      const merged = { ...bindings, ...fields };
      return createLogger({ level, sink, bindings: merged });
    },
  };
  return logger;
}