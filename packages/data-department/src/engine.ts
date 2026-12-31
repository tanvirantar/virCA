import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges } from '@virca/core';

export interface DataTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  dataPath?: string;
  onProgress?: (step: string) => void;
}

export interface DataTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
  recordCount: number;
  columns: string[];
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: parse and validate input data for "${objective}", then analyze or transform it.`;
}

export function review(files: { path: string; content: string }[]): void {
  if (!Array.isArray(files)) throw new Error('review rejected: invalid file changes');
  for (const f of files) {
    if (!f.path || f.content === undefined) throw new Error('review rejected: invalid file change');
    if (String(f.content).trim() === '') throw new Error(`review rejected: empty file ${f.path}`);
  }
}

export function runChecks(files: { path: string; content: string }[], cwd: string): { name: string; status: string }[] {
  const results: { name: string; status: string }[] = [];
  for (const f of files) {
    const full = path.resolve(cwd, f.path);
    const ok = fs.existsSync(full) && fs.statSync(full).size > 0;
    results.push({ name: `file exists: ${f.path}`, status: ok ? 'passed' : 'failed' });
    if (!ok) throw new Error(`check failed: ${f.path}`);
  }
  if (files.length === 0) results.push({ name: 'no files to check', status: 'passed' });
  return results;
}

function findDataFile(cwd: string, dataPath?: string): string {
  if (dataPath) return path.resolve(cwd, dataPath);
  const entries = fs.readdirSync(cwd, { withFileTypes: true });
  for (const e of entries) {
    if (e.isFile() && (e.name.endsWith('.json') || e.name.endsWith('.csv'))) return path.resolve(cwd, e.name);
  }
  // one level deep
  for (const e of entries) {
    if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) {
      try {
        const sub = fs.readdirSync(path.resolve(cwd, e.name), { withFileTypes: true });
        for (const s of sub) {
          if (s.isFile() && (s.name.endsWith('.json') || s.name.endsWith('.csv'))) return path.resolve(cwd, e.name, s.name);
        }
      } catch {
        // ignore
      }
    }
  }
  throw new Error('no input data file found');
}

interface ParsedData {
  format: 'json' | 'csv';
  recordCount: number;
  columns: string[];
  preview: string;
}

function parseData(fullPath: string): ParsedData {
  const raw = fs.readFileSync(fullPath, 'utf8');
  if (fullPath.endsWith('.json')) {
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (Array.isArray(parsed)) {
      const columns = parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object' ? Object.keys(parsed[0]) : [];
      return { format: 'json', recordCount: parsed.length, columns, preview: JSON.stringify(parsed.slice(0, 5)) };
    }
    if (parsed && typeof parsed === 'object') {
      const columns = Object.keys(parsed);
      return { format: 'json', recordCount: 1, columns, preview: JSON.stringify(parsed).slice(0, 1000) };
    }
    throw new Error('JSON data must be an array or object');
  }
  // CSV
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) throw new Error('empty CSV');
  const header = lines[0]!.split(',').map((c) => c.trim());
  return { format: 'csv', recordCount: lines.length - 1, columns: header, preview: lines.slice(0, 6).join('\n') };
}

export async function runDataTask(input: DataTaskInput): Promise<DataTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Parse');
  roles.push('Parse');

  const fullPath = findDataFile(input.cwd, input.dataPath);
  const parsed = parseData(fullPath);
  if (parsed.recordCount <= 0) throw new Error('data has no records');

  input.onProgress?.('Validation');
  roles.push('Validation');
  if (parsed.columns.length === 0) throw new Error('data has no columns');

  input.onProgress?.('Analysis');
  roles.push('Analysis');
  const prompt = `${objective}\n\n${notes}\n\nData file: ${path.basename(fullPath)}\nFormat: ${parsed.format}\nRecords: ${parsed.recordCount}\nColumns: ${parsed.columns.join(', ')}\nPreview:\n${parsed.preview}\n\nRespond with JSON only: {"analysis":"<concrete analysis>","files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. Create any requested output files.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;
  let analysis = '';

  input.onProgress?.('Review');
  roles.push('Review');
  if (files.length === 0) {
    files = [{ path: 'data-analysis.md', content: `# Data analysis\n\nSource: ${path.basename(fullPath)}\nRecords: ${parsed.recordCount}\nColumns: ${parsed.columns.join(', ')}\n\n${analysis || summary}\n` }];
  }
  review(files);

  input.onProgress?.('Writing files');
  const artifacts: string[] = [];
  const rollbackFiles: { path: string; existed: boolean; before: string | null }[] = [];
  for (const f of files) {
    const target = path.resolve(input.cwd, f.path);
    let existed = false;
    let before: string | null = null;
    try {
      if (fs.existsSync(target)) {
        existed = true;
        before = fs.readFileSync(target, 'utf8');
      }
    } catch {
      // ignore read errors
    }
    safeWriteFile(input.cwd, f.path, f.content, { encoding: 'utf8', allowOverwrite: (input as any).allowOverwrite });
    artifacts.push(f.path);
    rollbackFiles.push({ path: f.path, existed, before });
  }

  input.onProgress?.('Checks');
  roles.push('Checks');
  const tests = runChecks(files, input.cwd);
  roles.push('Docs');

  const commands = files.length > 0 ? [{ command: 'write files', exitCode: 0 }, { command: 'check files', exitCode: 0 }] : [];
  return {
    text,
    summary,
    artifacts,
    commands,
    tests,
    cwd: input.cwd,
    rollback: { files: rollbackFiles },
    output: { artifacts, commands, tests, cwd: input.cwd, rollback: { files: rollbackFiles } },
    roles,
    recordCount: parsed.recordCount,
    columns: parsed.columns,
  };
}
