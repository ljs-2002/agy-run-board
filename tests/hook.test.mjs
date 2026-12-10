import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, loadTsModule, makeTempDir } from './helper.mjs';

const { evaluateHookInput, classifyHookCapture } = loadTsModule('src/hook/hook.ts');
const { RunBoardStore } = loadTsModule('src/shared/store.ts');

test('hook captures colab, rclone, ssh, and builds while skipping read-only commands', () => {
  const dir = makeTempDir('rb-hook-');
  try {
    const shouldWrap = [
      { CommandLine: 'colab --auth=adc new -s exp1 --gpu A100' },
      { CommandLine: 'colab --auth=adc new --session exp1 --gpu L4' },
      { CommandLine: 'colab --auth=adc usage' },
      { CommandLine: 'python3 colab_exec_guarded.py --session exp1' },
      { CommandLine: 'rclone copy ./data gdrive:/exp/data --progress' },
      { CommandLine: 'ssh alice@node-a800-02 "python eval.py"' },
      { CommandLine: 'cargo build --release' },
    ];
    for (const args of shouldWrap) {
      const out = evaluateHookInput({ toolCall: { name: 'run_command', args }, cwd: REPO_ROOT }, REPO_ROOT, dir);
      assert.equal(out.decision, 'ask');
      assert.ok(out.overwrite?.CommandLine?.includes('dist/rb.cjs'));
      assert.ok(out.overwrite?.CommandLine?.includes('--spec'));
    }

    const shouldSkip = [
      { CommandLine: 'git status' },
      { CommandLine: 'cd /data && git status && ls -la' },
      { CommandLine: 'git commit -m "fix colab new"' },
      { CommandLine: 'Get-ChildItem -Path .' },
      { CommandLine: 'nvidia-smi' },
      { CommandLine: 'cat bench_batch_sizes.py' },
      { CommandLine: 'colab --auth=adc sessions' },
      { CommandLine: 'colab --run-dir /tmp sessions' },
      { CommandLine: 'cd /data/paper && colab --auth=adc sessions' },
      { CommandLine: 'colab sessions; grep -n colab hook.cjs' },
      { CommandLine: 'colab new --help' },
      { CommandLine: 'colab --auth=adc new -h' },
      { CommandLine: 'rclone copy --help' },
      { CommandLine: 'python train.py --help' },
      { CommandLine: 'rclone lsf gdrive:/exp' },
      { CommandLine: 'python train.py', IsDaemon: true },
      { CommandLine: 'node dist/rb.cjs exec --spec foo.json' },
    ];
    for (const args of shouldSkip) {
      const out = evaluateHookInput({ toolCall: { name: 'run_command', args }, cwd: REPO_ROOT }, REPO_ROOT, dir);
      assert.equal(out.decision, 'ask');
      assert.equal(out.overwrite, undefined, `expected skip for ${args.CommandLine}`);
    }

    const store = new RunBoardStore(dir);
    const settings = store.getSettings();

    // First-principles: ANY non-instant command is captured with deferMs=3000 regardless of filename/env/WaitMs
    for (const args of [
      { CommandLine: 'CUDA_VISIBLE_DEVICES=1 /home/alice/venv/bin/python -u /data/paper/bench_batch_sizes.py', WaitMsBeforeAsync: 10000 },
      { CommandLine: 'mkdir -p out && python3 scripts/anything_custom.py', WaitMsBeforeAsync: 10000 },
      { CommandLine: 'pytest -q tests/' },
    ]) {
      const dec = classifyHookCapture(args, settings);
      assert.equal(dec.capture, true, `expected capture for ${args.CommandLine}`);
      assert.equal(dec.deferMs, 3000, `expected deferMs=3000 for ${args.CommandLine}`);
      const out = evaluateHookInput({ toolCall: { name: 'run_command', args }, cwd: REPO_ROOT }, REPO_ROOT, dir);
      assert.ok(out.overwrite?.CommandLine?.includes('dist/rb.cjs'));
    }

    // Known immediate captures have no deferMs
    for (const args of [
      { CommandLine: 'colab --auth=adc new -s exp1 --gpu L4' },
      { CommandLine: 'rclone copy ./data gdrive:/exp/data --progress' },
      { CommandLine: 'ssh alice@node-a800-02 "python eval.py"' },
      { CommandLine: 'python3 quick_bg.py', WaitMsBeforeAsync: 500 },
    ]) {
      const dec = classifyHookCapture(args, settings);
      assert.equal(dec.capture, true);
      assert.equal(dec.deferMs, undefined);
    }

    // Setting longCmd=false disables generic fallback while preserving colab/rclone
    const disabledSettings = { ...settings, capture: { colab: true, rclone: true, longCmd: false } };
    assert.equal(classifyHookCapture({ CommandLine: 'python3 bench_batch_sizes.py' }, disabledSettings).capture, false);
    assert.equal(classifyHookCapture({ CommandLine: 'colab --auth=adc new -s e1' }, disabledSettings).capture, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hook respects capture toggle settings and runs via dist/hook.cjs stdio', () => {
  const dir = makeTempDir('rb-hook-cli-');
  try {
    const store = new RunBoardStore(dir);
    store.saveSettings({ capture: { colab: false, rclone: true, longCmd: false } });

    const payload = JSON.stringify({
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'colab --auth=adc new -s exp1' },
      },
      cwd: REPO_ROOT,
    });
    const res = spawnSync('node', [path.join(REPO_ROOT, 'dist', 'hook.cjs')], {
      input: payload,
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(res.status, 0);
    const parsed = JSON.parse(res.stdout.trim());
    assert.equal(parsed.decision, 'ask');
    assert.equal(parsed.overwrite, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
