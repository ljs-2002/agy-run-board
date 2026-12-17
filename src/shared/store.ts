import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ColabMeta,
  DEFAULT_SETTINGS,
  GroupMapEntry,
  HIGHLIGHTS_CAP,
  HISTORY_CAP,
  LOG_CAP,
  LOG_MAX_BYTES,
  RunBoardSettings,
  StorageStats,
  TaskRecord,
} from './types.js';

export function resolvePluginRoot(startDir?: string): string {
  const candidates = [
    process.env.PLUGIN_ROOT,
    process.env.RUN_BOARD_PLUGIN_ROOT,
    startDir ? path.resolve(startDir, '..') : undefined,
    path.resolve(__dirname, '..'),
    path.join(os.homedir(), '.gemini', 'config', 'plugins', 'run-board'),
  ].filter((x): x is string => Boolean(x));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'plugin.json')) || fs.existsSync(path.join(dir, 'dist'))) {
      return dir;
    }
  }
  return candidates[0] || path.join(os.homedir(), '.gemini', 'config', 'plugins', 'run-board');
}

export function resolveDataDir(cliDataDir?: string, pluginRoot?: string): string {
  const root = pluginRoot || resolvePluginRoot();
  if (cliDataDir && cliDataDir.trim()) {
    return path.resolve(cliDataDir.trim());
  }
  if (process.env.RUN_BOARD_DATA_DIR && process.env.RUN_BOARD_DATA_DIR.trim()) {
    return path.resolve(process.env.RUN_BOARD_DATA_DIR.trim());
  }
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return path.resolve(process.env.PLUGIN_DATA.trim());
  }
  const pointerFile = path.join(root, '.data-dir');
  try {
    if (fs.existsSync(pointerFile)) {
      const pointed = fs.readFileSync(pointerFile, 'utf8').trim();
      if (pointed) return path.resolve(pointed);
    }
  } catch {
    // ignore pointer read errors
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'run-board');
}

export function writeDataDirPointer(pluginRoot: string, dataDir: string): void {
  try {
    fs.mkdirSync(pluginRoot, { recursive: true });
    atomicWriteText(path.join(pluginRoot, '.data-dir'), dataDir + '\n');
  } catch {
    // ignore if pluginRoot is read-only
  }
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function atomicWriteText(filePath: string, content: string): void {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      lastErr = err;
      // Windows AV/concurrent readers can briefly lock target
      const end = Date.now() + 15 * (attempt + 1);
      while (Date.now() < end) {
        // short spin wait
      }
    }
  }
  try {
    fs.copyFileSync(tmp, filePath);
    fs.unlinkSync(tmp);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
    throw lastErr;
  }
}

export function atomicWriteJson(filePath: string, data: unknown): void {
  atomicWriteText(filePath, JSON.stringify(data));
}

export function readJsonSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function sanitizeTaskId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'task';
}

export function clampTaskFootprint(task: TaskRecord): TaskRecord {
  if (!Array.isArray(task.logs)) task.logs = [];
  if (task.logs.length > LOG_CAP) {
    task.logs = task.logs.slice(task.logs.length - LOG_CAP);
  }
  let totalBytes = 0;
  let cutIdx = task.logs.length;
  for (let i = task.logs.length - 1; i >= 0; i--) {
    const lineBytes = Buffer.byteLength(task.logs[i].text || '', 'utf8') + 24;
    if (totalBytes + lineBytes > LOG_MAX_BYTES && cutIdx < task.logs.length) {
      break;
    }
    totalBytes += lineBytes;
    cutIdx = i;
  }
  if (cutIdx > 0) {
    task.logs = task.logs.slice(cutIdx);
  }

  if (!Array.isArray(task.highlights)) task.highlights = [];
  if (task.highlights.length > HIGHLIGHTS_CAP) {
    task.highlights = task.highlights.slice(0, HIGHLIGHTS_CAP);
  }

  if (task.resources && task.resources.kind === 'transfer') {
    if (!Array.isArray(task.resources.history)) task.resources.history = [];
    if (task.resources.history.length > HISTORY_CAP) {
      task.resources.history = task.resources.history.slice(task.resources.history.length - HISTORY_CAP);
    }
  }

  const logsBytes = Buffer.byteLength(JSON.stringify(task.logs), 'utf8');
  const stagesBytes = Buffer.byteLength(JSON.stringify(task.stages || []), 'utf8');
  const kpisBytes = Buffer.byteLength(JSON.stringify(task.kpis || []), 'utf8');
  const totalEstBytes = logsBytes + stagesBytes + kpisBytes + 512;
  task.storageKB = Math.max(1, Math.round((totalEstBytes / 1024) * 10) / 10);
  return task;
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means process exists but owned by another user
    return code === 'EPERM';
  }
}

