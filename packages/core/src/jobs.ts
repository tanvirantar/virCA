import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { classifyCommandRisk } from './safe-shell.js';
import { resolveProjectRoot } from './safe-file.js';
import { loadPermissionRules, checkPermission } from './permissions.js';

export interface JobRecord {
  id: string;
  command: string;
  root: string;
  pid: number | null;
  status: 'running' | 'exited' | 'killed' | 'failed';
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
  logPath: string;
  timeoutMs: number | null;
}

export interface StartJobOptions {
  approvals?: any;
  requestedBy?: any;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

function jobsDir(root: string): string {
  return path.join(root, '.virCA', 'jobs');
}

function jobDir(root: string, id: string): string {
  return path.join(jobsDir(root), id);
}

function metaPath(root: string, id: string): string {
  return path.join(jobDir(root, id), 'job.json');
}

function readMeta(root: string, id: string): JobRecord | null {
  try {
    return JSON.parse(fs.readFileSync(metaPath(root, id), 'utf8')) as JobRecord;
  } catch {
    return null;
  }
}

function writeMeta(root: string, record: JobRecord): void {
  const dir = jobDir(root, record.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(metaPath(root, record.id), JSON.stringify(record, null, 2), 'utf8');
}

function refreshStatus(root: string, record: JobRecord): JobRecord {
  if (record.status !== 'running' || !record.pid) return record;
  try {
    process.kill(record.pid, 0);
    return record;
  } catch {
    // process exited; try read exit code? We cannot get after the fact; mark exited with null if unknown.
    record.status = 'exited';
    record.endedAt = record.endedAt ?? new Date().toISOString();
    writeMeta(root, record);
    return record;
  }
}

export function listJobs(root: unknown): JobRecord[] {
  const safeRoot = resolveProjectRoot(root);
  const dir = jobsDir(safeRoot);
  if (!fs.existsSync(dir)) return [];
  const out: JobRecord[] = [];
  for (const name of fs.readdirSync(dir)) {
    const rec = readMeta(safeRoot, name);
    if (rec) out.push(refreshStatus(safeRoot, rec));
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

export function getJob(root: unknown, id: string): JobRecord | null {
  const safeRoot = resolveProjectRoot(root);
  const rec = readMeta(safeRoot, id);
  if (!rec) return null;
  return refreshStatus(safeRoot, rec);
}

export function startJob(root: unknown, command: string, options: StartJobOptions = {}): JobRecord {
  const safeRoot = resolveProjectRoot(root);
  if (typeof command !== 'string' || command.trim() === '') throw new Error('command is required');
  const risk = classifyCommandRisk(command);
  const decision = checkPermission(loadPermissionRules(safeRoot), { tool: 'bash', command });
  if (decision.effect === 'deny') throw new Error('permission denied for background command: ' + (decision.reason || command));
  if (risk.risky || decision.effect === 'ask') {
    const approvals = options.approvals;
    if (!approvals) throw new Error('approval required for risky command');
    // require an already-approved approval; do not auto-request here
    const existing = Array.isArray(approvals.list?.()) ? approvals.list().find((a: any) => a.action === 'shell.exec' && a.resource === command && a.status === 'approved') : undefined;
    if (!existing) throw new Error('approval required for risky command');
  }

  const id = `job_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
  const dir = jobDir(safeRoot, id);
  fs.mkdirSync(dir, { recursive: true });
  const logPath = path.join(dir, 'output.log');
  fs.writeFileSync(logPath, '', 'utf8');

  const logFd = fs.openSync(logPath, 'a');
  const child = spawn(command, {
    cwd: safeRoot,
    shell: true,
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, ...(options.env ?? {}) },
  });
  fs.closeSync(logFd);

  const record: JobRecord = {
    id,
    command,
    root: safeRoot,
    pid: child.pid ?? null,
    status: 'running',
    exitCode: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    logPath,
    timeoutMs: options.timeoutMs ?? null,
  };
  writeMeta(safeRoot, record);

  child.on('exit', (code, signal) => {
    const rec = readMeta(safeRoot, id);
    if (!rec) return;
    rec.status = signal ? 'killed' : 'exited';
    rec.exitCode = typeof code === 'number' ? code : null;
    rec.endedAt = new Date().toISOString();
    writeMeta(safeRoot, rec);
  });

  if (options.timeoutMs && child.pid) {
    setTimeout(() => {
      try { process.kill(-child.pid!, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* ignore */ } }
      setTimeout(() => {
        try { process.kill(-child.pid!, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
      }, 2000);
    }, options.timeoutMs);
  }

  // store child reference not persisted
  (globalThis as any).__vircaJobs = (globalThis as any).__vircaJobs || new Map();
  (globalThis as any).__vircaJobs.set(id, child);
  return record;
}

export function jobLogs(root: unknown, id: string, lines = 200): { id: string; lines: string[]; totalLines: number } {
  const safeRoot = resolveProjectRoot(root);
  const rec = getJob(safeRoot, id);
  if (!rec) throw new Error('job not found');
  const content = fs.readFileSync(rec.logPath, 'utf8');
  const all = content.split(/\r?\n/);
  const totalLines = all.length;
  const tail = all.slice(Math.max(0, all.length - lines));
  return { id, lines: tail, totalLines };
}

export function stopJob(root: unknown, id: string): JobRecord {
  const safeRoot = resolveProjectRoot(root);
  const rec = getJob(safeRoot, id);
  if (!rec) throw new Error('job not found');
  if (rec.status !== 'running' || !rec.pid) return rec;
  try { process.kill(-rec.pid, 'SIGTERM'); } catch { /* ignore */ }
  const updated: JobRecord = { ...rec, status: 'killed', endedAt: new Date().toISOString() };
  writeMeta(safeRoot, updated);
  return updated;
}

// Aliases
export const runInBackground = startJob;
export const backgroundJob = startJob;
export const startBackgroundJob = startJob;
export const jobStatus = getJob;
export const getBackgroundJob = getJob;
export const backgroundJobStatus = getJob;
export const jobLog = jobLogs;
export const readJobLogs = jobLogs;
export const killJob = stopJob;
export const cancelJob = stopJob;


export const jobToolDefinitions = [
  { name: 'run_in_background', description: 'Start a background job.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
  { name: 'job_status', description: 'Get background job status.', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'job_logs', description: 'Read background job logs.', parameters: { type: 'object', properties: { id: { type: 'string' }, lines: { type: 'number' } }, required: ['id'] } },
];

export function createJobToolHandlers(root: unknown, approvals?: any) {
  return {
    run_in_background: async (args: any) => startJob(root, String(args.command), { approvals }),
    job_status: async (args: any) => getJob(root, String(args.id)),
    job_logs: async (args: any) => jobLogs(root, String(args.id), Number(args.lines ?? 200)),
  };
}
