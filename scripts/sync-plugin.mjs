import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targetRoot =
  process.env.RUN_BOARD_PLUGIN_TARGET ||
  path.join(os.homedir(), '.gemini', 'config', 'plugins', 'run-board');

const filesToCopy = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'README.md',
  'assets/logo.svg',
  'rules/AGENTS.md',
  'skills/run-board/SKILL.md',
  'dist/server.cjs',
  'dist/rb.cjs',
  'dist/hook.cjs',
  'dist/ui.html',
];

fs.mkdirSync(targetRoot, { recursive: true });

let totalBytes = 0;
for (const rel of filesToCopy) {
  const src = path.join(root, rel);
  const dst = path.join(targetRoot, rel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing build artifact: ${src}`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  totalBytes += fs.statSync(dst).size;
}

console.log(`Synced ${filesToCopy.length} files to ${targetRoot} (${(totalBytes / 1024).toFixed(1)} KB total)`);
