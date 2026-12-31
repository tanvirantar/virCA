import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface McpServerConfig {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  disabled?: boolean;
  timeoutMs?: number;
  url?: string;
}

export interface McpTool {
  name: string;
  server: string;
  tool: string;
  description?: string;
  inputSchema?: any;
}

export interface McpServerStatus {
  name: string;
  status: 'connected' | 'failed' | 'disabled';
  tools: McpTool[];
  error?: string;
}

interface Pending { resolve: (v: any) => void; reject: (e: any) => void; timer: NodeJS.Timeout; }
interface Connection {
  cfg: McpServerConfig;
  proc: any;
  tools: McpTool[];
  status: 'connected' | 'failed' | 'disabled';
  error?: string;
  pending: Map<number, Pending>;
  nextId: number;
  buffer: string;
  exited: boolean;
}

const connectionsByName = new Map<string, Connection>();
const MAX_CONFIG_BYTES = 1_048_576;
const MAX_SERVERS = 64;
const MAX_ARGS = 128;
const MAX_ENV = 128;
const MAX_PENDING = 128;
const MAX_LINE_BYTES = 1_048_576;
const MAX_TOOLS = 500;
const MAX_SCHEMA_BYTES = 65_536;
const DEFAULT_TIMEOUT_MS = 15_000;

function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 &&
    value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

function normalize(s: any): McpServerConfig | null {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  const name = s.name;
  const command = s.command;
  if (!validText(name, 128) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) ||
      !validText(command, 4096)) return null;
  if (s.args !== undefined && (!Array.isArray(s.args) || s.args.length > MAX_ARGS ||
      s.args.some((arg: unknown) => typeof arg !== 'string' || arg.length > 8192 || /\u0000/.test(arg)))) return null;
  if (s.env !== undefined && (!s.env || typeof s.env !== 'object' || Array.isArray(s.env) ||
      Object.keys(s.env).length > MAX_ENV || Object.entries(s.env).some(([key, value]) =>
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== 'string' ||
        value.length > 8192 || /[\u0000\r\n]/.test(value)))) return null;
  if (s.disabled !== undefined && typeof s.disabled !== 'boolean') return null;
  const timeoutMs = s.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : s.timeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) return null;
  if (s.url !== undefined && !validText(s.url, 2048)) return null;
  return {
    name, command, args: s.args ? [...s.args] : [],
    env: s.env ? { ...s.env } : undefined,
    disabled: s.disabled === true, timeoutMs,
    ...(s.url ? { url: s.url } : {}),
  };
}

function readJson(p: string): any {
  try {
    const raw = readFileSync(p);
    if (raw.byteLength > MAX_CONFIG_BYTES) return null;
    const text = raw.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(raw)) return null;
    return JSON.parse(text);
  } catch { return null; }
}

export function loadMcpConfig(root: string): McpServerConfig[] {
  const merged = new Map<string, McpServerConfig>();
  for (const p of [join(homedir(), '.virca', 'mcp.json'), join(root, '.virca', 'mcp.json')]) {
    const raw = readJson(p);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const list: unknown[] = [];
    if (Array.isArray(raw.servers)) {
      if (raw.servers.length > MAX_SERVERS) continue;
      list.push(...raw.servers);
    } else if (raw.mcpServers && typeof raw.mcpServers === 'object' && !Array.isArray(raw.mcpServers)) {
      const entries = Object.entries(raw.mcpServers);
      if (entries.length > MAX_SERVERS) continue;
      for (const [name, value] of entries) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        list.push({ name, ...(value as any) });
      }
    }
    for (const item of list) {
      const cfg = normalize(item);
      if (cfg) merged.set(cfg.name, cfg);
    }
  }
  return [...merged.values()].slice(0, MAX_SERVERS);
}

export function saveMcpConfig(root: string, servers: McpServerConfig[]): void {
  if (!Array.isArray(servers) || servers.length > MAX_SERVERS) throw new Error('MCP config must contain at most 64 servers');
  const normalized = servers.map(normalize);
  if (normalized.some((cfg) => cfg === null)) throw new Error('MCP config contains an invalid server definition');
  const names = normalized.map((cfg) => cfg!.name);
  if (new Set(names).size !== names.length) throw new Error('MCP server names must be unique');
  const p = join(root, '.virca', 'mcp.json');
  mkdirSync(join(root, '.virca'), { recursive: true });
  const content = JSON.stringify({ servers: normalized }, null, 2);
  if (Buffer.byteLength(content, 'utf8') > MAX_CONFIG_BYTES) throw new Error('MCP config exceeds the 1 MiB limit');
  writeFileSync(p, content, { encoding: 'utf8', mode: 0o600 });
}

function makeConnection(cfg: McpServerConfig): Connection {
  return { cfg, proc: null, tools: [], status: cfg.disabled ? 'disabled' : 'failed', pending: new Map(), nextId: 1, buffer: '', exited: false };
}

