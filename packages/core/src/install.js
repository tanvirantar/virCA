import fs from 'node:fs';
import path from 'node:path';
import { runShellCommand } from './safe-shell.js';
import { resolveProjectRoot } from './safe-file.js';
export function detectPackageManager(root) {
    const safeRoot = resolveProjectRoot(root);
    if (fs.existsSync(path.join(safeRoot, 'pnpm-lock.yaml')))
        return 'pnpm';
    if (fs.existsSync(path.join(safeRoot, 'yarn.lock')))
        return 'yarn';
    if (fs.existsSync(path.join(safeRoot, 'bun.lockb')))
        return 'bun';
    if (fs.existsSync(path.join(safeRoot, 'package-lock.json')))
        return 'npm';
    return 'npm';
}
export function installPackages(root, packages = [], options = {}) {
    const safeRoot = resolveProjectRoot(root);
    const pm = options.packageManager ?? detectPackageManager(safeRoot);
    let command;
    if (packages && packages.length > 0) {
        if (pm === 'npm')
            command = `npm install ${packages.join(' ')}`;
        else if (pm === 'pnpm')
            command = `pnpm add ${packages.join(' ')}`;
        else if (pm === 'yarn')
            command = `yarn add ${packages.join(' ')}`;
        else if (pm === 'bun')
            command = `bun add ${packages.join(' ')}`;
        else
            command = `npm install ${packages.join(' ')}`;
    }
    else {
        if (pm === 'npm')
            command = 'npm install';
        else if (pm === 'pnpm')
            command = 'pnpm install';
        else if (pm === 'yarn')
            command = 'yarn install';
        else if (pm === 'bun')
            command = 'bun install';
        else
            command = 'npm install';
    }
    const result = runShellCommand({ command, cwd: safeRoot, approvals: options.approvals, requestedBy: options.requestedBy, timeoutMs: options.timeoutMs ?? 300000, env: options.env });
    return {
        packageManager: pm,
        command,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        output: result.output,
        success: result.exitCode === 0,
    };
}
// Tool helpers
export const installToolDefinitions = [
    { name: 'install_package', description: 'Install a package.', parameters: { type: 'object', properties: { packages: { type: 'array', items: { type: 'string' } } }, required: ['packages'] } },
];
export function createInstallToolHandlers(root) {
    return {
        install_package: async (args) => installPackages(root, Array.isArray(args?.packages) ? args.packages : []),
    };
}
//# sourceMappingURL=install.js.map