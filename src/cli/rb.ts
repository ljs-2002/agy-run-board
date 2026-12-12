#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import {
  LineTelemetryParser,
  applyRbPayload,
  pushHighlight,
  pushLogLine,
  recalcTaskProgress,
  registerWatchRules,
} from '../shared/parser.js';
import {
  RunBoardStore,
  isTaskActivelyOwnedByOther,
  resolveDataDir,
  resolvePluginRoot,
  sanitizeTaskId,
} from '../shared/store.js';
import { ExecSpec, LogWatchRule, TaskRecord, TaskSource, TaskStage } from '../shared/types.js';

interface ParsedClassification {
  source: TaskSource;
  title: string;
  groupKey?: string;
  colabStage?: 'provision' | 'upload_code' | 'install' | 'exec' | 'upload_result';
  isColabUsageOnly?: boolean;
  sessionName?: string;
}

const VALID_SOURCES = new Set<TaskSource>(['colab', 'transfer', 'ssh', 'build', 'script']);
const SOURCE_ALIASES: Record<string, TaskSource> = {
  local: 'script',
  python: 'script',
  shell: 'script',
  bash: 'script',
  job: 'script',
  train: 'script',
  training: 'script',
  gpu: 'script',
  rclone: 'transfer',
  upload: 'transfer',
  download: 'transfer',
  sync: 'transfer',
  drive: 'transfer',
  remote: 'ssh',
  cluster: 'ssh',
  slurm: 'ssh',
  compile: 'build',
  cargo: 'build',
  docker: 'build',
  ci: 'build',
  test: 'build',
  'google-colab': 'colab',
  'colab-runner': 'colab',
};

export function normalizeSource(raw?: string): { source?: TaskSource; warning?: string } {
  if (!raw || !raw.trim()) return {};
  const lower = raw.trim().toLowerCase();
  if (VALID_SOURCES.has(lower as TaskSource)) {
    return { source: lower as TaskSource };
  }
  const mapped = SOURCE_ALIASES[lower];
  if (mapped) {
    return { source: mapped };
  }
  return {
    warning: `[run-board] WARN: unknown --source "${raw}" (valid: colab | transfer | ssh | build | script); falling back to auto-detection.`,
  };
}

function makeTaskId(prefix: string): string {
  const ts = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 7);
  return sanitizeTaskId(`${prefix}_${ts}_${rand}`);
}