export function isTaskActivelyOwnedByOther(task: TaskRecord, selfPid = process.pid): boolean {
  if (task.ownerPid && task.ownerPid !== selfPid && isProcessAlive(task.ownerPid)) {
    return true;
  }
  if (
    (task.status === 'running' || task.status === 'reconnecting') &&
    task.pid &&
    task.pid !== selfPid &&
    isProcessAlive(task.pid)
  ) {
    return true;
  }
  return false;
}

export class RunBoardStore {
  readonly dataDir: string;
  readonly tasksDir: string;
  readonly specsDir: string;
  readonly settingsFile: string;
  readonly colabMetaFile: string;
  readonly groupsFile: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.tasksDir = path.join(this.dataDir, 'tasks');
    this.specsDir = path.join(this.dataDir, 'specs');
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this.colabMetaFile = path.join(this.dataDir, 'colab_meta.json');
    this.groupsFile = path.join(this.dataDir, 'groups.json');
    ensureDir(this.tasksDir);
    ensureDir(this.specsDir);
  }

  taskPath(id: string): string {
    return path.join(this.tasksDir, `${sanitizeTaskId(id)}.json`);
  }

  getSettings(): RunBoardSettings {
    const saved = readJsonSafe<Partial<RunBoardSettings>>(this.settingsFile);
    return {
      retentionDays: normalizeInt(saved?.retentionDays, DEFAULT_SETTINGS.retentionDays, 1, 365),
      maxDone: normalizeInt(saved?.maxDone, DEFAULT_SETTINGS.maxDone, 5, 500),
      longCmdThreshold: normalizeInt(
        saved?.longCmdThreshold,
        DEFAULT_SETTINGS.longCmdThreshold,
        5,
        3600,
      ),
      autoAppearSec: normalizeInt(saved?.autoAppearSec, DEFAULT_SETTINGS.autoAppearSec, 0, 60),
      capture: {
        colab: saved?.capture?.colab ?? DEFAULT_SETTINGS.capture.colab,
        rclone: saved?.capture?.rclone ?? DEFAULT_SETTINGS.capture.rclone,
        longCmd: saved?.capture?.longCmd ?? DEFAULT_SETTINGS.capture.longCmd,
      },
    };
  }

  saveSettings(patch: Partial<RunBoardSettings>): RunBoardSettings {
    const cur = this.getSettings();
    const next: RunBoardSettings = {
      retentionDays: normalizeInt(patch.retentionDays, cur.retentionDays, 1, 365),
      maxDone: normalizeInt(patch.maxDone, cur.maxDone, 5, 500),
      longCmdThreshold: normalizeInt(patch.longCmdThreshold, cur.longCmdThreshold, 5, 3600),
      autoAppearSec: normalizeInt(patch.autoAppearSec, cur.autoAppearSec, 0, 60),
      capture: {
        colab: patch.capture?.colab ?? cur.capture.colab,
        rclone: patch.capture?.rclone ?? cur.capture.rclone,
        longCmd: patch.capture?.longCmd ?? cur.capture.longCmd,
      },
    };
    atomicWriteJson(this.settingsFile, next);
    return next;
  }

  getColabMeta(): ColabMeta | null {
    return readJsonSafe<ColabMeta>(this.colabMetaFile);
  }

  saveColabMeta(meta: ColabMeta): void {
    atomicWriteJson(this.colabMetaFile, meta);
  }

  getGroups(): Record<string, GroupMapEntry> {
    return readJsonSafe<Record<string, GroupMapEntry>>(this.groupsFile) || {};
  }

  resolveGroupTask(groupKey: string, maxAgeMs = 6 * 3600 * 1000): TaskRecord | null {
    const groups = this.getGroups();
    const entry = groups[groupKey];
    if (!entry) return null;
    if (Date.now() - entry.updatedAt > maxAgeMs) return null;
    const task = this.getTask(entry.taskId);
    if (!task) return null;
    return task;
  }

  setGroupTask(groupKey: string, task: TaskRecord): void {
    const groups = this.getGroups();
    const now = Date.now();
    // Prune stale group mappings (> 24h) to keep groups.json tiny
    for (const [k, v] of Object.entries(groups)) {
      if (now - v.updatedAt > 24 * 3600 * 1000) {
        delete groups[k];
      }
    }
    groups[groupKey] = { taskId: task.id, updatedAt: now, source: task.source };
    atomicWriteJson(this.groupsFile, groups);
  }

  getTask(id: string): TaskRecord | null {
    return readJsonSafe<TaskRecord>(this.taskPath(id));
  }

  saveTask(task: TaskRecord): TaskRecord {
    clampTaskFootprint(task);
    atomicWriteJson(this.taskPath(task.id), task);
    if (
      task.groupKey &&
      (task.status === 'running' || task.status === 'reconnecting' || task.status === 'queued')
    ) {
      this.setGroupTask(task.groupKey, task);
    }
    return task;
  }

  deleteTask(id: string): TaskRecord | null {
    const fp = this.taskPath(id);
    const existing = readJsonSafe<TaskRecord>(fp);
    try {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch {
      // ignore
    }
    return existing;
  }

  restoreTasks(tasks: TaskRecord[]): number {
    let count = 0;
    for (const t of tasks) {
      if (t && t.id) {
        this.saveTask(t);
        count++;
      }
    }
    return count;
  }

  listTasks(): TaskRecord[] {
    if (!fs.existsSync(this.tasksDir)) return [];
    const files = fs.readdirSync(this.tasksDir);
    const tasks: TaskRecord[] = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const t = readJsonSafe<TaskRecord>(path.join(this.tasksDir, f));
      if (t && t.id) tasks.push(t);
    }
    return tasks;
  }

  reconcileStaleTasks(now = Date.now()): TaskRecord[] {
    const tasks = this.listTasks();
    for (const t of tasks) {
      const checkPid = t.ownerPid || t.pid;
      const staleMs = now - (t.updatedAt || t.createdAt);
      if ((t.status === 'running' || t.status === 'reconnecting') && checkPid) {
        if (staleMs > 15_000 && !isProcessAlive(checkPid)) {
          t.ownerPid = undefined;
          const allDone =
            t.stages.length > 0 && t.stages.every((s) => s.status === 'done' || s.status === 'skipped');
          if (allDone) {
            t.status = 'done';
            t.progress = 1;
            t.eta = 0;
          } else {
            t.status = 'failed';
            t.eta = 0;
            const runIdx = t.stages.findIndex((s) => s.status === 'running');
            if (runIdx >= 0) {
              t.stages[runIdx].status = 'failed';
            }
            if (!t.error) {
              t.error = {
                code: -1,
                stageIdx: runIdx >= 0 ? runIdx : Math.max(0, t.stages.length - 1),
                short: `进程已退出 (pid ${checkPid} 未正常收尾)`,
                trace: [`Process pid=${checkPid} is no longer running.`],
                hot: [0],
                hint: '后台进程意外终止或被强制关闭，未能写入最终退出码。',
              };
            }
          }
          t.updatedAt = now;
          this.saveTask(t);
        }
      } else if ((t.status === 'running' || t.status === 'reconnecting') && !checkPid) {
        const allDone =
          t.stages.length > 0 && t.stages.every((s) => s.status === 'done' || s.status === 'skipped');
        const hasWaitingNextStepLog = (t.logs || []).some(
          (l) => l.text.includes('阶段完成') && l.text.includes('等待下一步'),
        );
        if (staleMs > 15_000 && (t.progress === 1 || allDone || hasWaitingNextStepLog)) {
          t.status = 'done';
          t.progress = 1;
          t.eta = 0;
          t.updatedAt = now;
          this.saveTask(t);
        } else if (staleMs > 15 * 60_000) {
          t.status = 'failed';
          t.eta = 0;
          const runIdx = t.stages.findIndex((s) => s.status === 'running');
          if (runIdx >= 0) {
            t.stages[runIdx].status = 'failed';
          }
          if (!t.error) {
            t.error = {
              code: -1,
              stageIdx: runIdx >= 0 ? runIdx : Math.max(0, t.stages.length - 1),
              short: '任务长时间无心跳且无宿主进程',
              trace: ['Task stayed in running state without an ownerPid/pid or updates for >15m.'],
              hot: [0],
              hint: '宿主进程已不在运行但未能写入结束状态。',
            };
          }
          t.updatedAt = now;
          this.saveTask(t);
        }
      }
    }
    return tasks;
  }

  pruneTasks(settings?: RunBoardSettings, now = Date.now()): { removedIds: string[] } {
    const cfg = settings || this.getSettings();
    const tasks = this.listTasks();
    const cutoff = now - cfg.retentionDays * 24 * 3600 * 1000;
    const removedIds: string[] = [];

    const survivors: TaskRecord[] = [];
    for (const t of tasks) {
      const isFinished = t.status === 'done' || t.status === 'failed';
      if (isFinished && !t.pinned && (t.updatedAt || t.createdAt) < cutoff) {
        this.deleteTask(t.id);
        removedIds.push(t.id);
      } else {
        survivors.push(t);
      }
    }

    const unpinnedFinished = survivors
      .filter((t) => (t.status === 'done' || t.status === 'failed') && !t.pinned)
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));

    if (unpinnedFinished.length > cfg.maxDone) {
      const excess = unpinnedFinished.slice(cfg.maxDone);
      for (const victim of excess) {
        this.deleteTask(victim.id);
        removedIds.push(victim.id);
      }
    }

    this.pruneStaleSpecs(3600 * 1000, now);
    return { removedIds };
  }

  pruneStaleSpecs(maxAgeMs = 3600 * 1000, now = Date.now()): number {
    if (!fs.existsSync(this.specsDir)) return 0;
    let removed = 0;
    try {
      for (const f of fs.readdirSync(this.specsDir)) {
        if (!f.startsWith('sp_') || !f.endsWith('.json')) continue;
        const fp = path.join(this.specsDir, f);
        try {
          const st = fs.statSync(fp);
          if (st.mtimeMs < now - maxAgeMs) {
            fs.unlinkSync(fp);
            removed++;
          }
        } catch {
          // ignore per-file race
        }
      }
    } catch {
      // ignore dir scan failure
    }
    return removed;
  }

  cleanDone(): TaskRecord[] {
    const tasks = this.listTasks();
    const deleted: TaskRecord[] = [];
    for (const t of tasks) {
      if ((t.status === 'done' || t.status === 'failed') && !t.pinned) {
        this.deleteTask(t.id);
        deleted.push(t);
      }
    }
    return deleted;
  }

  computeStorageStats(tasks?: TaskRecord[]): StorageStats {
    const list = tasks || this.listTasks();
    let logsBytes = 0;
    let stagesBytes = 0;
    let metaBytes = 0;
    let doneUnpinnedCount = 0;
    for (const t of list) {
      if ((t.status === 'done' || t.status === 'failed') && !t.pinned) doneUnpinnedCount++;
      logsBytes += Buffer.byteLength(JSON.stringify(t.logs || []), 'utf8');
      stagesBytes += Buffer.byteLength(JSON.stringify(t.stages || []), 'utf8');
      metaBytes +=
        Buffer.byteLength(JSON.stringify(t.kpis || []), 'utf8') +
        Buffer.byteLength(JSON.stringify(t.highlights || []), 'utf8') +
        384;
    }
    const toKB = (b: number) => Math.round((b / 1024) * 10) / 10;
    const totalKB = toKB(logsBytes + stagesBytes + metaBytes);
    return {
      totalKB,
      taskCount: list.length,
      logsKB: toKB(logsBytes),
      stagesKB: toKB(stagesBytes),
      metaKB: toKB(metaBytes),
      doneUnpinnedCount,
    };
  }
}

function normalizeInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}
