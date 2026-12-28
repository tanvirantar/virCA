import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const version = '0.2.7';
const releaseDir = path.join(root, 'release', `virca-${version}`);
const pkgDir = path.join(releaseDir, 'package');

function run(cmd) { execSync(cmd, { stdio: 'inherit', cwd: root }); }

run('npm run build');
run('npm run typecheck');

// guard: built web UI must be the current redesign, not stale markup
const webJsPath = path.join(root, 'dist', 'packages', 'cli', 'src', 'web.js');
const webJs = fs.readFileSync(webJsPath, 'utf8');
if (!webJs.includes('openDrawer') || !webJs.includes('emptyHint')) {
  throw new Error('release guard: built web.js is missing the new UI markers');
}
if (webJs.includes('bottomnav') || webJs.includes('sidebar')) {
  throw new Error('release guard: built web.js still contains old UI markup');
}

// clean
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(pkgDir, { recursive: true });

// copy dist
fs.cpSync(path.join(root, 'dist'), path.join(pkgDir, 'dist'), { recursive: true });

// bundle workspace packages
const packagesDir = path.join(root, 'packages');
const nodeModulesVirca = path.join(pkgDir, 'node_modules', '@virca');
fs.mkdirSync(nodeModulesVirca, { recursive: true });
for (const name of fs.readdirSync(packagesDir)) {
  const p = path.join(packagesDir, name);
  if (!fs.statSync(p).isDirectory()) continue;
  const srcPkg = path.join(p, 'package.json');
  if (!fs.existsSync(srcPkg)) continue;
  const pkg = JSON.parse(fs.readFileSync(srcPkg, 'utf8'));
  const dest = path.join(nodeModulesVirca, name);
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  const distSrc = path.join(p, 'dist');
  if (fs.existsSync(distSrc)) {
    fs.cpSync(distSrc, path.join(dest, 'dist'), { recursive: true });
  }
}

// prune source maps and declaration files to keep zip small
function prune(dir) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) prune(full);
    else if (name.endsWith('.map') || name.endsWith('.d.ts') || name.endsWith('.tsbuildinfo')) fs.rmSync(full);
  }
}
prune(path.join(pkgDir, 'dist'));
prune(path.join(pkgDir, 'node_modules'));

// write package.json
const packageJson = {
  name: 'virca',
  version,
  description: 'virCA - VIR Code Agent',
  type: 'module',
  main: 'dist/packages/cli/src/main.js',
  bin: { virCA: 'dist/packages/cli/src/main.js', virca: 'dist/packages/cli/src/main.js' },
  files: ['dist', 'node_modules'],
  engines: { node: '>=22.0.0', npm: '>=10.0.0' },
  dependencies: { pino: '^10.4.0' },
  private: false
};
fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n');

// create tarball manually
const tarball = path.join(root, `virca-${version}.tgz`);
execSync(`tar czf ${tarball} -C ${releaseDir} package`, { stdio: 'inherit' });
const size = fs.statSync(tarball).size;
console.log(`Created ${tarball} (${size} bytes)`);