function extractColabSession(cmd: string): string | undefined {
  const m1 = cmd.match(/(?:--session|-s)\s+["']?([A-Za-z0-9._-]+)["']?/);
  if (m1) return m1[1];
  const m2 = cmd.match(/sessions_([A-Za-z0-9._-]+)\.json/);
  if (m2) return m2[1];
  const m3 = cmd.match(/\/runs\/([A-Za-z0-9._-]+)/);
  if (m3) return m3[1];
  return undefined;
}

export function classifyCommand(
  cmd: string,
  toolSummary?: string,
  cwd?: string,
  conversationId?: string,
): ParsedClassification {
  const lower = cmd.toLowerCase();
  const sessionName = extractColabSession(cmd);

  if (/\bcolab\b/i.test(cmd) && /\busage\b/i.test(cmd) && !/colab_exec_guarded/.test(cmd)) {
    return {
      source: 'colab',
      title: 'Colab 算力查询',
      isColabUsageOnly: true,
    };
  }

  if (/colab_exec_guarded\.py/i.test(cmd)) {
    return {
      source: 'colab',
      title: sessionName ? `Colab 实验 · ${sessionName}` : toolSummary || 'Colab 远端实验',
      colabStage: 'exec',
      sessionName,
    };
  }

  const isHelpCmd = /(?:^|\s)(?:--help|-h)(?:\s|$)/i.test(cmd);
  if (/\bcolab\b/i.test(cmd) && /\b(new|exec|run|upload|install|download|stop)\b/i.test(cmd) && !isHelpCmd) {
    let colabStage: ParsedClassification['colabStage'] = 'exec';
    if (/\bnew\b/i.test(cmd)) colabStage = 'provision';
    else if (/\bupload\b/i.test(cmd)) colabStage = 'upload_code';
    else if (/\binstall\b/i.test(cmd)) colabStage = 'install';
    else if (/\bdownload\b/i.test(cmd)) colabStage = 'upload_result';
    return {
      source: 'colab',
      title: sessionName ? `Colab 实验 · ${sessionName}` : toolSummary || 'Colab 任务',
      colabStage,
      sessionName,
    };
  }

  if (/\brclone\b/i.test(cmd)) {
    const isRunPull = /\/runs\/([A-Za-z0-9._-]+)/.test(cmd) && /\b(copy|sync)\b/i.test(cmd);
    if (isRunPull && sessionName) {
      return {
        source: 'colab',
        title: `Colab 实验 · ${sessionName}`,
        colabStage: 'upload_result',
        sessionName,
      };
    }
    const targetMatch = cmd.match(/\b(?:copy|copyto|sync|move)\s+(?:"[^"]+"|\S+)\s+(?:"([^"]+)"|(\S+))/i);
    const dest = targetMatch ? (targetMatch[1] || targetMatch[2] || '').split('/').slice(-2).join('/') : '';
    return {
      source: 'transfer',
      title: toolSummary || (dest ? `rclone 传输 · ${dest}` : 'rclone 文件传输'),
    };
  }

  if (/\b(ssh|scp|rsync)\b/i.test(lower) || /node-[a-z0-9-]+/i.test(lower)) {
    return {
      source: 'ssh',
      title: toolSummary || buildShortCmdTitle(cmd, 'SSH 远端任务'),
    };
  }

  if (
    /\b(cargo\s+build|pnpm\s+(?:build|install)|npm\s+run\s+build|vite\s+build|docker\s+build|cmake|make\b|tsc\b|msbuild)\b/i.test(
      lower,
    )
  ) {
    return {
      source: 'build',
      title: toolSummary || buildShortCmdTitle(cmd, '本地编译构建'),
    };
  }

  return {
    source: 'script',
    title: toolSummary || buildShortCmdTitle(cmd, cwd ? path.basename(cwd) : '后台脚本'),
  };
}

function buildShortCmdTitle(cmd: string, fallback: string): string {
  const clean = cmd.replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length > 48 ? `${clean.slice(0, 45)}…` : clean;
}

export function parseDeclaredStages(stagesCsv?: string, stagesJson?: string): TaskStage[] | null {
  if (stagesJson && stagesJson.trim()) {
    try {
      const arr = JSON.parse(stagesJson) as unknown;
      if (Array.isArray(arr) && arr.length) {
        const parsed: TaskStage[] = [];
        for (const item of arr) {
          if (typeof item === 'string' && item.trim()) {
            const name = item.trim();
            parsed.push({ name, short: name, status: 'pending' });
          } else if (item && typeof item === 'object') {
            const o = item as Record<string, unknown>;
            const name = String(o.name || o.short || '').trim();
            if (!name) continue;
            const st: TaskStage = {
              name,
              short: typeof o.short === 'string' ? o.short : name,
              status: 'pending',
              est: typeof o.est === 'number' ? o.est : undefined,
            };
            if (o.round && typeof o.round === 'object') {
              const r = o.round as Record<string, unknown>;
              st.round = {
                cur: Number(r.cur) || 0,
                total: Math.max(1, Number(r.total) || 1),
                unit: String(r.unit || 'Epoch'),
              };
            }
            parsed.push(st);
          }
        }
        if (parsed.length) return parsed;
      }
    } catch (err) {
      process.stderr.write(
        `[run-board] WARN: invalid --stages-json (${err instanceof Error ? err.message : String(err)}); ignoring.\n`,
      );
    }
  }

  if (stagesCsv && stagesCsv.trim()) {
    const names = stagesCsv
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length) {
      return names.map((name) => ({ name, short: name, status: 'pending' }));
    }
  }
  return null;
}

function parseWatchLogFlags(
  rawList: string[],
  defaultUnit?: string,
  defaultTarget?: string,
): LogWatchRule[] {
  const rules: LogWatchRule[] = [];
  const validTarget = (t?: string): LogWatchRule['target'] =>
    t === 'sub' || t === 'stage' || t === 'auto' ? t : undefined;

  for (const raw of rawList) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('{')) {
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        if (typeof obj.regex === 'string' && obj.regex.trim()) {
          new RegExp(obj.regex.trim(), 'i');
          rules.push({
            regex: obj.regex.trim(),
            unit: typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim() : defaultUnit,
            target: validTarget(typeof obj.target === 'string' ? obj.target : defaultTarget),
            mode:
              obj.mode === 'ratio' || obj.mode === 'pct' || obj.mode === 'auto'
                ? obj.mode
                : undefined,
          });
          continue;
        }
      } catch (err) {
        process.stderr.write(
          `[run-board] WARN: invalid --watch-log JSON/regex "${trimmed}" (${err instanceof Error ? err.message : String(err)}); ignoring.\n`,
        );
        continue;
      }
    }
    const parts = trimmed.split('::');
    const regex = parts[0].trim();
    if (!regex) continue;
    try {
      new RegExp(regex, 'i');
    } catch (err) {
      process.stderr.write(
        `[run-board] WARN: invalid --watch-log regex "${regex}" (${err instanceof Error ? err.message : String(err)}); ignoring.\n`,
      );
      continue;
    }
    const unit = (parts[1] && parts[1].trim()) || defaultUnit;
    const target = validTarget((parts[2] && parts[2].trim()) || defaultTarget);
    rules.push({ regex, unit, target });
  }
  return rules;
}

