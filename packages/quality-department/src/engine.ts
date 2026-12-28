import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges } from '@virca/core';
import { runShellCommand } from '@virca/core';

export interface QualityTaskInput {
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

export interface QualityTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: run configured quality checks for "${objective}" and report real results.`;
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

interface CommandResult {
  command: string;
  exitCode: number;
  output: string;
}

function runCommand(command: string, cwd: string, approvals?: any, requestedBy?: any): CommandResult {
  const result = runShellCommand({ command, cwd, approvals, requestedBy, timeoutMs: 120000 });
  return { command, exitCode: result.exitCode, output: result.output };
}

export async function runQualityTask(input: QualityTaskInput): Promise<QualityTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const commandList = [...(input.commands ?? [])];
  if (commandList.length === 0) throw new Error('no checks configured');

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Running checks');
  roles.push('Execution');

  const results: CommandResult[] = [];
  for (const command of commandList) {
    results.push(runCommand(command, input.cwd, input.approvals, input.requestedBy));
  }

  const failed = results.filter((r) => r.exitCode !== 0);
  input.onProgress?.('Review');
  roles.push('Review');

  const report = `# Quality report\n\nObjective: ${objective}\n\n## Checks\n${results.map((r) => `### ${r.command}\nExit code: ${r.exitCode}\n\n\`\`\`\n${r.output}\n\`\`\``).join('\n\n')}\n\n## Summary\n${failed.length === 0 ? 'All checks passed.' : `${failed.length} check(s) failed.`}\n`;
  const prompt = `${objective}\n\n${notes}\n\nCheck results:\n${results.map((r) => `${r.command}: exit ${r.exitCode}`).join('\n')}\n\nRespond with JSON only: {"files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. The QA report must reflect the real exit codes.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;
  if (files.length === 0) {
    files = [{ path: 'qa-report.md', content: report }];
  } else {
    // ensure report content is present if provider omitted it
    if (!files.some((f) => f.path === 'qa-report.md')) files.unshift({ path: 'qa-report.md', content: report });
  }
  // replace empty report if needed
  const reportFile = files.find((f) => f.path === 'qa-report.md');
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

  const commandsOut = results.map((r) => ({ command: r.command, exitCode: r.exitCode }));
  const testResults = [
    ...results.map((r) => ({ name: r.command, status: r.exitCode === 0 ? 'passed' : 'failed' })),
    ...tests,
  ];

  if (failed.length > 0) {
    const _qe = new Error(`quality checks failed: ${failed.map((r) => r.command).join(', ')}`);
    (_qe as any).rollback = { files: rollbackFiles, cwd: input.cwd };
    throw _qe;
  }

  const commands = commandsOut.length > 0 ? commandsOut : [{ command: 'write files', exitCode: 0 }];
  return {
    text,
    summary,
    artifacts,
    commands,
    tests: testResults,
    cwd: input.cwd,
    rollback: { files: rollbackFiles },
    output: { artifacts, commands, tests: testResults, cwd: input.cwd, rollback: { files: rollbackFiles } },
    roles,
  };
}
