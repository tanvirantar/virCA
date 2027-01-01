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

function readJson(p: string): any { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }

export function loadMcpConfig(root: string): McpServerConfig[] {
  const merged = new Map<string, McpServerConfig>();
  for (const p of [join(homedir(), '.virca', 'mcp.json'), join(root, '.virca', 'mcp.json')]) {
    const raw = readJson(p);
    if (!raw) continue;
    const list: McpServerConfig[] = [];
    if (Array.isArray(raw.servers)) for (const s of raw.servers) list.push(normalize(s));
    else if (raw.mcpServers && typeof raw.mcpServers === 'object') for (const [name, v] of Object.entries(raw.mcpServers)) list.push(normalize({ name, ...(v as any) }));
    for (const s of list) if (s && s.name && s.command) merged.set(s.name, s);
  }
  return [...merged.values()];
}

function normalize(s: any): McpServerConfig {
  return {
    name: String(s?.name ?? ''),
    command: String(s?.command ?? ''),
    args: Array.isArray(s?.args) ? s.args.map(String) : [],
    env: s?.env && typeof s.env === 'object' ? s.env : undefined,
    disabled: !!s?.disabled,
    timeoutMs: Number.isFinite(s?.timeoutMs) ? s.timeoutMs : 15000,
    ...(s?.url ? { url: String(s.url) } : {}),
  };
}

export function saveMcpConfig(root: string, servers: McpServerConfig[]): void {
  const p = join(root, '.virca', 'mcp.json');
  mkdirSync(join(root, '.virca'), { recursive: true });
  writeFileSync(p, JSON.stringify({ servers }, null, 2), 'utf8');
}

function makeConnection(cfg: McpServerConfig): Connection {
  return { cfg, proc: null, tools: [], status: cfg.disabled ? 'disabled' : 'failed', pending: new Map(), nextId: 1, buffer: '', exited: false };
}

function cleanup(conn: Connection): void { try { conn.proc?.kill?.(); } catch { /* Process may already be closed. */ } }

async function request(conn: Connection, method: string, params: any, timeoutMs: number): Promise<any> {
  if (conn.exited) throw new Error(`server ${conn.cfg.name} exited`);
  const id = conn.nextId++;
  const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { conn.pending.delete(id); reject(new Error(`timeout waiting for ${method} on ${conn.cfg.name}`)); }, timeoutMs);
    conn.pending.set(id, { resolve, reject, timer });
    try { conn.proc.stdin.write(payload); }
    catch (e) { conn.pending.delete(id); clearTimeout(timer); reject(e); }
  });
}