function cleanup(conn: Connection): void {
  try { conn.proc?.kill?.(); } catch {}
  for (const pending of conn.pending.values()) {
    clearTimeout(pending.timer);
    pending.reject(new Error(`MCP server ${conn.cfg.name} connection closed`));
  }
  conn.pending.clear();
  conn.exited = true;
}

async function request(conn: Connection, method: string, params: any, timeoutMs: number): Promise<any> {
  if (conn.exited || !conn.proc || conn.proc.killed) throw new Error(`server ${conn.cfg.name} is not running`);
  if (conn.pending.size >= MAX_PENDING) throw new Error('MCP request capacity reached; retry after pending calls finish');
  if (!Number.isSafeInteger(conn.nextId) || conn.nextId >= Number.MAX_SAFE_INTEGER) throw new Error('MCP request ID capacity exhausted');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new Error('invalid MCP request timeout');
  const id = conn.nextId++;
  const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      conn.pending.delete(id);
      reject(new Error(`timeout waiting for ${method} on ${conn.cfg.name}`));
    }, timeoutMs);
    conn.pending.set(id, { resolve, reject, timer });
    try {
      conn.proc.stdin.write(payload, (error: Error | null | undefined) => {
        if (!error) return;
        const pending = conn.pending.get(id);
        if (!pending) return;
        conn.pending.delete(id);
        clearTimeout(pending.timer);
        pending.reject(error);
      });
    } catch (error) {
      conn.pending.delete(id);
      clearTimeout(timer);
      reject(error);
    }
  });
}

function handleStdout(conn: Connection, chunk: string): void {
  conn.buffer += chunk;
  if (Buffer.byteLength(conn.buffer, 'utf8') > MAX_LINE_BYTES) {
    conn.error = 'MCP server response exceeded the 1 MiB message limit';
    cleanup(conn);
    conn.status = 'failed';
    conn.tools = [];
    return;
  }
  let idx: number;
  while ((idx = conn.buffer.indexOf('\n')) >= 0) {
    const line = conn.buffer.slice(0, idx).trim();
    conn.buffer = conn.buffer.slice(idx + 1);
    if (!line) continue;
    let msg: any;
    try { msg = JSON.parse(line); } catch {
      conn.error = 'MCP server returned malformed JSON';
      cleanup(conn);
      conn.status = 'failed';
      conn.tools = [];
      return;
    }
    if (!msg || typeof msg !== 'object' || !Number.isSafeInteger(msg.id)) continue;
    const pending = conn.pending.get(msg.id);
    if (!pending) continue;
    conn.pending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(new Error(validText(msg.error.message, 1000) ? msg.error.message : 'MCP request failed'));
    else pending.resolve(msg.result);
  }
}

function normalizeTools(cfg: McpServerConfig, value: any): McpTool[] {
  if (!Array.isArray(value) || value.length > MAX_TOOLS) throw new Error('MCP server returned an invalid or oversized tool catalog');
  const names = new Set<string>();
  const tools: McpTool[] = [];
  for (const tool of value) {
    if (!tool || typeof tool !== 'object' || !validText(tool.name, 256) ||
        !/^[a-zA-Z0-9_.-]+$/.test(tool.name) || names.has(tool.name)) {
      throw new Error('MCP server returned an invalid or duplicate tool name');
    }
    names.add(tool.name);
    if (tool.description !== undefined && (typeof tool.description !== 'string' || tool.description.length > 4096)) {
      throw new Error(`MCP tool ${tool.name} has an invalid description`);
    }
    let schema = tool.inputSchema;
    if (schema !== undefined) {
      let encoded: string;
      try { encoded = JSON.stringify(schema); } catch { throw new Error(`MCP tool ${tool.name} has an invalid input schema`); }
      if (encoded === undefined || Buffer.byteLength(encoded, 'utf8') > MAX_SCHEMA_BYTES) {
        throw new Error(`MCP tool ${tool.name} input schema exceeds the 64 KiB limit`);
      }
      schema = JSON.parse(encoded);
    }
    tools.push({ name: `${cfg.name}__${tool.name}`, server: cfg.name, tool: tool.name,
      description: tool.description, inputSchema: schema });
  }
  return tools;
}

