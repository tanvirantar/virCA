import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges } from '@virca/core';

export interface ExperienceTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  commands?: readonly string[];
  approvals?: any;
  requestedBy?: any;
  onProgress?: (step: string) => void;
}

export interface ExperienceTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
  findings: { file: string; line: number; issue: string }[];
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: review real UI files for UX and accessibility issues for "${objective}".`;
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

interface Finding { file: string; line: number; issue: string }

function collectUiFiles(root: string): string[] {
  const out: string[] = [];
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'coverage', '.next']);
  const uiExtensions = new Set(['.html', '.htm', '.css', '.tsx', '.jsx', '.vue', '.svelte']);
  function walk(dir: string) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(full);
      } else if (entry.isFile() && uiExtensions.has(path.extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  walk(root);
  return out;
}

function scanUi(root: string): Finding[] {
  const findings: Finding[] = [];
  const files = collectUiFiles(root);
  if (files.length === 0) throw new Error('no UI files found');
  for (const full of files) {
    const rel = path.relative(root, full);
    const content = fs.readFileSync(full, 'utf8');
    const lines = content.split(/\r?\n/);
    const ext = path.extname(full).toLowerCase();
    if (ext === '.html' || ext === '.htm') {
      if (!/\blang\s*=/.test(content)) findings.push({ file: rel, line: 1, issue: 'missing lang attribute on html' });
      if (!/<meta[^>]+name=["']viewport["']/.test(content)) findings.push({ file: rel, line: 1, issue: 'missing viewport meta tag' });
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (/<img\b/.test(line) && !/\salt\s*=/.test(line)) findings.push({ file: rel, line: i + 1, issue: 'image missing alt text' });
      if (/<input\b/.test(line) && !/type=["']hidden["']/.test(line) && !/aria-label\s*=/.test(line) && !/<label\b/.test(line)) {
        findings.push({ file: rel, line: i + 1, issue: 'input missing label or aria-label' });
      }
      const widthMatch = line.match(/width\s*:\s*(\d+)px/i) || line.match(/w-\[(\d+)px\]/i);
      if (widthMatch) {
        const value = Number(widthMatch[1]);
        if (value > 0 && value < 44) findings.push({ file: rel, line: i + 1, issue: `tiny fixed width ${value}px` });
      }
    }
  }
  return findings;
}

export async function runExperienceTask(input: ExperienceTaskInput): Promise<ExperienceTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const commands = [...(input.commands ?? [])];

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('UI scan');
  roles.push('Scan');
  const findings = scanUi(input.cwd);

  input.onProgress?.('Review');
  roles.push('Review');
  const report = `# UX report\n\nObjective: ${objective}\n\n## Findings\n${findings.length === 0 ? 'No UX or accessibility findings.' : findings.map((f) => `- ${f.file}:${f.line} ${f.issue}`).join('\n')}\n\n## Summary\n${findings.length} finding(s).\n`;
  const prompt = `${objective}\n\n${notes}\n\nFindings:\n${findings.map((f) => `${f.file}:${f.line} ${f.issue}`).join('\n') || 'none'}\n\nRespond with JSON only: {"files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. Provide UX improvements or a report.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;
  if (files.length === 0) files = [{ path: 'ux-report.md', content: report }];
  else if (!files.some((f) => f.path === 'ux-report.md')) files.unshift({ path: 'ux-report.md', content: report });
  const reportFile = files.find((f) => f.path === 'ux-report.md');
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
  const fileChecks = runChecks(files, input.cwd);

  // optional configured checks
  let commandResults: { command: string; exitCode: number; output: string }[] = [];
  if (commands.length > 0) {
    const { runShellCommand } = await import('@virca/core');
    commandResults = commands.map((command) => {
      const result = runShellCommand({ command, cwd: input.cwd, approvals: (input as any).approvals, requestedBy: (input as any).requestedBy, timeoutMs: 120000 });
      return { command, exitCode: result.exitCode, output: result.output };
    });
  }
  const failedCommands = commandResults.filter((r) => r.exitCode !== 0);
  const tests = [
    ...fileChecks,
    ...commandResults.map((r) => ({ name: r.command, status: r.exitCode === 0 ? 'passed' : 'failed' })),
  ];
  if (failedCommands.length > 0) {
    const _xe = new Error(`experience checks failed: ${failedCommands.map((r) => r.command).join(', ')}`);
    (_xe as any).rollback = { files: rollbackFiles, cwd: input.cwd };
    throw _xe;
  }

  roles.push('Docs');
  const commandsOut = commandResults.length > 0 ? commandResults.map((r) => ({ command: r.command, exitCode: r.exitCode })) : (files.length > 0 ? [{ command: 'write files', exitCode: 0 }] : []);
  return {
    text,
    summary,
    artifacts,
    commands: commandsOut,
    tests,
    cwd: input.cwd,
    rollback: { files: rollbackFiles },
    output: { artifacts, commands: commandsOut, tests, cwd: input.cwd, rollback: { files: rollbackFiles } },
    roles,
    findings,
  };
}
