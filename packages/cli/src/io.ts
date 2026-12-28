import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, DEFAULT_CONFIG } from '@virca/config';

export function resolveDir(argv: string[]): string {
  let dir = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --dir');
      dir = argv[i + 1]!;
      i++;
    }
  }
  return path.resolve(dir);
}

export function configPath(dir: string): string {
  const preferred = path.join(dir, 'virCA.config.json');
  if (fs.existsSync(preferred)) return preferred;
  const legacy = path.join(dir, 'virca.config.json');
  if (fs.existsSync(legacy)) return legacy;
  return preferred;
}

export function readConfig(dir: string): any {
  const p = configPath(dir);
  if (!fs.existsSync(p)) return null;
  const raw = fs.readFileSync(p, 'utf8');
  const parsed = JSON.parse(raw);
  return loadConfig({ file: parsed });
}

export function writeConfigIfAbsent(dir: string): { path: string; written: boolean } {
  const p = configPath(dir);
  if (fs.existsSync(p)) {
    return { path: p, written: false };
  }
  fs.mkdirSync(dir, { recursive: true });
  const cfg = { ...DEFAULT_CONFIG, persistence: { driver: 'file', dir: '.virca' }, org: { enabledDepartments: [] } };
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return { path: p, written: true };
}