export async function connectMcpServer(input: McpServerConfig): Promise<McpServerStatus> {
  const cfg = normalize(input);
  if (!cfg) return { name: validText(input?.name, 128) ? input.name : 'invalid-server', status: 'failed', tools: [], error: 'invalid MCP server configuration' };
  const previous = connectionsByName.get(cfg.name);
  if (previous) cleanup(previous);
  const conn = makeConnection(cfg);
  connectionsByName.set(cfg.name, conn);
  if (cfg.disabled) return { name: cfg.name, status: 'disabled', tools: [] };
  if (cfg.url) {
    conn.error = 'HTTP transport is not supported in this version (stdio only)';
    return { name: cfg.name, status: 'failed', tools: [], error: conn.error };
  }
  try {
    const proc = spawn(cfg.command, cfg.args ?? [], {
      stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(cfg.env ?? {}) }, shell: false,
    });
    conn.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => handleStdout(conn, chunk));
    proc.on('exit', () => {
      conn.exited = true;
      for (const pending of conn.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`server ${cfg.name} exited`));
      }
      conn.pending.clear();
      if (conn.status === 'connected') {
        conn.status = 'failed';
        conn.tools = [];
        conn.error = 'MCP server exited unexpectedly';
      }
    });
    proc.on('error', () => {
      conn.exited = true;
      for (const pending of conn.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`server ${cfg.name} failed to start or communicate`));
      }
      conn.pending.clear();
      conn.status = 'failed';
      conn.tools = [];
      conn.error = 'MCP server failed to start or communicate';
    });
    await request(conn, 'initialize', {
      protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'virCA', version: '0.3.6' },
    }, cfg.timeoutMs!);
    if (conn.exited) throw new Error('MCP server exited during initialization');
    conn.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
    const toolsRes = await request(conn, 'tools/list', {}, cfg.timeoutMs!);
    conn.tools = normalizeTools(cfg, toolsRes?.tools);
    conn.status = 'connected';
    delete conn.error;
    return { name: cfg.name, status: 'connected', tools: conn.tools };
  } catch (error: any) {
    cleanup(conn);
    conn.status = 'failed';
    conn.error = validText(error?.message, 1000) ? error.message : 'MCP server connection failed';
    conn.tools = [];
    return { name: cfg.name, status: 'failed', tools: [], error: conn.error };
  }
}

export async function startMcpServers(root: string): Promise<McpServerStatus[]> {
  const cfgs = loadMcpConfig(root);
  const results: McpServerStatus[] = [];
  for (const cfg of cfgs) results.push(await connectMcpServer(cfg));
  return results;
}

export function getMcpServers(root: string): McpServerStatus[] {
  return loadMcpConfig(root).map((cfg) => {
    const conn = connectionsByName.get(cfg.name);
    if (!conn) return { name: cfg.name, status: cfg.disabled ? 'disabled' : 'failed', tools: [], error: 'not connected' };
    return { name: conn.cfg.name, status: conn.status, tools: [...conn.tools], ...(conn.error ? { error: conn.error } : {}) };
  });
}

export function getMcpTools(root: string): McpTool[] {
  const out: McpTool[] = [];
  for (const cfg of loadMcpConfig(root)) {
    const conn = connectionsByName.get(cfg.name);
    if (conn && conn.status === 'connected') out.push(...conn.tools);
  }
  return out;
}

export async function callMcpTool(_rootOrServer: any, ...rest: any[]): Promise<any> {
  let serverName: string | null = null;
  let toolName: string | null = null;
  let args: any = {};
  let timeoutMs: number | undefined;
  if (typeof rest[0] === 'string' && typeof rest[1] === 'string') {
    serverName = rest[0]; toolName = rest[1]; args = rest[2] ?? {}; timeoutMs = rest[3];
  } else if (typeof rest[0] === 'string') {
    const parts = rest[0].split('__');
    if (parts.length >= 2) { serverName = parts[0] ?? null; toolName = parts.slice(1).join('__'); }
    else toolName = rest[0];
    args = rest[1] ?? {}; timeoutMs = rest[2];
  }
  if (!serverName || !toolName || !validText(serverName, 128) || !validText(toolName, 256)) {
    throw new Error('callMcpTool: could not resolve a valid server/tool');
  }
  const conn = connectionsByName.get(serverName);
  if (!conn || conn.status !== 'connected') throw new Error(`MCP server ${serverName} is not connected`);
  if (!conn.tools.some((tool) => tool.tool === toolName)) throw new Error(`MCP tool ${toolName} is not available on ${serverName}`);
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new Error('MCP tool arguments must be a JSON object');
  let encoded: string;
  try { encoded = JSON.stringify(args); } catch { throw new Error('MCP tool arguments must be JSON-serializable'); }
  if (encoded === undefined || Buffer.byteLength(encoded, 'utf8') > MAX_SCHEMA_BYTES) {
    throw new Error('MCP tool arguments exceed the 64 KiB limit');
  }
  const timeout = timeoutMs ?? conn.cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return request(conn, 'tools/call', { name: toolName, arguments: JSON.parse(encoded) }, timeout);
}

// aliases
export const listMcpServers = getMcpServers;
export const listMcpTools = getMcpTools;
export const invokeMcpTool = callMcpTool;
export const mcpCallTool = callMcpTool;
export const connectMcp = connectMcpServer;
export const startMcp = startMcpServers;
export const loadMcpServers = startMcpServers;
