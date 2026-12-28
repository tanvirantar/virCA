import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const tarball = path.join(root, 'virca-0.2.4.tgz');
if (!fs.existsSync(tarball)) {
  console.error('Missing tarball; run npm run release first');
  process.exit(1);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-smoke-'));
const prefix = path.join(tmp, 'prefix');
execSync(`npm install -g ${tarball} --prefix ${prefix}`, { stdio: 'inherit' });
const bin = path.join(prefix, 'bin', 'virca');
const version = execSync(`${bin} --version`).toString().trim();
const help = execSync(`${bin} --help`).toString().trim();
console.log('version:', version);
console.log('help:', help.split('\\n')[0]);
if (version !== '0.2.4') process.exit(1);
