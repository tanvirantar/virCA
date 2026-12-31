import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = process.cwd();
const require = createRequire(import.meta.url);
const tsc = require.resolve('typescript/bin/tsc');
const packagesRoot = path.join(root, 'packages');
const packageDirs = fs.readdirSync(packagesRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const packages = new Map();
for (const dir of packageDirs) {
  const packageDir = path.join(packagesRoot, dir);
  const manifestPath = path.join(packageDir, 'package.json');
  const tsconfigPath = path.join(packageDir, 'tsconfig.json');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(tsconfigPath)) continue;

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const dependencyNames = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ];
  packages.set(manifest.name, {
    name: manifest.name,
    dir,
    dependencies: [...new Set(dependencyNames)].filter((name) => name.startsWith('@virca/')),
  });
}

const completed = new Set();
const pending = new Map(packages);
const running = new Map();
const concurrency = 2;

function compile(pkg) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsc, '-p', path.join('packages', pkg.dir, 'tsconfig.json')], {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Build failed for ${pkg.name} (code=${code}, signal=${signal ?? 'none'})`));
    });
  });
}

while (pending.size > 0 || running.size > 0) {
  const ready = [...pending.values()]
    .filter((pkg) => pkg.dependencies.every((dependency) => !packages.has(dependency) || completed.has(dependency)))
    .sort((a, b) => a.name.localeCompare(b.name));

  while (ready.length > 0 && running.size < concurrency) {
    const pkg = ready.shift();
    pending.delete(pkg.name);
    console.log(`Building workspace package: ${pkg.name}`);
    const task = compile(pkg)
      .then(() => {
        completed.add(pkg.name);
        console.log(`Built workspace package: ${pkg.name}`);
      })
      .finally(() => running.delete(pkg.name));
    running.set(pkg.name, task);
  }

  if (running.size === 0) {
    if (pending.size === 0) break;
    const blocked = [...pending.values()].map((pkg) => `${pkg.name} -> ${pkg.dependencies.filter((dep) => packages.has(dep) && !completed.has(dep)).join(', ')}`);
    throw new Error(`Workspace build dependency cycle or unresolved dependency order:\\n${blocked.join('\\n')}`);
  }

  await Promise.race(running.values());
}

console.log(`Built ${completed.size} workspace packages with concurrency ${concurrency}.`);
