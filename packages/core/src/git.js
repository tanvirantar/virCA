import path from 'node:path';
import { runShellCommand } from './safe-shell.js';
import { resolveProjectRoot, resolveConfinedPath } from './safe-file.js';
function runGit(root, command, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    const result = runShellCommand({
        command,
        cwd: safeRoot,
        approvals: options.approvals,
        requestedBy: options.requestedBy,
        timeoutMs: options.timeoutMs ?? 120000,
        env: options.env,
    });
    const isRepo = result.exitCode === 0 || !/not a git repository/i.test(result.stderr + result.stdout + result.output);
    return {
        command: result.command,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        output: result.output,
        isRepo,
    };
}
export function isGitRepo(root) {
    const safeRoot = resolveProjectRoot(root);
    const r = runShellCommand({ command: 'git rev-parse --is-inside-work-tree', cwd: safeRoot, timeoutMs: 30000 });
    return r.exitCode === 0 && r.stdout.trim() === 'true';
}
export function gitStatus(root, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    const r = runGit(safeRoot, 'git status --porcelain=v1 -b', options);
    const lines = r.stdout.split(/\r?\n/).filter(Boolean);
    const branchLine = lines.find((l) => l.startsWith('##')) ?? '';
    const branch = String(branchLine).replace(/^##\s*/, '').split('...')[0]?.trim() ?? '';
    const changes = lines.filter((l) => !l.startsWith('##'));
    return { ...r, branch, clean: changes.length === 0 };
}
export function gitDiff(root, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    const cmd = options.staged ? 'git diff --cached' : 'git diff';
    return runGit(safeRoot, cmd, options);
}
export function gitLog(root, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    const n = Number(options.limit ?? 10);
    return runGit(safeRoot, `git log --oneline -n ${n}`, options);
}
export function gitBranch(root, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    return runGit(safeRoot, 'git branch --show-current', options);
}
export function gitAdd(root, files, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    if (!Array.isArray(files) || files.length === 0)
        throw new Error('files required');
    // confine each path
    const confined = files.map((f) => {
        const resolved = resolveConfinedPath(safeRoot, f);
        return path.relative(safeRoot, resolved);
    });
    const cmd = `git add -- ${confined.map((f) => JSON.stringify(f)).join(' ')}`;
    return runGit(safeRoot, cmd, options);
}
export function gitCommit(root, message, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    if (typeof message !== 'string' || message.trim() === '')
        throw new Error('commit message is required');
    const approvals = options.approvals;
    const command = `git commit -m ${JSON.stringify(message)}`;
    // manual approval gate for commit
    if (approvals) {
        const requestedBy = options.requestedBy ?? { kind: 'system', id: 'git', capabilities: [] };
        const existing = Array.isArray(approvals.list?.())
            ? approvals.list().find((a) => a.action === 'shell.exec' && a.resource === command && a.requestedBy?.id === requestedBy?.id)
            : undefined;
        let approval = existing;
        if (!approval) {
            approval = approvals.request({ action: 'shell.exec', resource: command, requestedBy, requiredApproverKind: options.requiredApproverKind ?? 'user', ttlMs: options.ttlMs ?? 300000 });
        }
        const current = typeof approvals.get === 'function' ? approvals.get(approval.id) : approval;
        const status = current?.status ?? approval.status;
        if (status === 'denied' || status === 'expired')
            throw new Error(`Approval denied for command: ${command}`);
        if (status === 'pending' || status === 'awaiting_approval')
            throw new Error(`Approval required for command: ${command}`);
        if (status === 'approved') {
            try {
                approvals.consume(approval.id);
            }
            catch { /* ignore */ }
        }
    }
    return runGit(safeRoot, command, { ...options, approvals: undefined });
}
export function gitCreateBranch(root, name, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    if (!name)
        throw new Error('branch name required');
    return runGit(safeRoot, `git checkout -b ${JSON.stringify(name)}`, options);
}
export function gitSwitchBranch(root, name, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    if (!name)
        throw new Error('branch name required');
    return runGit(safeRoot, `git checkout ${JSON.stringify(name)}`, options);
}
export function gitRevertLast(root, options = {}) {
    const safeRoot = resolveProjectRoot(root);
    return runGit(safeRoot, 'git revert --no-edit HEAD', options);
}
// Tool helpers
export const gitToolDefinitions = [
    { name: 'git_status', description: 'Get git status.', parameters: { type: 'object', properties: {} } },
    { name: 'git_diff', description: 'Get git diff.', parameters: { type: 'object', properties: { staged: { type: 'boolean' } } } },
    { name: 'git_commit', description: 'Commit changes with a message.', parameters: { type: 'object', properties: { message: { type: 'string' }, files: { type: 'array', items: { type: 'string' } } }, required: ['message'] } },
];
export function createGitToolHandlers(root) {
    return {
        git_status: async () => gitStatus(root),
        git_diff: async (args) => gitDiff(root, { staged: !!args?.staged }),
        git_commit: async (args) => {
            if (Array.isArray(args?.files))
                await gitAdd(root, args.files);
            return gitCommit(root, String(args.message));
        },
    };
}
//# sourceMappingURL=git.js.map