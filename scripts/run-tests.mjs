import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = path.join(rootDir, 'tests');
const files = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => path.join(testsDir, f));

if (!files.length) {
  console.error('No *.test.mjs files found in tests/');
  process.exit(1);
}

const res = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
  cwd: rootDir,
  stdio: 'inherit',
});
process.exit(res.status ?? 1);
