import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges } from '@virca/core';
import { execSync } from 'node:child_process';

export interface SecurityTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  severityThreshold?: 'low' | 'medium' | 'high' | 'critical';
  exclusions?: string[];
  onProgress?: (step: string) => void;
}

export interface SecurityTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
  findings: { file: string; line: number; issue: string; severity: string }[];
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: scan project files and dependencies for security issues for "${objective}".`;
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

const severityRank: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };

interface Finding { file: string; line: number; issue: string; severity: string }

function scanFiles(root: string, exclusions: string[] = []): Finding[] {
  const findings: Finding[] = [];
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'coverage', '.next']);
  const textExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.json', '.env', '.yml', '.yaml', '.sh', '.html', '.css', '.md', '.toml']);
  const patterns: { name: string; severity: string; regex: RegExp }[] = [
    { name: 'hardcoded secret assignment', severity: 'high', regex: /\b(password|secret|token|api[_-]?key)\s*[:=]\s*["'][^"']{6,}["']/i },
    { name: 'AWS access key', severity: 'high', regex: /AKIA[0-9A-Z]{16}/ },
    { name: 'OpenAI-style key', severity: 'high', regex: /sk-[A-Za-z0-9]{20,}/ },
    { name: 'Google API key', severity: 'high', regex: /AIza[0-9A-Za-z_-]{35}/ },
    { name: 'private key', severity: 'critical', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { name: 'eval usage', severity: 'medium', regex: /\beval\s*\(/ },
    { name: 'shell exec usage', severity: 'medium', regex: /\bexec\s*\(|child_process\.exec|shell\s*:\s*true/ },
    { name: 'dangerouslySetInnerHTML', severity: 'medium', regex: /dangerouslySetInnerHTML/ },
  ];
  const excludedSet = new Set(exclusions ?? []);
  function isExcluded(relPath: string, name: string): boolean {
    if (excludedSet.has(name)) return true;
    for (const ex of exclusions ?? []) {
      if (relPath === ex || relPath.startsWith(ex + path.sep) || name === ex) return true;
    }
    return false;
  }
  function walk(dir: string) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full);
      if (isExcluded(rel, entry.name)) continue;
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(full);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!textExtensions.has(ext) && entry.name !== '.env') continue;
        let stat: fs.Stats;
        try { stat = fs.statSync(full); } catch { continue; }
        if (stat.size > 200000) continue;
        let content: string;
        try { content = fs.readFileSync(full, 'utf8'); } catch { continue; }
        if (content.includes('\u0000')) continue;
        const rel = path.relative(root, full);
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          for (const p of patterns) {
            if (p.regex.test(lines[i]!)) {
              findings.push({ file: rel, line: i + 1, issue: p.name, severity: p.severity });
            }
          }
          // reset regex lastIndex for global? regexes not global, okay
        }
      }
    }
  }
  walk(root);
  return findings;
}

function auditDependencies(cwd: string): Finding[] {
  const findings: Finding[] = [];
  if (!fs.existsSync(path.join(cwd, 'package.json'))) return findings;
  try {
    execSync('npm audit --json', { cwd, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err: any) {
    const output = String(err?.stdout ?? err?.stderr ?? '');
    try {
      const parsed = JSON.parse(output);
      const vulns = parsed?.metadata?.vulnerabilities ?? {};
      const total = Object.values(vulns).reduce((a: number, b: any) => a + (typeof b === 'number' ? b : 0), 0);
      if (total > 0) findings.push({ file: 'package.json', line: 1, issue: `npm audit reports ${total} vulnerabilities`, severity: 'high' });
    } catch {
      // ignore parse errors
    }
  }
  return findings;
}

export async function runSecurityTask(input: SecurityTaskInput): Promise<SecurityTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const threshold = input.severityThreshold ?? 'medium';

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Scan');
  roles.push('Scan');
  const findings = scanFiles(input.cwd, input.exclusions ?? []);
  findings.push(...auditDependencies(input.cwd));

  input.onProgress?.('Review');
  roles.push('Review');
  const above = findings.filter((f) => severityRank[f.severity]! >= severityRank[threshold]!);

  const report = `# Security report\n\nObjective: ${objective}\n\nThreshold: ${threshold}\n\n## Findings\n${findings.length === 0 ? 'No findings.' : findings.map((f) => `- ${f.file}:${f.line} ${f.issue} (${f.severity})`).join('\n')}\n\n## Summary\n${findings.length} finding(s), ${above.length} at or above threshold.\n`;
  const prompt = `${objective}\n\n${notes}\n\nFindings:\n${findings.map((f) => `${f.file}:${f.line} ${f.issue} (${f.severity})`).join('\n') || 'none'}\n\nRespond with JSON only: {"files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. Provide fixes or a security report.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;
  if (files.length === 0) files = [{ path: 'security-report.md', content: report }];
  else if (!files.some((f) => f.path === 'security-report.md')) files.unshift({ path: 'security-report.md', content: report });
  const reportFile = files.find((f) => f.path === 'security-report.md');
  if (reportFile && reportFile.content.trim() === '') reportFile.content = report;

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
  if (above.length > 0) {
    const _se = new Error(`security findings above threshold: ${above.length}`);
    (_se as any).rollback = { files: rollbackFiles, cwd: input.cwd };
    throw _se;
  }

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
    findings,
  };
}