function parseArgs(argv: string[]): {
  subcmd: string;
  flags: Record<string, string>;
  multiFlags: Record<string, string[]>;
  rest: string[];
} {
  const subcmd = argv[0] || '';
  const flags: Record<string, string> = {};
  const multiFlags: Record<string, string[]> = {};
  const rest: string[] = [];
  const pushFlag = (k: string, v: string) => {
    flags[k] = v;
    if (!multiFlags[k]) multiFlags[k] = [];
    multiFlags[k].push(v);
  };
  for (let i = 1; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--') {
      rest.push(...argv.slice(i + 1));
      break;
    }
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      if (eq >= 0) {
        pushFlag(tok.slice(2, eq), tok.slice(eq + 1));
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          pushFlag(tok.slice(2), next);
          i++;
        } else {
          pushFlag(tok.slice(2), 'true');
        }
      }
    } else {
      rest.push(tok);
    }
  }
  return { subcmd, flags, multiFlags, rest };
}

function quoteShellArg(arg: string): string {
  if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function buildChildEnv(task: TaskRecord): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONUNBUFFERED: '1',
    RUN_BOARD: '1',
    RB_PROGRESS: '1',
    RUN_BOARD_TASK_ID: task.id,
    RB_STAGE_PLAN: task.stagePlan === 'declared' ? 'declared' : 'observed',
    RCLONE_STATS_LOG_LEVEL: process.env.RCLONE_STATS_LOG_LEVEL || 'NOTICE',
    RCLONE_STATS: process.env.RCLONE_STATS || '2s',
    RCLONE_STATS_ONE_LINE: process.env.RCLONE_STATS_ONE_LINE || 'true',
  };
}

function spawnNativeShell(commandLine: string, cwd?: string, env?: NodeJS.ProcessEnv) {
  const validCwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
  const childEnv = env || process.env;
  if (process.platform === 'win32') {
    const psScript = [
      "$ErrorActionPreference = 'Continue'",
      commandLine,
      'if (-not $?) { if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE } else { exit 1 } }',
      'if ($LASTEXITCODE -ne $null -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
    ].join('\n');
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    return spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { cwd: validCwd, env: childEnv, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true },
    );
  }
  const shellBin = fs.existsSync('/bin/bash') ? '/bin/bash' : 'sh';
  const shellArg = shellBin.endsWith('bash') ? '-lc' : '-c';
  return spawn(shellBin, [shellArg, commandLine], {
    cwd: validCwd,
    env: childEnv,
    stdio: ['inherit', 'pipe', 'pipe'],
  });
}

