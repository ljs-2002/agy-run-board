import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const compiledCache = new Map();

export function loadTsModule(relPath) {
  if (compiledCache.has(relPath)) return compiledCache.get(relPath);
  const abs = path.join(REPO_ROOT, relPath);
  const outDir = path.join(REPO_ROOT, '.run-board-test', 'compiled', String(process.pid));
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, relPath.replace(/[\\/]/g, '_') + '.cjs');
  esbuild.buildSync({
    entryPoints: [abs],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
  });
  delete require.cache[outFile];
  const mod = require(outFile);
  compiledCache.set(relPath, mod);
  return mod;
}

export function makeTempDir(prefix = 'rb-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
