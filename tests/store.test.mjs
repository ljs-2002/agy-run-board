import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTsModule, makeTempDir } from './helper.mjs';

const { RunBoardStore } = loadTsModule('src/shared/store.ts');

function mkTask(id, status, updatedAt, extra = {}) {
  return {
    id,
    title: id,
    source: 'script',
    status,
    pinned: false,
    createdAt: updatedAt - 1000,
    updatedAt,
    elapsed: 10,
    eta: 0,
    progress: status === 'done' ? 1 : 0.5,
    session: 's',
    command: 'echo hi',
    stages: [],
    kpis: [],
    highlights: [],
    logs: [],
    ...extra,
  };
}

test('caps logs at 500 lines and ~96 KB', () => {
  const dir = makeTempDir('rb-store-');
  try {
    const store = new RunBoardStore(dir);
    const logs = Array.from({ length: 650 }, (_, i) => ({
      ts: i,
      level: 'info',
      text: `line-${i}-${'x'.repeat(250)}`,
    }));
    const saved = store.saveTask(mkTask('t_cap', 'done', Date.now(), { logs }));
    assert.ok(saved.logs.length <= 500);
    const bytes = saved.logs.reduce((s, l) => s + Buffer.byteLength(l.text, 'utf8') + 24, 0);
    assert.ok(bytes <= 96 * 1024);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('prunes old and excess finished tasks while preserving pinned and running tasks', () => {
  const dir = makeTempDir('rb-prune-');
  try {
    const store = new RunBoardStore(dir);
    const now = Date.now();
    const dayMs = 24 * 3600 * 1000;

    store.saveTask(mkTask('old_done', 'done', now - 35 * dayMs));
    store.saveTask(mkTask('old_pinned', 'done', now - 45 * dayMs, { pinned: true }));
    store.saveTask(mkTask('running_task', 'running', now - 45 * dayMs));
    for (let i = 0; i < 7; i++) {
      store.saveTask(mkTask(`recent_${i}`, i % 2 === 0 ? 'done' : 'failed', now - i * 1000));
    }

    const { removedIds } = store.pruneTasks(
      {
        retentionDays: 30,
        maxDone: 5,
        capture: { colab: true, rclone: true, longCmd: true },
        longCmdThreshold: 60,
      },
      now,
    );

    assert.ok(removedIds.includes('old_done'));
    assert.ok(!removedIds.includes('old_pinned'));
    assert.ok(!removedIds.includes('running_task'));
    assert.equal(removedIds.length, 3); // old_done + 2 oldest of the 7 recent
    assert.ok(store.getTask('old_pinned'));
    assert.ok(store.getTask('running_task'));
    assert.ok(store.getTask('recent_0'));
    assert.equal(store.getTask('recent_6'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reconciles dead pid running tasks and cleanDone removes all unpinned finished (done + failed) tasks', () => {
  const dir = makeTempDir('rb-reconcile-');
  try {
    const store = new RunBoardStore(dir);
    const now = Date.now();
    store.saveTask(
      mkTask('dead_job', 'running', now - 30_000, {
        pid: 9999999,
        stages: [{ name: 'Run', status: 'running' }],
      }),
    );
    store.saveTask(mkTask('done_1', 'done', now));
    store.saveTask(mkTask('done_pin', 'done', now, { pinned: true }));
    store.saveTask(mkTask('failed_pin', 'failed', now, { pinned: true }));
    store.saveTask(mkTask('active_job', 'running', now, { pid: process.pid }));

    store.reconcileStaleTasks(now);
    const dead = store.getTask('dead_job');
    assert.equal(dead.status, 'failed');
    assert.equal(dead.stages[0].status, 'failed');

    const stats = store.computeStorageStats();
    assert.equal(stats.doneUnpinnedCount, 2);

    const deleted = store.cleanDone();
    assert.equal(deleted.length, 2);
    assert.deepEqual(deleted.map((t) => t.id).sort(), ['dead_job', 'done_1']);
    assert.ok(store.getTask('done_pin'));
    assert.ok(store.getTask('failed_pin'));
    assert.ok(store.getTask('active_job'));

    store.restoreTasks(deleted);
    assert.ok(store.getTask('dead_job'));
    assert.ok(store.getTask('done_1'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reconciles PID-less zombie running tasks (auto-heals waiting/done and fails >15m orphans)', () => {
  const dir = makeTempDir('rb-zombie-');
  try {
    const store = new RunBoardStore(dir);
    const now = Date.now();
    store.saveTask(
      mkTask('pidless_waiting', 'running', now - 30_000, {
        progress: 1,
        logs: [{ ts: now - 30_000, level: 'ok', text: '[run-board] 阶段完成 (provision) · 等待下一步' }],
      }),
    );
    store.saveTask(
      mkTask('pidless_orphan', 'running', now - 20 * 60_000, {
        progress: 0.4,
        stages: [{ name: 'Train', status: 'running' }],
      }),
    );

    store.reconcileStaleTasks(now);

    const healed = store.getTask('pidless_waiting');
    assert.equal(healed.status, 'done');
    assert.equal(healed.progress, 1);
    assert.equal(healed.eta, 0);

    const failed = store.getTask('pidless_orphan');
    assert.equal(failed.status, 'failed');
    assert.equal(failed.eta, 0);
    assert.equal(failed.stages[0].status, 'failed');
    assert.equal(failed.error.short, '任务长时间无心跳且无宿主进程');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneStaleSpecs deletes expired sp_*.json files while keeping fresh ones', () => {
  const dir = makeTempDir('rb-specs-');
  try {
    const store = new RunBoardStore(dir);
    const oldSpec = `${store.specsDir}/sp_old_1.json`;
    const freshSpec = `${store.specsDir}/sp_fresh_1.json`;
    fs.writeFileSync(oldSpec, '{}', 'utf8');
    fs.writeFileSync(freshSpec, '{}', 'utf8');

    const now = Date.now();
    const twoHoursAgo = new Date(now - 2 * 3600 * 1000);
    fs.utimesSync(oldSpec, twoHoursAgo, twoHoursAgo);

    const removed = store.pruneStaleSpecs(3600 * 1000, now);
    assert.equal(removed, 1);
    assert.equal(fs.existsSync(oldSpec), false);
    assert.equal(fs.existsSync(freshSpec), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