function extractCudaVisibleDevices(cmd: string): string | null {
  const m = cmd.match(/\bCUDA_VISIBLE_DEVICES\s*=\s*["']?([0-9a-zA-Z,._-]+)["']?/i);
  if (!m) return null;
  const val = m[1].trim();
  if (!val || val === '-1' || val.toLowerCase() === 'none') return null;
  return val;
}

function shortenGpuName(model: string, vramTotal: number, gpuCount: number): string {
  const m = model.match(/\b(A100|A800|H100|H200|B200|V100|L40S?|L4|T4|P100|RTX\s*\d{4}(?:\s*Ti)?)\b/i);
  const chip = m ? m[1].replace(/\s+/g, '').toUpperCase() : model.slice(0, 12);
  const vramTag = vramTotal > 0 ? ` ${Math.round(vramTotal)}G` : '';
  return gpuCount > 1 ? `${gpuCount}× ${chip}${vramTag}` : `${chip}${vramTag}`;
}

function probeLocalGpuSpec(gpuIds: string, task: TaskRecord, onUpdate: () => void): void {
  execFile(
    'nvidia-smi',
    ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits', '-i', gpuIds],
    { timeout: 2500, windowsHide: true },
    (err, stdout) => {
      if (err || !stdout || task.resources) return;
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (!lines.length) return;
      const [rawModel, rawMem] = lines[0].split(',').map((s) => s.trim());
      if (!rawModel) return;
      const memMiB = parseFloat(rawMem || '0');
      const vramTotal = Number.isFinite(memMiB) && memMiB > 0 ? Math.round((memMiB / 1024) * 10) / 10 : 0;
      const gpuCount = lines.length;
      task.resources = {
        kind: 'gpu',
        model: rawModel,
        short: shortenGpuName(rawModel, vramTotal, gpuCount),
        gpuCount,
        vramTotal,
        channel: 'local',
      };
      onUpdate();
    },
  );
}

async function runTrackedCommand(
  store: RunBoardStore,
  opts: {
    commandLine: string;
    cwd?: string;
    conversationId?: string;
    toolSummary?: string;
    taskId?: string;
    groupKey?: string;
    source?: TaskSource;
    title?: string;
    stageHint?: string;
    declaredStages?: TaskStage[] | null;
    watchRules?: LogWatchRule[];
    directCmd?: string[];
    announceTaskId?: boolean;
    deferMs?: number;
  },
): Promise<number> {
  const now = Date.now();
  const cls = classifyCommand(opts.commandLine, opts.toolSummary, opts.cwd, opts.conversationId);

  // Silent CU balance probe
  if (cls.isColabUsageOnly) {
    return await runColabUsageProbe(store, opts.commandLine, opts.cwd);
  }

  const normSrc = normalizeSource(opts.source);
  if (normSrc.warning) {
    process.stderr.write(`${normSrc.warning}\n`);
  }
  const effectiveSource = normSrc.source || cls.source;
  const effectiveGroup = opts.groupKey || cls.groupKey;

  let task: TaskRecord | null = null;
  let forkedDueToCollision = false;
  if (opts.taskId) {
    const existing = store.getTask(opts.taskId);
    if (existing && isTaskActivelyOwnedByOther(existing)) {
      forkedDueToCollision = true;
      const newId = makeTaskId(effectiveSource);
      const ownerPid = existing.ownerPid || existing.pid;
      process.stderr.write(
        `[run-board] WARN: --id "${opts.taskId}" is actively held by running task ${existing.id} (pid ${ownerPid}); creating independent card ${newId} to prevent parallel overwrite.\n`,
      );
      opts.taskId = newId;
    } else if (
      existing &&
      (existing.status === 'done' || existing.status === 'failed') &&
      opts.declaredStages?.length &&
      !opts.stageHint
    ) {
      task = null;
    } else {
      task = existing;
    }
  } else if (effectiveGroup) {
    const existing = store.resolveGroupTask(effectiveGroup);
    if (existing && isTaskActivelyOwnedByOther(existing)) {
      forkedDueToCollision = true;
      const newId = makeTaskId(effectiveSource);
      const ownerPid = existing.ownerPid || existing.pid;
      process.stderr.write(
        `[run-board] WARN: merge key "${effectiveGroup}" is actively held by running task ${existing.id} (pid ${ownerPid}); creating independent card ${newId} to prevent parallel overwrite.\n`,
      );
    } else if (
      existing &&
      (existing.status === 'done' || existing.status === 'failed') &&
      opts.declaredStages?.length &&
      !opts.stageHint
    ) {
      task = null;
    } else {
      task = existing;
    }
  }

  const isGroupedResume = Boolean(task);
  if (!task) {
    const id = opts.taskId ? sanitizeTaskId(opts.taskId) : makeTaskId(effectiveSource);
    const hasDeclared = Boolean(opts.declaredStages && opts.declaredStages.length);
    let stages: TaskStage[] = [];
    if (hasDeclared) {
      stages = opts.declaredStages!.map((s) => ({ ...s }));
      const target =
        (opts.stageHint && stages.find((s) => s.name === opts.stageHint || s.short === opts.stageHint)) ||
        stages[0];
      target.status = 'running';
      target.startedAt = now;
      target.progress = target.progress ?? 0;
    } else if (opts.stageHint) {
      stages = [
        {
          name: opts.stageHint,
          short: opts.stageHint,
          status: 'running',
          progress: null,
          startedAt: now,
        },
      ];
    }
    task = {
      id,
      title: opts.title || cls.title,
      source: effectiveSource,
      status: 'running',
      pinned: false,
      createdAt: now,
      startedAt: now,
      updatedAt: now,
      elapsed: 0,
      eta: 0,
      progress: hasDeclared ? 0 : null,
      session: cls.sessionName
        ? `session: ${cls.sessionName}${opts.cwd ? ` · ${opts.cwd}` : ''}`
        : `${opts.cwd || process.cwd()}`,
      command: opts.commandLine,
      ownerPid: process.pid,
      groupKey: forkedDueToCollision ? undefined : effectiveGroup,
      stagePlan: hasDeclared ? 'declared' : 'observed',
      watchRules: opts.watchRules?.length ? [...opts.watchRules] : undefined,
      resources: null,
      stages,
      kpis: [],
      highlights: [],
      logs: [],
    };
    if (hasDeclared) recalcTaskProgress(task);
  } else {
    task.status = 'running';
    task.startedAt = task.startedAt ?? now;
    task.updatedAt = now;
    task.ownerPid = process.pid;
    task.error = null;
    task.eta = 0;
    if (opts.title) task.title = opts.title;
    task.command = opts.commandLine;
    if (opts.declaredStages?.length && task.stagePlan !== 'declared') {
      task.stagePlan = 'declared';
      task.stages = opts.declaredStages.map((s) => ({ ...s }));
    }
    if (opts.watchRules?.length) {
      registerWatchRules(task, opts.watchRules);
    }
  }

  if (effectiveSource === 'colab') {
    const colabMeta = store.getColabMeta();
    if (colabMeta?.cu != null) {
      if (!task.resources || task.resources.kind !== 'gpu') {
        task.resources = {
          kind: 'gpu',
          model: 'Colab Runtime',
          short: 'Colab',
          util: 0,
          vramUsed: 0,
          vramTotal: 16,
          cu: colabMeta.cu,
          cuRate: colabMeta.cuRate,
          channel: 'stream',
        };
      } else {
        task.resources.cu = colabMeta.cu;
      }
    }
  }

  if (opts.stageHint && isGroupedResume) {
    task.stages.forEach((s) => {
      if (s.status === 'running') {
        s.status = 'done';
        s.progress = 1;
        s.eta = 0;
        if (s.startedAt && s.dur == null) {
          s.dur = Math.max(1, Math.round((now - s.startedAt) / 1000));
        }
      }
    });
    const existingMatch = task.stages.find(
      (s) => s.name === opts.stageHint || s.short === opts.stageHint,
    );
    if (existingMatch) {
      existingMatch.status = 'running';
      existingMatch.progress = existingMatch.progress ?? (task.stagePlan === 'declared' ? 0 : null);
      existingMatch.startedAt = existingMatch.startedAt ?? now;
    } else {
      task.stages.push({
        name: opts.stageHint,
        short: opts.stageHint,
        status: 'running',
        progress: task.stagePlan === 'declared' ? 0 : null,
        startedAt: now,
      });
    }
    recalcTaskProgress(task);
  }

  pushLogLine(task, 'dim', `$ ${opts.commandLine}`, now);
  if (!isGroupedResume) {
    pushLogLine(task, 'info', `[run-board] 已接入监控 · id=${task.id}`, now);
  }
  if (opts.announceTaskId) {
    process.stderr.write(`[run-board] task_id=${task.id}\n`);
  }
  const deferMs = !isGroupedResume && opts.deferMs && opts.deferMs > 0 ? opts.deferMs : 0;
  let materialized = deferMs === 0;

  if (materialized) {
    // Persist ownership immediately before spawning so near-simultaneous runs see the live owner
    store.saveTask(task);
  }

  const childEnv = buildChildEnv(task);
  let sawProgressEvent = task.stagePlan === 'declared' || task.stages.length > 0;

  const child = opts.directCmd?.length
    ? spawn(opts.directCmd[0], opts.directCmd.slice(1), {
        cwd: opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : process.cwd(),
        env: childEnv,
        stdio: ['inherit', 'pipe', 'pipe'],
      })
    : spawnNativeShell(opts.commandLine, opts.cwd, childEnv);

  task.pid = child.pid;
  task.ownerPid = process.pid;

  const parser = new LineTelemetryParser();
  const startMono = Date.now();
  const baseElapsed = isGroupedResume ? task.elapsed : 0;
  let dirty = false;
  let lastFlush = Date.now();
  let deletedExternally = false;
  let lastCuSyncAt = 0;
  let gpuProbeStarted = false;

  const progressSnapshot = (t: TaskRecord): string => {
    const idx = t.stages.findIndex((s) => s.status === 'running');
    const st = idx >= 0 ? t.stages[idx] : t.stages[t.stages.length - 1];
    const subProg = st?.sub?.progress ?? '';
    return `${idx}:${st?.status ?? ''}:${st?.progress ?? ''}:${subProg}:${t.progress ?? ''}`;
  };
  let lastProgressKey = progressSnapshot(task);
  let lastProgressAt = startMono;
  let maxSilentGapSec = 0;
  let maxSilentStageName = '';
  const noteProgressChange = (ts: number) => {
    const key = progressSnapshot(task!);
    if (key !== lastProgressKey) {
      const gapSec = (ts - lastProgressAt) / 1000;
      if (gapSec > maxSilentGapSec) {
        maxSilentGapSec = gapSec;
        const st = task!.stages.find((s) => s.status === 'running') || task!.stages[task!.stages.length - 1];
        maxSilentStageName = st?.name || '';
      }
      lastProgressKey = key;
      lastProgressAt = ts;
    }
  };

  const persistTaskSafe = () => {
    if (!materialized || deletedExternally) return;
    if (!fs.existsSync(store.taskPath(task!.id))) {
      deletedExternally = true;
      return;
    }
    const disk = store.getTask(task!.id);
    if (disk) {
      task!.pinned = disk.pinned;
    }
    if (task!.source === 'colab' && task!.resources?.kind === 'gpu') {
      const meta = store.getColabMeta();
      if (meta?.cu != null && meta.updatedAt > lastCuSyncAt) {
        task!.resources.cu = meta.cu;
        lastCuSyncAt = meta.updatedAt;
      }
    }
    store.saveTask(task!);
  };

  const flushIfNeeded = (force = false) => {
    if (!materialized) return;
    const t = Date.now();
    if (!force && (!dirty || t - lastFlush < 400)) return;
    task!.elapsed = baseElapsed + Math.round((t - startMono) / 1000);
    task!.updatedAt = t;
    persistTaskSafe();
    dirty = false;
    lastFlush = t;
  };

  const maybeProbeLocalGpu = () => {
    if (gpuProbeStarted || effectiveSource === 'colab' || effectiveSource === 'ssh' || task!.resources) return;
    const cudaIds = extractCudaVisibleDevices(opts.commandLine);
    if (!cudaIds) return;
    gpuProbeStarted = true;
    probeLocalGpuSpec(cudaIds, task!, () => {
      dirty = true;
      flushIfNeeded(true);
    });
  };

  const materialize = () => {
    if (materialized) return;
    materialized = true;
    store.saveTask(task!);
    lastFlush = Date.now();
    maybeProbeLocalGpu();
  };

  if (materialized) {
    store.saveTask(task);
    maybeProbeLocalGpu();
  }

  const deferTimer =
    deferMs > 0
      ? setTimeout(() => {
          materialize();
        }, deferMs)
      : null;
  deferTimer?.unref?.();

  const ticker = setInterval(() => {
    dirty = true;
    flushIfNeeded(false);
  }, 1500);
  ticker.unref?.();

  let bufOut = '';
  let bufErr = '';

  const handleChunk = (chunk: Buffer, isErr: boolean) => {
    if (isErr) process.stderr.write(chunk);
    else process.stdout.write(chunk);

    const text = chunk.toString('utf8');
    let buf = (isErr ? bufErr : bufOut) + text;
    const parts = buf.split(/\r\n|\n|\r/);
    const remainder = parts.pop() || '';
    if (isErr) bufErr = remainder;
    else bufOut = remainder;

    const lineTs = Date.now();
    let urgentFlush = false;
    for (const line of parts) {
      if (!line.trim()) continue;
      const hadResources = Boolean(task!.resources);
      const res = parser.parseLine(task!, line, lineTs);
      noteProgressChange(lineTs);
      if (res.cuUpdate) {
        store.saveColabMeta({ cu: res.cuUpdate.cu, updatedAt: lineTs, raw: res.cuUpdate.raw });
      }
      if (!hadResources && task!.resources != null) {
        urgentFlush = true;
      }
      if (!materialized && (res.suppressedLog || task!.resources != null || task!.stages.length > 0)) {
        materialize();
      }
      if (
        res.suppressedLog ||
        task!.stages.length > 0 ||
        (task!.progress != null && task!.progress > 0) ||
        task!.kpis.length > 0
      ) {
        sawProgressEvent = true;
      }
      if (res.changed) dirty = true;
    }
    flushIfNeeded(urgentFlush);
  };

  child.stdout?.on('data', (d: Buffer) => handleChunk(d, false));
  child.stderr?.on('data', (d: Buffer) => handleChunk(d, true));

  const forwardSignal = (sig: NodeJS.Signals) => {
    try {
      child.kill(sig);
    } catch {
      // ignore
    }
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  const exitCode: number = await new Promise((resolve) => {
    child.on('error', (err) => {
      process.stderr.write(`${err.message}\n`);
      parser.parseLine(task!, `ERROR: ${err.message}`, Date.now());
      dirty = true;
      resolve(1);
    });
    child.on('close', (code) => {
      resolve(code ?? 1);
    });
  });

  if (deferTimer) clearTimeout(deferTimer);
  clearInterval(ticker);

  // Flush trailing buffers
  const endTs = Date.now();
  for (const tail of [bufOut, bufErr]) {
    if (tail.trim()) {
      const res = parser.parseLine(task, tail, endTs);
      noteProgressChange(endTs);
      if (!materialized && (res.suppressedLog || task.resources != null || task.stages.length > 0)) {
        materialize();
      }
      if (
        res.suppressedLog ||
        task.stages.length > 0 ||
        (task.progress != null && task.progress > 0) ||
        task.kpis.length > 0
      ) {
        sawProgressEvent = true;
      }
    }
  }

  task.elapsed = baseElapsed + Math.round((endTs - startMono) / 1000);
  task.updatedAt = endTs;
  task.eta = 0;

  if (!materialized) {
    if (exitCode === 0 || task.elapsed < 2) {
      return exitCode;
    }
    materialize();
  }

  if (exitCode === 0) {
    const hasRemainingPending =
      Boolean(opts.stageHint) &&
      task.stagePlan === 'declared' &&
      task.stages.some((s) => s.status === 'pending');
    if (hasRemainingPending) {
      for (const s of task.stages) {
        if (s.status === 'running') {
          s.status = 'done';
          s.progress = 1;
          s.eta = 0;
          if (s.startedAt && s.dur == null) {
            s.dur = Math.max(1, Math.round((endTs - s.startedAt) / 1000));
          }
          if (s.round) s.round.cur = s.round.total;
          if (s.children) s.children.forEach((c) => (c.status = 'done'));
        }
      }
      task.status = 'queued';
      recalcTaskProgress(task);
      pushLogLine(task, 'ok', `[run-board] ✓ 阶段「${opts.stageHint}」完成，等待后续阶段`, endTs);
    } else {
      task.status = 'done';
      task.progress = 1;
      for (const s of task.stages) {
        if (s.status === 'running' || s.status === 'pending') {
          s.status = 'done';
          s.progress = 1;
          s.eta = 0;
          if (s.startedAt && s.dur == null) {
            s.dur = Math.max(1, Math.round((endTs - s.startedAt) / 1000));
          }
          if (s.round) s.round.cur = s.round.total;
          if (s.children) s.children.forEach((c) => (c.status = 'done'));
        }
      }
      if (task.resources && task.resources.kind === 'transfer') {
        task.resources.speed = 0;
        if (task.resources.total > 0) task.resources.done = task.resources.total;
      }
      pushHighlight(task, 'DONE', `任务完成 · 用时 ${task.elapsed}s`, endTs);
      pushLogLine(task, 'ok', `[run-board] ✓ completed in ${task.elapsed}s`, endTs);
    }
  } else {
    task.status = 'failed';
    const failIdx = task.stages.findIndex((s) => s.status === 'running');
    const targetIdx = failIdx >= 0 ? failIdx : Math.max(0, task.stages.length - 1);
    if (task.stages[targetIdx]) {
      task.stages[targetIdx].status = 'failed';
      if (task.stages[targetIdx].startedAt && task.stages[targetIdx].dur == null) {
        task.stages[targetIdx].dur = Math.max(1, Math.round((endTs - task.stages[targetIdx].startedAt!) / 1000));
      }
    }
    for (let i = targetIdx + 1; i < task.stages.length; i++) {
      if (task.stages[i].status === 'pending') task.stages[i].status = 'skipped';
    }
    if (!task.error) {
      const tailLines = task.logs.slice(-6).map((l) => l.text);
      task.error = {
        code: exitCode,
        stageIdx: targetIdx,
        short: `进程异常退出 (exit ${exitCode})`,
        trace: tailLines.length ? tailLines : [`Command exited with code ${exitCode}`],
        hot: tailLines.length ? [tailLines.length - 1] : [0],
      };
    } else {
      task.error.code = exitCode;
      task.error.stageIdx = targetIdx;
    }
    pushHighlight(task, 'ERROR', `任务失败 · exit ${exitCode}`, endTs);
    pushLogLine(task, 'error', `[run-board] ✗ exited with code ${exitCode}`, endTs);
  }

  const tailGapSec = (endTs - lastProgressAt) / 1000;
  if (tailGapSec > maxSilentGapSec) {
    maxSilentGapSec = tailGapSec;
    const st = task.stages.find((s) => s.status === 'running') || task.stages[task.stages.length - 1];
    maxSilentStageName = st?.name || '';
  }

  task.ownerPid = undefined;
  task.pid = undefined;
  persistTaskSafe();
  store.pruneTasks(undefined, endTs);
  const hintMinSecRaw = Number(process.env.RUN_BOARD_HINT_SEC ?? 30);
  const hintMinSec = Number.isFinite(hintMinSecRaw) && hintMinSecRaw >= 0 ? hintMinSecRaw : 30;
  const silentGapMinSecRaw = Number(process.env.RUN_BOARD_SILENT_GAP_SEC ?? 120);
  const silentGapMinSec =
    Number.isFinite(silentGapMinSecRaw) && silentGapMinSecRaw >= 0 ? silentGapMinSecRaw : 120;
  if (task.stagePlan !== 'declared' && !sawProgressEvent && task.elapsed >= hintMinSec) {
    process.stderr.write(
      `[run-board] Hint: ran ${task.elapsed}s in observed mode with 0 progress events; prefer \`rb.cjs run --title "..." --stages "S1,S2,..." -- <cmd>\` or print \`@@RB stage 1/N Name 50%\` for live progress.\n`,
    );
  } else if (maxSilentGapSec >= silentGapMinSec && task.stages.length > 0) {
    process.stderr.write(
      `[run-board] Hint: stage "${maxSilentStageName || 'active'}" had a ${Math.round(maxSilentGapSec)}s silent gap; emit a lightweight log per epoch/step and register --watch-log "<regex>" for live progress & ETA.\n`,
    );
  }
  return exitCode;
}

async function runColabUsageProbe(
  store: RunBoardStore,
  commandLine: string,
  cwd?: string,
): Promise<number> {
  const child = spawnNativeShell(commandLine, cwd);
  let output = '';
  child.stdout?.on('data', (d: Buffer) => {
    process.stdout.write(d);
    output += d.toString('utf8');
  });
  child.stderr?.on('data', (d: Buffer) => {
    process.stderr.write(d);
    output += d.toString('utf8');
  });
  const code: number = await new Promise((resolve) => {
    child.on('error', () => resolve(1));
    child.on('close', (c) => resolve(c ?? 1));
  });
  const m = output.match(/(?:compute\s*units?(?:\s*balance)?|balance|余额)\s*[:=]\s*(\d+(?:\.\d+)?)/i);
  if (m) {
    const cu = parseFloat(m[1]);
    if (Number.isFinite(cu)) {
      const now = Date.now();
      store.saveColabMeta({ cu, updatedAt: now, raw: m[0] });
      for (const t of store.listTasks()) {
        if (t.source === 'colab' && (t.status === 'running' || t.status === 'reconnecting') && t.resources?.kind === 'gpu') {
          t.resources.cu = cu;
          t.updatedAt = now;
          store.saveTask(t);
        }
      }
    }
  }
  return code;
}

async function main(): Promise<number> {
  const { subcmd, flags, multiFlags, rest } = parseArgs(process.argv.slice(2));
  const pluginRoot = resolvePluginRoot(__dirname);
  const dataDir = resolveDataDir(flags['data-dir'], pluginRoot);
  const store = new RunBoardStore(dataDir);
  const watchRules = parseWatchLogFlags(
    multiFlags['watch-log'] || [],
    flags['watch-unit'],
    flags['watch-target'],
  );

  if (subcmd === 'exec') {
    const specPath = flags.spec;
    if (!specPath || !fs.existsSync(specPath)) {
      process.stderr.write('[run-board] missing --spec file\n');
      return 1;
    }
    let spec: ExecSpec;
    try {
      spec = JSON.parse(fs.readFileSync(specPath, 'utf8')) as ExecSpec;
    } finally {
      try {
        fs.unlinkSync(specPath);
      } catch {
        // ignore
      }
    }
    return await runTrackedCommand(store, {
      commandLine: spec.commandLine,
      cwd: spec.cwd,
      conversationId: spec.conversationId,
      toolSummary: spec.toolSummary,
      source: spec.source,
      title: spec.title,
      groupKey: spec.groupKey,
      stageHint: spec.stageHint,
      deferMs: spec.deferMs,
    });
  }

  if (subcmd === 'init') {
    const norm = normalizeSource(flags.source);
    if (norm.warning) process.stderr.write(`${norm.warning}\n`);
    const source: TaskSource = norm.source || 'script';
    const id = makeTaskId(source);
    const now = Date.now();
    const declaredStages = parseDeclaredStages(flags.stages, flags['stages-json']);
    const stages: TaskStage[] = declaredStages
      ? declaredStages
      : flags.stage
        ? [{ name: flags.stage, short: flags.stage, status: 'pending' }]
        : [];
    const task: TaskRecord = {
      id,
      title: flags.title || id,
      source,
      status: 'queued',
      pinned: false,
      createdAt: now,
      startedAt: now,
      updatedAt: now,
      elapsed: 0,
      eta: 0,
      progress: declaredStages ? 0 : null,
      session: flags.session || process.cwd(),
      command: '',
      stagePlan: declaredStages ? 'declared' : 'observed',
      watchRules: watchRules.length ? watchRules : undefined,
      stages,
      kpis: [],
      highlights: [],
      logs: [],
    };
    store.saveTask(task);
    process.stdout.write(`${id}\n`);
    return 0;
  }

  if (subcmd === 'run') {
    if (!rest.length) {
      process.stderr.write(
        'Usage: rb.cjs run [--id id] [--title title] [--source colab|transfer|ssh|build|script] [--stages "s1,s2"] [--stage name] -- <cmd...>\n',
      );
      return 1;
    }
    const commandLine = rest.map(quoteShellArg).join(' ');
    const declaredStages = parseDeclaredStages(flags.stages, flags['stages-json']);
    return await runTrackedCommand(store, {
      commandLine,
      directCmd: rest,
      cwd: flags.cwd || process.cwd(),
      taskId: flags.id,
      groupKey: flags['merge-key'] || flags.group,
      source: flags.source as TaskSource | undefined,
      title: flags.title,
      stageHint: flags.stage,
      declaredStages,
      watchRules: watchRules.length ? watchRules : undefined,
      announceTaskId: !flags.id,
    });
  }

  if (subcmd === 'emit') {
    const id = flags.id ? sanitizeTaskId(flags.id) : makeTaskId('script');
    const rawJson = flags.json || fs.readFileSync(0, 'utf8');
    const payload = JSON.parse(rawJson) as Record<string, unknown>;
    const norm = normalizeSource(typeof payload.source === 'string' ? payload.source : undefined);
    if (norm.warning) process.stderr.write(`${norm.warning}\n`);
    const now = Date.now();
    const task: TaskRecord = store.getTask(id) || {
      id,
      title: String(payload.title || id),
      source: norm.source || 'script',
      status: 'running',
      pinned: false,
      createdAt: now,
      startedAt: now,
      updatedAt: now,
      elapsed: 0,
      eta: 0,
      progress: 0,
      session: String(payload.session || process.cwd()),
      command: String(payload.command || ''),
      stages: [],
      kpis: [],
      highlights: [],
      logs: [],
    };
    if (norm.source) payload.source = norm.source;
    else delete payload.source;
    applyRbPayload(task, payload, now);
    store.saveTask(task);
    process.stdout.write(`${task.id}\n`);
    return 0;
  }

  process.stderr.write(`Unknown subcommand: ${subcmd}\n`);
  return 1;
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`[run-board] fatal: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}