export async function connectMcpServer(cfg: McpServerConfig, authorize: (cfg: McpServerConfig) => Promise<boolean>): Promise<McpServerStatus> {
  if (cfg.disabled) {
    const conn = makeConnection(cfg);
    connectionsByName.set(cfg.name, conn);
    return { name: cfg.name, status: 'disabled', tools: [] };
  }
  if (cfg.url) {
    const conn = makeConnection(cfg);
    conn.status = 'failed'; conn.error = 'http transport not supported in this version (stdio only)';
    connectionsByName.set(cfg.name, conn);
    return { name: cfg.name, status: 'failed', tools: [], error: conn.error };
  }
  const existing = connectionsByName.get(cfg.name);
  if (!await authorize(cfg)) {
    if (existing) cleanup(existing);
    const denied = makeConnection(cfg);
    denied.status = 'failed';
    denied.error = 'startup approval denied';
    connectionsByName.set(cfg.name, denied);
    return { name: cfg.name, status: 'failed', tools: [], error: denied.error };
  }
  if (existing) cleanup(existing);
  const timeoutMs = cfg.timeoutMs ?? 15000;
  const conn: Connection = makeConnection(cfg);
  connectionsByName.set(cfg.name, conn);
  try {
    const proc = spawn(cfg.command, cfg.args ?? [], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(cfg.env ?? {}) }, shell: false });
    conn.proc = proc;
    conn.exited = false;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      conn.buffer += chunk;
      let idx: number;
      while ((idx = conn.buffer.indexOf('\n')) >= 0) {
        const line = conn.buffer.slice(0, idx).trim();
        conn.buffer = conn.buffer.slice(idx + 1);
        if (!line) continue;
        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg && typeof msg.id !== 'undefined' && conn.pending.has(msg.id)) {
          const p = conn.pending.get(msg.id)!;
          conn.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      }
    });
    proc.stderr.setEncoding('utf8');
    proc.on('exit', () => {
      conn.exited = true;
      for (const [, p] of conn.pending) { clearTimeout(p.timer); p.reject(new Error(`server ${cfg.name} exited`)); }
      conn.pending.clear();
    });
    proc.on('error', (e: any) => {
      conn.exited = true;
      for (const [, p] of conn.pending) { clearTimeout(p.timer); p.reject(e); }
      conn.pending.clear();
    });

    await request(conn, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'virCA', version: '0.3.6' } }, timeoutMs);
    try { conn.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n'); } catch { /* Connection may close during initialization. */ }
    const toolsRes = await request(conn, 'tools/list', {}, timeoutMs);
    const rawTools = Array.isArray(toolsRes?.tools) ? toolsRes.tools : [];
    conn.tools = rawTools.map((t: any) => ({
      name: `${cfg.name}__${t.name}`,
      server: cfg.name,
      tool: String(t.name),
      description: t.description ? String(t.description) : undefined,
      inputSchema: t.inputSchema,
    }));
    conn.status = 'connected';
    delete (conn as any).error;
    return { name: cfg.name, status: 'connected', tools: conn.tools };
  } catch (e: any) {
    cleanup(conn);
    conn.status = 'failed';
    conn.error = e?.message ? String(e.message) : String(e);
    conn.tools = [];
    return { name: cfg.name, status: 'failed', tools: [], error: conn.error };
  }
}

export async function startMcpServers(root: string, authorize: (cfg: McpServerConfig) => Promise<boolean>): Promise<McpServerStatus[]> {
  const cfgs = loadMcpConfig(root);
  const results: McpServerStatus[] = [];
  for (const cfg of cfgs) {
    results.push(await connectMcpServer(cfg, authorize));
  }
  return results;
}

export function getMcpServers(root: string): McpServerStatus[] {
  const cfgs = loadMcpConfig(root);
  return cfgs.map((cfg) => {
    const conn = connectionsByName.get(cfg.name);
    if (!conn) return { name: cfg.name, status: cfg.disabled ? 'disabled' : 'failed', tools: [], error: 'not connected' };
    if (conn.error) return { name: conn.cfg.name, status: conn.status, tools: conn.tools, error: conn.error };
    return { name: conn.cfg.name, status: conn.status, tools: conn.tools };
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
    // (root, server, tool, args?, timeout?)
    serverName = rest[0]; toolName = rest[1]; args = rest[2] ?? {}; timeoutMs = rest[3];
    // root is rootOrServer if string path; else ignore

  } else if (typeof rest[0] === 'string') {
    // (root, prefixedToolName, args?, timeout?)
    const prefixed = rest[0];
    const parts = prefixed.split('__');
    if (parts.length >= 2) { serverName = (parts[0] as string) ?? null; toolName = parts.slice(1).join('__'); }
    else { toolName = prefixed; }
    args = rest[1] ?? {}; timeoutMs = rest[2];

  }
  if (!serverName || !toolName) throw new Error('callMcpTool: could not resolve server/tool');
  const conn = connectionsByName.get(serverName);
  if (!conn || conn.status !== 'connected') throw new Error(`mcp server ${serverName} not connected`);
  const t = timeoutMs ?? conn.cfg.timeoutMs ?? 15000;
  const res = await request(conn, 'tools/call', { name: toolName, arguments: args ?? {} }, t);
  return res;
}

// aliases
export const listMcpServers = getMcpServers;
export const listMcpTools = getMcpTools;
export const invokeMcpTool = callMcpTool;
export const mcpCallTool = callMcpTool;
export const connectMcp = connectMcpServer;
export const startMcp = startMcpServers;
export const loadMcpServers = startMcpServers;
