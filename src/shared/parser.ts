import {
  GpuResources,
  HIGHLIGHTS_CAP,
  HISTORY_CAP,
  HighlightTag,
  LOG_CAP,
  LOG_MAX_BYTES,
  LogLevel,
  LogWatchRule,
  MetaSeg,
  ProgressRateState,
  StageChild,
  StageRound,
  StageStatus,
  StageSubProgress,
  TaskHighlight,
  TaskKpi,
  TaskRecord,
  TaskSource,
  TaskStage,
  TaskStatus,
  Tone,
  TransferResources,
} from './types.js';

export interface ParseResult {
  changed: boolean;
  cuUpdate?: { cu: number; cuRate?: number; raw: string };
  suppressedLog?: boolean;
}

const VALID_TAGS = new Set<HighlightTag>(['BEST', 'DONE', 'EVAL', 'INFO', 'WARN', 'ERROR']);
const VALID_SOURCES = new Set<TaskSource>(['colab', 'transfer', 'ssh', 'build', 'script']);
const VALID_STATUSES = new Set<TaskStatus>(['running', 'reconnecting', 'done', 'failed', 'queued']);
const VALID_STAGE_STATUSES = new Set<StageStatus>(['done', 'running', 'pending', 'failed', 'skipped']);

const ANSI_CSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const ANSI_OSC_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

export function stripAnsi(s: string): string {
  return s.includes('\x1b') ? s.replace(ANSI_OSC_RE, '').replace(ANSI_CSI_RE, '') : s;
}

export function pushLogLine(task: TaskRecord, level: LogLevel, text: string, ts = Date.now()): void {
  const clean = stripAnsi(text).replace(/\r$/, '');
  if (!clean && task.logs.length > 0 && task.logs[task.logs.length - 1].text === '') return;
  const nextSeq = (task.logSeq ?? task.logs.length) + 1;
  task.logSeq = nextSeq;
  task.logs.push({ seq: nextSeq, ts, level, text: clean });
  if (task.logs.length > LOG_CAP) {
    task.logs.splice(0, task.logs.length - LOG_CAP);
  }
}

export function pushHighlight(
  task: TaskRecord,
  tag: HighlightTag,
  text: string,
  ts = Date.now(),
): void {
  const top = task.highlights[0];
  if (top && top.tag === tag && top.text === text && Math.abs(ts - top.ts) < 2000) {
    return;
  }
  task.highlights.unshift({ ts, tag, text });
  if (task.highlights.length > HIGHLIGHTS_CAP) {
    task.highlights.length = HIGHLIGHTS_CAP;
  }
}

export function upsertKpi(task: TaskRecord, kpi: TaskKpi): void {
  const idx = task.kpis.findIndex((k) => k.key === kpi.key);
  if (idx >= 0) {
    task.kpis[idx] = { ...task.kpis[idx], ...kpi };
  } else {
    task.kpis.push(kpi);
  }
}

export function normalizeProgress(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const norm = n > 1 ? n / 100 : n;
  return Math.min(1, Math.max(0, norm));
}

const BENIGN_KV_RE =
  /(?:^|[\s,{(\[])["']?(?:errors?|error_msg|error_message|err|exceptions?|failed|failures?|fatal|warnings?|warns?|retries?|retry)["']?\s*[:=]\s*(?:(?:null|none|false|0(?:\.0+)?|""|''|\[\]|\{\})(?=$|[,;}\])]|\s+(?=$|[,;}\])]|["']?[a-z_][a-z0-9_]*["']?\s*[:=])))/gi;
const BENIGN_COUNT_ZERO_RE =
  /\b(?:0|no|zero)\s+(?:errors?|failures?|failed|exceptions?|fatals?|warnings?|retries)\b|(?:^|[\s,{(\[#])(?:errors?|failures?|failed|fail|warnings?|retries)\s*(?:[:=]\s*0|\s+0)(?=$|[,;}\])]|\s+(?=$|[,;}\])]|["']?(?:errors?|warnings?|failures?|failed|retries?|passed|ok|success)\b))/gi;
const BENIGN_METRIC_RE =
  /\b(?:test|train|training|val|validation|eval|evaluation|mean|squared|absolute|relative|standard|std|l1|l2|rms|rmse|mae|mse|prediction|classification|top\d?|generalization|approx(?:imation)?|reconstruction)(?:(?:_|-)+|\s+)errors?(?=\s*[:=]\s*[+-]?\d+(?:\.\d+)?%?(?=$|[,;)\]}]|(?:\s+(?=$|[,;)\]}]|[a-z_][a-z0-9_]*\s*[:=]))))|\berror[_\s-]+(?:rate|bar|bars|bound|metric|margin|norm)\b/gi;
const STATUS_KV_ANY_RE =
  /(?:^|[\s,{(\[])["']?status["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[A-Za-z0-9_.-]+)(?=$|[\s,}\])])/gi;
const NONZERO_EXIT_RE =
  /(?:^|[\s,{(\[])["']?(?:return_code|returncode|exit_code|exitcode)["']?\s*[:=]\s*-?[1-9]\d*(?=$|[\s,}\])])|(?:^|[\s,{(\[])["']?status["']?\s*[:=]\s*(?:"(?:failed|error|crashed|aborted)"|'(?:failed|error|crashed|aborted)'|(?:failed|error|crashed|aborted)(?=$|[\s,}\])]))/i;
const OK_STATUS_KV_RE =
  /(?:^|[\s,{(\[])["']?status["']?\s*[:=]\s*(?:"(?:success|ok|passed|completed)"|'(?:success|ok|passed|completed)'|(?:success|ok|passed|completed)(?=$|[\s,}\])]))/i;

export function inferLogLevel(line: string): LogLevel {
  const sanitized = line
    .replace(BENIGN_KV_RE, ' ')
    .replace(BENIGN_COUNT_ZERO_RE, ' ')
    .replace(BENIGN_METRIC_RE, ' ')
    .replace(STATUS_KV_ANY_RE, ' ');
  const lower = sanitized.toLowerCase();
  if (
    NONZERO_EXIT_RE.test(line) ||
    /\b(error|exception|traceback|fatal|failed|critical)\b/.test(lower) ||
    /\[error\]|\[critical\]|keyerror:|valueerror:|runtimeerror:|cuda error|out of memory/i.test(sanitized)
  ) {
    return 'error';
  }
  if (/\b(warn|warning|retry|reconnecting)\b/.test(lower) || /\[warn\]|\[recovery\]/i.test(sanitized)) {
    return 'warn';
  }
  if (
    /^\s*(✓|✔)|\[ok\]|succeeded|completed|new best|uploaded|verified|passed/i.test(sanitized) ||
    OK_STATUS_KV_RE.test(line)
  ) {
    return 'ok';
  }
  if (line.startsWith('$ ') || line.startsWith('> ')) {
    return 'dim';
  }
  return 'info';
}

export function parseSizeToGB(numStr: string, unitStr: string): number {
  const v = parseFloat(numStr.replace(/,/g, ''));
  if (!Number.isFinite(v)) return 0;
  const u = unitStr.toLowerCase();
  if (u.startsWith('t')) return v * 1024;
  if (u.startsWith('g')) return v;
  if (u.startsWith('m')) return v / 1024;
  if (u.startsWith('k')) return v / (1024 * 1024);
  return v / (1024 * 1024 * 1024);
}

export function parseSpeedToMBs(numStr: string, unitStr: string): number {
  const v = parseFloat(numStr);
  if (!Number.isFinite(v)) return 0;
  const u = unitStr.toLowerCase();
  if (!u || u.startsWith('b')) return v / (1024 * 1024);
  if (u.startsWith('t')) return v * 1024 * 1024;
  if (u.startsWith('g')) return v * 1024;
  if (u.startsWith('k')) return v / 1024;
  return v;
}

export function parseEtaToSec(raw: string): number {
  const s = raw.trim().toLowerCase();
  if (!s || s === '-' || s === '0s') return 0;
  let total = 0;
  const h = s.match(/(\d+(?:\.\d+)?)\s*h/);
  const m = s.match(/(\d+(?:\.\d+)?)\s*m/);
  const sec = s.match(/(\d+(?:\.\d+)?)\s*s/);
  if (h) total += parseFloat(h[1]) * 3600;
  if (m) total += parseFloat(m[1]) * 60;
  if (sec) total += parseFloat(sec[1]);
  if (!h && !m && !sec) {
    const colon = s.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
    if (colon) {
      if (colon[3] !== undefined) {
        return Number(colon[1]) * 3600 + Number(colon[2]) * 60 + Number(colon[3]);
      }
      return Number(colon[1]) * 60 + Number(colon[2]);
    }
  }
  return Math.round(total);
}

export function buildRoundChildren(stage: TaskStage): void {
  if (!stage.round || stage.round.total <= 0) return;
  const total = Math.min(stage.round.total, 100);
  const cur = Math.min(total, Math.max(0, stage.round.cur));
  const unit = stage.round.unit || 'Step';
  if (!Array.isArray(stage.children) || stage.children.length !== total) {
    const existingMeta = new Map<number, string>();
    (stage.children || []).forEach((c, idx) => {
      if (c.meta) existingMeta.set(idx, c.meta);
    });
    stage.children = [];
    for (let i = 1; i <= total; i++) {
      stage.children.push({
        label: `${unit} ${i}`,
        status: 'pending',
        meta: existingMeta.get(i - 1) || '',
      });
    }
    stage.childMode = 'rounds';
  }
  const frac =
    stage.progress != null
      ? Math.min(1, Math.max(0, stage.progress * total - Math.max(0, cur - 1)))
      : null;
  stage.children.forEach((c, idx) => {
    if (stage.status === 'done' || idx < cur - 1) {
      c.status = 'done';
      c.progress = null;
    } else if (stage.status === 'running' && idx === cur - 1) {
      c.status = 'running';
      c.progress = frac;
    } else if (stage.status === 'failed' && idx === Math.max(0, cur - 1)) {
      c.status = 'failed';
      c.progress = null;
    } else {
      c.status = 'pending';
      c.progress = null;
    }
  });
}

function ensureGpuResource(task: TaskRecord, defaults?: Partial<GpuResources>): GpuResources {
  if (task.resources && task.resources.kind === 'gpu') {
    return task.resources;
  }
  const defaultChannel: GpuResources['channel'] =
    task.source === 'colab' ? 'stream' : task.source === 'ssh' ? 'ssh' : 'local';
  const defaultModel = task.source === 'colab' ? 'Colab Accelerator' : 'GPU';
  const gpu: GpuResources = {
    kind: 'gpu',
    model: defaults?.model || defaultModel,
    short: defaults?.short || 'GPU',
    util: defaults?.util ?? 0,
    vramUsed: defaults?.vramUsed ?? 0,
    vramTotal: defaults?.vramTotal ?? 16,
    channel: defaults?.channel || defaultChannel,
    ...defaults,
  };
  task.resources = gpu;
  return gpu;
}

function ensureTransferResource(
  task: TaskRecord,
  defaults?: Partial<TransferResources>,
): TransferResources {
  if (task.resources && task.resources.kind === 'transfer') {
    return task.resources;
  }
  const xfer: TransferResources = {
    kind: 'transfer',
    speed: 0,
    done: 0,
    total: 0,
    history: [],
    peak: 0,
    avg: 0,
    retries: 0,
    ...defaults,
  };
  task.resources = xfer;
  return xfer;
}

function activeStage(task: TaskRecord): TaskStage | undefined {
  return task.stages.find((s) => s.status === 'running') || task.stages[task.stages.length - 1];
}

export function registerWatchRules(task: TaskRecord, rules: LogWatchRule[]): number {
  if (!rules.length) return 0;
  if (!Array.isArray(task.watchRules)) task.watchRules = [];
  let added = 0;
  for (const r of rules) {
    if (!r || typeof r.regex !== 'string') continue;
    const regex = r.regex.trim();
    if (!regex || regex.length > 256) continue;
    try {
      new RegExp(regex, 'i');
    } catch {
      continue;
    }
    if (task.watchRules.some((x) => x.regex === regex)) continue;
    if (task.watchRules.length >= 16) break;
    const clean: LogWatchRule = { regex };
    if (r.unit && typeof r.unit === 'string' && r.unit.trim()) clean.unit = r.unit.trim();
    if (r.target === 'auto' || r.target === 'sub' || r.target === 'stage') clean.target = r.target;
    if (r.mode === 'auto' || r.mode === 'ratio' || r.mode === 'pct') clean.mode = r.mode;
    task.watchRules.push(clean);
    added++;
  }
  return added;
}

export function recalcTaskProgress(task: TaskRecord, now?: number): void {
  const prev = task.progress;
  if (task.status === 'done') {
    task.progress = 1;
    if (now !== undefined && prev !== task.progress) task.progressUpdatedAt = now;
    return;
  }
  if (!task.stages.length) return;

  if (task.stagePlan === 'declared') {
    const n = task.stages.length;
    let sum = 0;
    for (const s of task.stages) {
      if (s.status === 'done' || s.status === 'skipped') sum += 1;
      else if (s.status === 'running') sum += s.progress != null ? s.progress : 0.1;
    }
    task.progress = Math.round(Math.min(0.99, sum / n) * 1000) / 1000;
    if (now !== undefined && prev !== task.progress) task.progressUpdatedAt = now;
    return;
  }

  // Observed mode: total future stages are unknown, so never fabricate a stage-count percentage.
  const cur = task.stages.find((s) => s.status === 'running');
  if (cur && cur.progress != null) {
    task.progress = Math.round(Math.min(0.99, cur.progress) * 1000) / 1000;
  } else {
    task.progress = null;
  }
  if (now !== undefined && prev !== task.progress && task.progress != null) {
    task.progressUpdatedAt = now;
  }
}

export function recalcTaskEta(task: TaskRecord, now = Date.now()): void {
  if (task.status === 'done' || task.status === 'failed') {
    task.eta = 0;
    return;
  }
  if (task.status !== 'running' && task.status !== 'reconnecting') {
    task.eta = 0;
    return;
  }

  if (task.stages.length === 0) {
    if (task.progress != null && task.progress >= 1) {
      task.eta = 0;
      return;
    }
    const { rate, eta } = updateRateAndEstimateEta(
      task.rate,
      task.progress,
      task.startedAt || task.createdAt,
      now,
      2,
    );
    task.rate = rate;
    if (eta !== undefined) {
      task.eta = eta;
    }
    return;
  }

  const cur = task.stages.find((s) => s.status === 'running');
  let runningRem: number | undefined;
  if (cur) {
    let rem: number | undefined;
    if (typeof cur.eta === 'number' && Number.isFinite(cur.eta) && cur.eta > 0) {
      rem = cur.eta;
    } else if (cur.progress != null && cur.progress >= 1) {
      rem = 0;
    } else if (
      cur.progress != null &&
      cur.progress < 1 &&
      cur.rate?.emaRate != null &&
      cur.rate.emaRate > 0
    ) {
      rem = Math.max(1, Math.round((1 - cur.progress) / cur.rate.emaRate));
    } else if (cur.progress != null && cur.progress > 0.005 && cur.progress < 1) {
      rem = estimateEtaSec(cur.progress, cur.startedAt, now, 2);
    } else if (typeof cur.est === 'number' && Number.isFinite(cur.est) && cur.est > 0) {
      const stElapsed = cur.startedAt ? Math.max(0, (now - cur.startedAt) / 1000) : 0;
      rem = stElapsed < cur.est ? Math.max(1, Math.round(cur.est - stElapsed)) : undefined;
    }
    if (cur.sub?.eta != null && Number.isFinite(cur.sub.eta) && cur.sub.eta > 0) {
      rem = rem === undefined ? cur.sub.eta : Math.max(rem, cur.sub.eta);
    }
    if (cur.progressUpdatedAt && cur.progressUpdatedAt > (task.progressUpdatedAt ?? 0)) {
      task.progressUpdatedAt = cur.progressUpdatedAt;
    }
    runningRem = rem;
  }

  if (task.stagePlan !== 'declared') {
    task.eta = runningRem !== undefined ? Math.max(0, Math.round(runningRem)) : 0;
    return;
  }

  let curStageRate: number | undefined;
  if (cur?.rate?.emaRate != null && cur.rate.emaRate > 0) {
    curStageRate = cur.rate.emaRate;
  } else if (
    cur &&
    cur.progress != null &&
    cur.progress >= 0 &&
    cur.progress < 0.995 &&
    runningRem != null &&
    runningRem > 0
  ) {
    curStageRate = (1 - cur.progress) / runningRem;
  } else if (
    cur &&
    cur.progress != null &&
    cur.progress > 0.005 &&
    cur.startedAt &&
    now - cur.startedAt >= 2000
  ) {
    curStageRate = cur.progress / ((now - cur.startedAt) / 1000);
  }

  let pendingEst = 0;
  for (const s of task.stages) {
    if (s.status !== 'pending') continue;
    if (typeof s.est === 'number' && Number.isFinite(s.est) && s.est > 0) {
      pendingEst += s.est;
    } else if (curStageRate != null && curStageRate > 0) {
      pendingEst += 1 / curStageRate;
    }
  }

  const totalRem = (runningRem ?? 0) + pendingEst;
  task.eta = totalRem > 0 ? Math.max(1, Math.round(totalRem)) : 0;
}

export function observeStage(
  task: TaskRecord,
  key: string,
  name: string,
  short: string,
  now = Date.now(),
  opts?: { metric?: string; markDone?: boolean },
): boolean {
  if (task.stagePlan === 'declared') return false;
  task.stagePlan = 'observed';

  const last = task.stages[task.stages.length - 1];
  if (last && last.kind === key) {
    if (opts?.markDone) {
      if (last.startedAt && last.dur == null) {
        last.dur = Math.max(1, Math.round((now - last.startedAt) / 1000));
      }
      last.status = 'done';
      last.progress = 1;
      last.eta = 0;
    } else if (last.status !== 'done') {
      last.status = 'running';
      if (last.startedAt == null) last.startedAt = now;
    }
    if (opts?.metric) last.metric = opts.metric;
  } else {
    for (const s of task.stages) {
      if (s.status === 'running') {
        if (s.startedAt && s.dur == null) {
          s.dur = Math.max(1, Math.round((now - s.startedAt) / 1000));
        }
        s.status = 'done';
        s.progress = 1;
        s.eta = 0;
      }
    }
    task.stages.push({
      name,
      short,
      kind: key,
      status: opts?.markDone ? 'done' : 'running',
      progress: opts?.markDone ? 1 : null,
      eta: opts?.markDone ? 0 : undefined,
      dur: opts?.markDone ? 0 : undefined,
      startedAt: now,
      metric: opts?.metric,
    });
  }

  recalcTaskProgress(task);
  recalcTaskEta(task, now);
  return true;
}

const COLAB_SETUP_KINDS = new Set([
  'colab_session',
  'colab_upload',
  'colab_boot',
  'install_rclone',
  'pull_data',
  'extract_code',
]);

function ensureObservedExecStage(task: TaskRecord, now: number): void {
  if (task.stagePlan === 'declared') return;
  const cur = activeStage(task);
  if (!cur || (cur.kind && COLAB_SETUP_KINDS.has(cur.kind))) {
    const label = task.source === 'colab' ? '执行实验 / 训练' : '执行任务';
    const short = task.source === 'colab' ? '执行训练' : '执行中';
    observeStage(task, 'exec_job', label, short, now);
  }
}

export function applyRbPayload(
  task: TaskRecord,
  rawObj: Record<string, unknown>,
  now = Date.now(),
): ParseResult {
  if (typeof rawObj.title === 'string' && rawObj.title.trim()) {
    task.title = rawObj.title.trim();
  }
  if (typeof rawObj.source === 'string' && VALID_SOURCES.has(rawObj.source as TaskSource)) {
    task.source = rawObj.source as TaskSource;
  }
  if (typeof rawObj.status === 'string' && VALID_STATUSES.has(rawObj.status as TaskStatus)) {
    task.status = rawObj.status as TaskStatus;
  }
  if (typeof rawObj.session === 'string' && rawObj.session.trim()) {
    task.session = rawObj.session.trim();
  }
  if (typeof rawObj.cardKpi === 'string') {
    task.cardKpi = rawObj.cardKpi;
  }
  if (rawObj.progress !== undefined) {
    task.progress = normalizeProgress(rawObj.progress);
    if (task.progress != null) task.progressUpdatedAt = now;
  }
  if (rawObj.watch !== undefined) {
    const rawList = Array.isArray(rawObj.watch) ? rawObj.watch : [rawObj.watch];
    const valid = rawList.filter(
      (x): x is LogWatchRule => Boolean(x && typeof x === 'object' && typeof (x as LogWatchRule).regex === 'string'),
    );
    registerWatchRules(task, valid);
  }
  if (typeof rawObj.eta === 'number' && Number.isFinite(rawObj.eta)) {
    task.eta = Math.max(0, Math.round(rawObj.eta));
  }
  if (typeof rawObj.elapsed === 'number' && Number.isFinite(rawObj.elapsed)) {
    task.elapsed = Math.max(0, Math.round(rawObj.elapsed));
  }
  if (Array.isArray(rawObj.metaLine)) {
    task.metaLine = rawObj.metaLine
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((x) => ({
        text: String(x.text ?? ''),
        tone: typeof x.tone === 'string' ? (x.tone as Tone) : undefined,
      }));
  }

  if (Array.isArray(rawObj.stages)) {
    task.stagePlan = 'declared';
    task.stages = rawObj.stages
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map((s) => normalizeStageInput(s, now));
    if (rawObj.progress === undefined) recalcTaskProgress(task, now);
  }

  if (rawObj.stage && typeof rawObj.stage === 'object') {
    const stIn = rawObj.stage as Record<string, unknown>;
    let target: TaskStage | undefined;
    let foldedIntoParent = false;
    if (typeof stIn.index === 'number') {
      if (Number.isInteger(stIn.index) && stIn.index >= 0 && task.stages[stIn.index]) {
        target = task.stages[stIn.index];
      } else if (typeof stIn.name === 'string' && stIn.name.trim()) {
        target = task.stages.find((s) => s.name === stIn.name || s.short === stIn.name);
        if (!target) {
          const runningParent =
            task.stagePlan === 'declared' ? task.stages.find((s) => s.status === 'running') : undefined;
          if (runningParent) {
            foldNestedStage(runningParent, stIn, now);
            foldedIntoParent = true;
            if (rawObj.progress === undefined) recalcTaskProgress(task, now);
          } else {
            target = normalizeStageInput(stIn, now);
            task.stages.push(target);
          }
        }
      }
    } else if (typeof stIn.name === 'string' && stIn.name.trim()) {
      target = task.stages.find((s) => s.name === stIn.name || s.short === stIn.name);
      if (!target) {
        const runningParent =
          task.stagePlan === 'declared' ? task.stages.find((s) => s.status === 'running') : undefined;
        if (runningParent) {
          foldNestedStage(runningParent, stIn, now);
          foldedIntoParent = true;
          if (rawObj.progress === undefined) recalcTaskProgress(task, now);
        } else {
          if (stIn.status === 'running' && task.stagePlan !== 'declared') {
            for (const prev of task.stages) {
              if (prev.status === 'running') {
                if (prev.startedAt && prev.dur == null) {
                  prev.dur = Math.max(1, Math.round((now - prev.startedAt) / 1000));
                }
                prev.status = 'done';
                prev.progress = 1;
                prev.eta = 0;
              }
            }
          }
          target = normalizeStageInput(stIn, now);
          task.stages.push(target);
        }
      }
    } else {
      target = activeStage(task);
    }
    if (target && !foldedIntoParent) {
      mergeStagePatch(target, stIn, now);
      if (rawObj.progress === undefined) recalcTaskProgress(task, now);
    }
  }

  if (rawObj.kpi && typeof rawObj.kpi === 'object') {
    const k = rawObj.kpi as Record<string, unknown>;
    const key = String(k.key || k.label || 'metric');
    upsertKpi(task, {
      key,
      label: String(k.label || key),
      short: typeof k.short === 'string' ? k.short : undefined,
      value: String(k.value ?? ''),
      delta: typeof k.delta === 'string' ? k.delta : undefined,
      tone: typeof k.tone === 'string' ? (k.tone as Tone) : undefined,
    });
  }

  if (Array.isArray(rawObj.kpis)) {
    for (const item of rawObj.kpis) {
      if (item && typeof item === 'object') {
        const k = item as Record<string, unknown>;
        const key = String(k.key || k.label || 'metric');
        upsertKpi(task, {
          key,
          label: String(k.label || key),
          short: typeof k.short === 'string' ? k.short : undefined,
          value: String(k.value ?? ''),
          delta: typeof k.delta === 'string' ? k.delta : undefined,
          tone: typeof k.tone === 'string' ? (k.tone as Tone) : undefined,
        });
      }
    }
  } else if (rawObj.kpis && typeof rawObj.kpis === 'object') {
    for (const [k, v] of Object.entries(rawObj.kpis as Record<string, unknown>)) {
      upsertKpi(task, { key: k, label: k, value: String(v ?? '') });
    }
  }

  if (typeof rawObj.highlight === 'string' && rawObj.highlight.trim()) {
    pushHighlight(task, 'INFO', rawObj.highlight.trim(), now);
  } else if (rawObj.highlight && typeof rawObj.highlight === 'object') {
    const h = rawObj.highlight as Record<string, unknown>;
    const tagRaw = String(h.tag || 'INFO').toUpperCase() as HighlightTag;
    const tag = VALID_TAGS.has(tagRaw) ? tagRaw : 'INFO';
    if (typeof h.text === 'string' && h.text.trim()) {
      pushHighlight(task, tag, h.text.trim(), now);
    }
  }

  const resIn = (rawObj.resources || rawObj.resource) as Record<string, unknown> | undefined;
  if (resIn && typeof resIn === 'object') {
    if (resIn.kind === 'gpu' || resIn.vramTotal !== undefined || resIn.util !== undefined) {
      const gpu = ensureGpuResource(task);
      if (typeof resIn.model === 'string') gpu.model = resIn.model;
      if (typeof resIn.short === 'string') gpu.short = resIn.short;
      if (typeof resIn.util === 'number') gpu.util = resIn.util;
      if (typeof resIn.vramUsed === 'number') gpu.vramUsed = resIn.vramUsed;
      if (typeof resIn.vramTotal === 'number') gpu.vramTotal = resIn.vramTotal;
      if (typeof resIn.ramUsed === 'number') gpu.ramUsed = resIn.ramUsed;
      if (typeof resIn.ramTotal === 'number') gpu.ramTotal = resIn.ramTotal;
      if (typeof resIn.cu === 'number') gpu.cu = resIn.cu;
      if (typeof resIn.cuRate === 'number') gpu.cuRate = resIn.cuRate;
      if (
        resIn.channel === 'stream' ||
        resIn.channel === 'drive' ||
        resIn.channel === 'ssh' ||
        resIn.channel === 'local'
      ) {
        gpu.channel = resIn.channel;
      }
      if (typeof resIn.host === 'string') gpu.host = resIn.host;
      if (typeof resIn.ip === 'string') gpu.ip = resIn.ip;
      if (typeof resIn.tmux === 'string') gpu.tmux = resIn.tmux;
      if (typeof resIn.region === 'string') gpu.region = resIn.region;
    } else if (resIn.kind === 'transfer') {
      const xfer = ensureTransferResource(task);
      Object.assign(xfer, resIn);
    } else if (resIn.kind === 'artifacts' && Array.isArray(resIn.items)) {
      task.resources = {
        kind: 'artifacts',
        summary: String(resIn.summary || `${resIn.items.length} 个产物`),
        items: resIn.items as never,
      };
    }
  }

  if (rawObj.error && typeof rawObj.error === 'object') {
    const e = rawObj.error as Record<string, unknown>;
    task.error = {
      code: typeof e.code === 'number' ? e.code : 1,
      stageIdx: typeof e.stageIdx === 'number' ? e.stageIdx : Math.max(0, task.stages.length - 1),
      short: String(e.short || '任务执行失败'),
      trace: Array.isArray(e.trace) ? e.trace.map(String) : [],
      hot: Array.isArray(e.hot) ? e.hot.map(Number) : [],
      hint: typeof e.hint === 'string' ? e.hint : undefined,
    };
  }

  if (task.status === 'running') {
    task.startedAt = task.startedAt ?? task.createdAt ?? now;
  }

  if (rawObj.eta === undefined) {
    recalcTaskEta(task, now);
  } else if (rawObj.progress !== undefined && task.stages.length === 0 && task.progress != null) {
    task.rate = updateRateAndEstimateEta(
      task.rate,
      task.progress,
      task.startedAt || task.createdAt,
      now,
      2,
    ).rate;
  }

  task.updatedAt = now;
  return { changed: true, suppressedLog: true };
}

const RATE_WINDOW_MS = 60_000;
const RATE_SAMPLE_GAP_MS = 1_500;
const RATE_MIN_WINDOW_MS = 1_000;
const RATE_MAX_SAMPLES = 40;

function updateRateAndEstimateEta(
  prev: ProgressRateState | undefined,
  progress: number | null | undefined,
  startedAt: number | undefined,
  now: number,
  minInitialSec = 1,
): { rate: ProgressRateState | undefined; eta: number | undefined } {
  if (progress == null || !Number.isFinite(progress)) {
    return { rate: prev, eta: undefined };
  }
  const p = clamp01(progress);
  if (p >= 1) {
    return { rate: { lastP: 1, lastTs: now, emaRate: prev?.emaRate }, eta: 0 };
  }
  if (p <= 0) {
    return {
      rate: {
        samples: [],
        zeroTs: now,
        lastP: 0,
        lastTs: now,
      },
      eta: undefined,
    };
  }

  const reset = !prev || p < prev.lastP - 1e-6;
  const samples = reset
    ? []
    : prev.samples
      ? prev.samples.map((s) => ({ p: s.p, ts: s.ts }))
      : prev.lastP > 0
        ? [{ p: prev.lastP, ts: prev.lastTs }]
        : [];
  const zeroTs = reset
    ? !prev && startedAt != null && startedAt <= now
      ? startedAt
      : undefined
    : prev.zeroTs ?? (startedAt != null && startedAt <= now ? startedAt : undefined);

  if (samples.length === 0 || p > samples[samples.length - 1].p + 1e-6) {
    if (samples.length >= 2 && now - samples[samples.length - 2].ts < RATE_SAMPLE_GAP_MS) {
      samples[samples.length - 1] = { p, ts: now };
    } else {
      samples.push({ p, ts: now });
    }
  }

  while (
    samples.length > 2 &&
    (now - samples[1].ts >= RATE_WINDOW_MS || samples.length > RATE_MAX_SAMPLES)
  ) {
    samples.shift();
  }

  let recentRate = reset ? undefined : prev.emaRate;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const windowDtMs = first && last ? last.ts - first.ts : 0;
  const windowDp = first && last ? last.p - first.p : 0;

  if (samples.length >= 2 && windowDp > 1e-6 && windowDtMs >= RATE_MIN_WINDOW_MS) {
    const wRate = windowDp / (windowDtMs / 1000);
    if (Number.isFinite(wRate) && wRate > 0) {
      recentRate = wRate;
    }
  } else if (recentRate == null && zeroTs != null && now - zeroTs >= minInitialSec * 1000) {
    const initRate = p / ((now - zeroTs) / 1000);
    if (Number.isFinite(initRate) && initRate > 0) {
      recentRate = initRate;
    }
  }

  const state: ProgressRateState = {
    samples,
    ...(zeroTs != null ? { zeroTs } : {}),
    lastP: last ? last.p : p,
    lastTs: last ? last.ts : now,
    ...(recentRate != null ? { emaRate: recentRate } : {}),
  };

  if (recentRate != null && recentRate > 0) {
    return { rate: state, eta: Math.max(1, Math.round((1 - p) / recentRate)) };
  }
  return { rate: state, eta: undefined };
}

function estimateEtaSec(
  progress: number | null | undefined,
  startedAt: number | undefined,
  now: number,
  minElapsedSec = 2,
): number | undefined {
  if (progress == null || !Number.isFinite(progress) || progress <= 0.005 || progress >= 1 || !startedAt) {
    return undefined;
  }
  const elapsedS = (now - startedAt) / 1000;
  if (elapsedS < minElapsedSec) return undefined;
  return Math.max(1, Math.round((elapsedS * (1 - progress)) / progress));
}

function subLabelBase(label: string | undefined): string {
  if (!label) return '';
  return label
    .replace(/\(\s*\d[\d,]*\s*\/\s*\d[\d,]*[^)]*\)/g, '')
    .replace(/\[\s*\d[\d,]*\s*\/\s*\d[\d,]*[^\]]*\]/g, '')
    .replace(/\b\d[\d,]*\s*\/\s*\d[\d,]*[A-Za-z]?\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function closeStaleFoldedChildren(stage: TaskStage, activeLabel: string | undefined, now: number): void {
  if (stage.childMode !== 'list' || !Array.isArray(stage.children)) return;
  const activeBase = subLabelBase(activeLabel);
  for (const c of stage.children) {
    if (c.status !== 'running') continue;
    const cBase = subLabelBase(c.label) || c.label;
    if (
      !activeBase ||
      (activeBase !== cBase && !activeBase.startsWith(`${cBase} · `) && activeLabel !== c.label)
    ) {
      c.status = 'done';
      c.progress = null;
      if (c.dur == null && c.startedAt != null) {
        c.dur = Math.max(1, Math.round((now - c.startedAt) / 1000));
      }
    }
  }
}

function foldNestedStage(parent: TaskStage, stIn: Record<string, unknown>, now: number): void {
  const childName = String(stIn.name || '').trim();
  if (!childName) return;
  let childStatus: StageStatus = VALID_STAGE_STATUSES.has(stIn.status as StageStatus)
    ? (stIn.status as StageStatus)
    : 'running';

  let childProgress: number | null | undefined;
  if (stIn.progress !== undefined) {
    childProgress = normalizeProgress(stIn.progress);
  } else if (stIn.round && typeof stIn.round === 'object') {
    const r = stIn.round as Record<string, unknown>;
    const total = Number(r.total);
    if (Number.isFinite(total) && total > 0) {
      childProgress = clamp01((Number(r.cur) || 0) / total);
    }
  }
  if (childStatus === 'running' && childProgress != null && childProgress >= 1) {
    childStatus = 'done';
  }

  if (!Array.isArray(parent.children)) {
    parent.children = [];
    parent.childMode = 'list';
  }
  if (childStatus === 'running' || childStatus === 'done') {
    closeStaleFoldedChildren(parent, childName, now);
  }

  const existing = parent.children.find((c) => c.label === childName);
  const meta =
    typeof stIn.metric === 'string' && stIn.metric.trim() ? stIn.metric.trim() : existing?.meta;
  const explicitDur = typeof stIn.dur === 'number' && Number.isFinite(stIn.dur) ? stIn.dur : undefined;
  if (existing) {
    existing.status = childStatus;
    existing.meta = meta;
    existing.progress =
      childStatus === 'running' ? (childProgress !== undefined ? childProgress : existing.progress ?? null) : null;
    if (childStatus === 'running' && existing.startedAt == null) {
      existing.startedAt = now;
    } else if (childStatus === 'done' || childStatus === 'failed') {
      if (explicitDur !== undefined) {
        existing.dur = explicitDur;
      } else if (existing.dur == null && existing.startedAt != null) {
        existing.dur = Math.max(1, Math.round((now - existing.startedAt) / 1000));
      }
    }
  } else {
    parent.children.push({
      label: childName,
      status: childStatus,
      meta,
      progress: childStatus === 'running' ? (childProgress ?? null) : null,
      ...(childStatus === 'running' ? { startedAt: now } : {}),
      ...(explicitDur !== undefined ? { dur: explicitDur } : {}),
    });
  }

  if (childStatus === 'running') {
    let subInput: Record<string, unknown>;
    if (stIn.sub && typeof stIn.sub === 'object') {
      const innerSub = stIn.sub as Record<string, unknown>;
      const innerLabel = typeof innerSub.label === 'string' ? innerSub.label.trim() : '';
      subInput = {
        ...innerSub,
        label: innerLabel && innerLabel !== childName ? `${childName} · ${innerLabel}` : childName,
      };
    } else {
      subInput = {
        label: childName,
        ...(stIn.round ? { round: stIn.round } : {}),
        ...(stIn.progress !== undefined ? { progress: stIn.progress } : {}),
        ...(typeof stIn.eta === 'number' ? { eta: stIn.eta } : {}),
      };
    }
    parent.sub = parseStageSub(subInput, parent.sub, now);
    if (typeof stIn.metric === 'string' && stIn.metric.trim()) {
      parent.metric = stIn.metric.trim();
    }
    parent.progressUpdatedAt = now;
  } else if (
    parent.sub?.label &&
    (parent.sub.label === childName || parent.sub.label.startsWith(`${childName} · `))
  ) {
    parent.sub = undefined;
  }
}

function parseStageSub(raw: unknown, prev: StageSubProgress | null | undefined, now: number): StageSubProgress | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return prev ?? null;
  const s = raw as Record<string, unknown>;
  let round: StageRound | undefined;
  if (s.round && typeof s.round === 'object') {
    const r = s.round as Record<string, unknown>;
    round = {
      cur: Number(r.cur) || 0,
      total: Math.max(1, Number(r.total) || 1),
      unit: String(r.unit || 'Epoch'),
    };
  }
  const nextLabel = typeof s.label === 'string' ? s.label : undefined;
  const prevBase = subLabelBase(prev?.label);
  const nextBase = subLabelBase(nextLabel);
  const labelMismatch = Boolean(nextBase && prevBase && nextBase !== prevBase);
  const progress =
    s.progress !== undefined
      ? normalizeProgress(s.progress)
      : round && round.total > 0
        ? clamp01(round.cur / round.total)
        : labelMismatch
          ? null
          : prev?.progress ?? null;
  const sameLoop =
    Boolean(prev) &&
    !labelMismatch &&
    (round && prev?.round
      ? prev.round.unit.toLowerCase() === round.unit.toLowerCase() && round.cur >= prev.round.cur
      : Boolean(nextBase && prevBase === nextBase) &&
        (progress == null || progress >= (prev?.progress ?? 0)));
  const startedAt = sameLoop && prev?.startedAt ? prev.startedAt : now;
  const { rate, eta: emaEta } = updateRateAndEstimateEta(
    sameLoop ? prev?.rate : undefined,
    progress,
    startedAt,
    now,
    1,
  );
  const eta =
    typeof s.eta === 'number' && Number.isFinite(s.eta) ? Math.max(0, Math.round(s.eta)) : emaEta;
  return {
    label: nextLabel,
    round,
    progress,
    eta,
    startedAt,
    progressUpdatedAt: progress != null ? now : labelMismatch ? undefined : prev?.progressUpdatedAt,
    rate,
  };
}

function updateStageSub(
  st: TaskStage,
  round: StageRound,
  progress: number | null,
  etaSec: number | undefined,
  now: number,
): void {
  const prev = st.sub;
  const sameLoop =
    prev &&
    prev.round &&
    prev.round.unit.toLowerCase() === round.unit.toLowerCase() &&
    round.cur >= prev.round.cur;
  const startedAt = sameLoop && prev?.startedAt ? prev.startedAt : now;
  const { rate, eta: emaEta } = updateRateAndEstimateEta(
    sameLoop ? prev?.rate : undefined,
    progress,
    startedAt,
    now,
    1,
  );
  const eta = etaSec !== undefined ? etaSec : emaEta;
  st.sub = {
    label: prev?.label,
    round,
    progress,
    eta,
    startedAt,
    progressUpdatedAt: progress != null ? now : prev?.progressUpdatedAt,
    rate,
  };
}

const ITER_UNIT_MAP: Record<string, string> = {
  ep: 'Epoch',
  epoch: 'Epoch',
  round: 'Round',
  step: 'Step',
  iter: 'Iter',
  trial: 'Trial',
  fold: 'Fold',
  model: 'Model',
  task: 'Task',
  case: 'Case',
  batch: 'Batch',
  sample: 'Sample',
};

const SEMANTIC_ITER_RE =
  /\b(epoch|ep|round|step|iter|trial|fold|model|task|case|batch|sample)\s*[:=#]?\s*(\d+)\s*\/\s*(\d+)/i;

function matchSemanticIter(text: string): { unit: string; cur: number; total: number } | null {
  const m = text.match(SEMANTIC_ITER_RE);
  if (!m) return null;
  const rawUnit = m[1].toLowerCase();
  const unit = ITER_UNIT_MAP[rawUnit];
  if (!unit) return null;
  const cur = Number(m[2]);
  const total = Number(m[3]);
  if (!Number.isFinite(cur) || !Number.isFinite(total) || total < 1 || cur < 0 || cur > total) {
    return null;
  }
  return { unit, cur, total };
}

function parseCompactRbLine(task: TaskRecord, body: string, now: number): ParseResult | null {
  const s = body.trim();
  if (!s) return null;

  // 1. @@RB stages A, B, C  |  @@RB plan A, B, C
  const stagesMatch = s.match(/^(?:stages|plan)\s+(.+)$/i);
  if (stagesMatch) {
    const names = stagesMatch[1]
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (!names.length) return null;
    return applyRbPayload(
      task,
      { stages: names.map((name) => ({ name, status: 'pending' })) },
      now,
    );
  }

  // 2. @@RB stage <cur>/<total> <name...> [start|running|done|failed|skipped|<pct>%] [metric...]
  const idxStageMatch = s.match(/^stage\s+(\d+)\s*\/\s*(\d+)\s+(.+)$/i);
  if (idxStageMatch) {
    const cur = Number(idxStageMatch[1]);
    const total = Number(idxStageMatch[2]);
    if (cur < 1 || cur > total || total > 100) return null;

    task.stagePlan = 'declared';
    while (task.stages.length < total) {
      task.stages.push({ name: `Stage ${task.stages.length + 1}`, status: 'pending' });
    }
    for (let i = 0; i < cur - 1; i++) {
      const prev = task.stages[i];
      if (prev.status === 'running') {
        if (prev.startedAt && prev.dur == null) {
          prev.dur = Math.max(1, Math.round((now - prev.startedAt) / 1000));
        }
        prev.status = 'done';
        prev.progress = 1;
        prev.eta = 0;
      }
    }

    const tokens = idxStageMatch[3].trim().split(/\s+/);
    const parsed = parseCompactStageTokens(tokens, task.stages[cur - 1]?.name || `Stage ${cur}`);
    return applyRbPayload(
      task,
      {
        stage: {
          index: cur - 1,
          name: parsed.name,
          status: parsed.status,
          ...(parsed.progress !== undefined ? { progress: parsed.progress } : {}),
          ...(parsed.metric ? { metric: parsed.metric } : {}),
        },
      },
      now,
    );
  }

  // 3. @@RB stage <name...> <start|running|done|failed|skipped|<pct>%> [metric...]
  const namedStageMatch = s.match(/^stage\s+(.+)$/i);
  if (namedStageMatch) {
    const tokens = namedStageMatch[1].trim().split(/\s+/);
    const parsed = parseCompactStageTokens(tokens, 'Stage');
    return applyRbPayload(
      task,
      {
        stage: {
          name: parsed.name,
          status: parsed.status,
          ...(parsed.progress !== undefined ? { progress: parsed.progress } : {}),
          ...(parsed.metric ? { metric: parsed.metric } : {}),
        },
      },
      now,
    );
  }

  // 4. @@RB prog <cur>/<total> [metric...]  |  @@RB prog <pct>% [metric...]
  const progMatch = s.match(/^prog(?:ress)?\s+(\d+)\s*\/\s*(\d+)(?:\s+(.+))?$/i);
  if (progMatch) {
    const cur = Number(progMatch[1]);
    const total = Number(progMatch[2]);
    if (total < 1 || cur < 0 || cur > total) return null;
    const progress = clamp01(cur / total);
    const metric = progMatch[3]?.trim();
    if (task.stages.length > 0) {
      return applyRbPayload(
        task,
        {
          stage: {
            progress,
            ...(metric ? { metric } : {}),
          },
        },
        now,
      );
    }
    return applyRbPayload(task, { progress }, now);
  }
  const progPctMatch = s.match(/^prog(?:ress)?\s+(\d+(?:\.\d+)?)%(?:\s+(.+))?$/i);
  if (progPctMatch) {
    const progress = normalizeProgress(Number(progPctMatch[1]));
    const metric = progPctMatch[2]?.trim();
    if (task.stages.length > 0) {
      return applyRbPayload(
        task,
        {
          stage: {
            progress,
            ...(metric ? { metric } : {}),
          },
        },
        now,
      );
    }
    return applyRbPayload(task, { progress }, now);
  }

  // 5. @@RB kpi k1=v1 k2=v2
  const kpiMatch = s.match(/^kpis?\s+(.+)$/i);
  if (kpiMatch) {
    const kpis: Record<string, unknown>[] = [];
    for (const pair of kpiMatch[1].matchAll(/([A-Za-z_][A-Za-z0-9_.-]*)=([^\s]+)/g)) {
      kpis.push({ key: pair[1], label: pair[1], value: pair[2] });
    }
    if (!kpis.length) return null;
    return applyRbPayload(task, { kpis }, now);
  }

  // 6. @@RB hl [TAG] <text>
  const hlMatch = s.match(/^(?:hl|highlight)\s+(.+)$/i);
  if (hlMatch) {
    const rest = hlMatch[1].trim();
    const firstSpace = rest.indexOf(' ');
    if (firstSpace > 0) {
      const maybeTag = rest.slice(0, firstSpace).toUpperCase() as HighlightTag;
      if (VALID_TAGS.has(maybeTag)) {
        return applyRbPayload(
          task,
          { highlight: { tag: maybeTag, text: rest.slice(firstSpace + 1).trim() } },
          now,
        );
      }
    }
    return applyRbPayload(task, { highlight: { tag: 'INFO', text: rest } }, now);
  }

  // 7. @@RB watch <regex> [unit=<Unit>] [target=auto|sub|stage] [mode=auto|ratio|pct]
  const watchMatch = s.match(/^watch\s+(.+)$/i);
  if (watchMatch) {
    let rest = watchMatch[1].trim();
    let unit: string | undefined;
    let target: LogWatchRule['target'];
    let mode: LogWatchRule['mode'];
    while (true) {
      const optM = rest.match(/\s+(unit|target|mode)=([^\s]+)$/i);
      if (!optM) break;
      const k = optM[1].toLowerCase();
      const v = optM[2];
      if (k === 'unit') unit = v;
      else if (k === 'target' && (v === 'auto' || v === 'sub' || v === 'stage')) target = v;
      else if (k === 'mode' && (v === 'auto' || v === 'ratio' || v === 'pct')) mode = v;
      rest = rest.slice(0, rest.length - optM[0].length).trim();
    }
    if (!rest || rest.length > 256) return null;
    try {
      new RegExp(rest, 'i');
    } catch {
      return null;
    }
    registerWatchRules(task, [{ regex: rest, unit, target, mode }]);
    task.updatedAt = now;
    return { changed: true, suppressedLog: true };
  }

  return null;
}

function parseCompactStageTokens(
  tokens: string[],
  fallbackName: string,
): { name: string; status: StageStatus; progress?: number; metric?: string } {
  const nameTokens: string[] = [];
  let status: StageStatus = 'running';
  let progress: number | undefined;
  const metricTokens: string[] = [];
  let inTail = false;

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    const pctM = tok.match(/^(\d+(?:\.\d+)?)%$/);
    const isStatusTok =
      lower === 'start' ||
      lower === 'running' ||
      lower === 'done' ||
      lower === 'failed' ||
      lower === 'skipped';
    const isKv = /^[A-Za-z_][A-Za-z0-9_.-]*=/.test(tok);

    if (!inTail && (isStatusTok || pctM || isKv)) {
      inTail = true;
    }

    if (!inTail) {
      nameTokens.push(tok);
      continue;
    }

    if (isStatusTok) {
      status = lower === 'start' ? 'running' : (lower as StageStatus);
      if (status === 'done') progress = 1;
    } else if (pctM && progress === undefined) {
      const p = normalizeProgress(Number(pctM[1]));
      if (p !== null) progress = p;
    } else {
      metricTokens.push(tok);
    }
  }

  return {
    name: nameTokens.join(' ') || fallbackName,
    status,
    progress,
    metric: metricTokens.length ? metricTokens.join(' ') : undefined,
  };
}

function extractMetricSub(st: TaskStage, metric: string | undefined, now: number): void {
  if (!metric || !st.round) return;
  const parsed = matchSemanticIter(metric);
  if (!parsed) return;
  if (st.round.unit.toLowerCase() === parsed.unit.toLowerCase()) return;
  updateStageSub(
    st,
    { cur: parsed.cur, total: parsed.total, unit: parsed.unit },
    clamp01(parsed.cur / parsed.total),
    undefined,
    now,
  );
}

function normalizeStageInput(s: Record<string, unknown>, now: number): TaskStage {
  const st: TaskStage = {
    name: String(s.name || s.short || '阶段'),
    short: typeof s.short === 'string' ? s.short : undefined,
    status: VALID_STAGE_STATUSES.has(s.status as StageStatus)
      ? (s.status as StageStatus)
      : 'pending',
    kind: typeof s.kind === 'string' ? s.kind : undefined,
    model: typeof s.model === 'string' ? s.model : undefined,
    kpi: typeof s.kpi === 'string' ? s.kpi : undefined,
    dur: typeof s.dur === 'number' ? s.dur : undefined,
    eta: typeof s.eta === 'number' ? s.eta : undefined,
    est: typeof s.est === 'number' ? s.est : undefined,
    progress: s.progress !== undefined ? normalizeProgress(s.progress) : undefined,
    metric: typeof s.metric === 'string' ? s.metric : undefined,
    startedAt: s.status === 'running' ? now : undefined,
  };
  if (s.round && typeof s.round === 'object') {
    const r = s.round as Record<string, unknown>;
    st.round = {
      cur: Number(r.cur) || 0,
      total: Math.max(1, Number(r.total) || 1),
      unit: String(r.unit || 'Epoch'),
    };
    st.rbManaged = true;
  }
  if (s.progress !== undefined || s.eta !== undefined) {
    st.rbManaged = true;
  }
  if (st.status === 'running' && st.progress != null && st.progress >= 0 && st.progress < 1) {
    st.rate = { lastP: st.progress, lastTs: now };
  }
  if (s.sub !== undefined) {
    st.sub = parseStageSub(s.sub, null, now);
    st.rbManaged = true;
  } else {
    extractMetricSub(st, st.metric, now);
  }
  if (Array.isArray(s.children)) {
    st.children = s.children as StageChild[];
  } else if (st.round && st.round.total <= 30 && (st.round.unit === 'Epoch' || st.round.unit === 'Round')) {
    buildRoundChildren(st);
  }
  return st;
}

function mergeStagePatch(target: TaskStage, patch: Record<string, unknown>, now: number): void {
  if (typeof patch.name === 'string') target.name = patch.name;
  if (typeof patch.short === 'string') target.short = patch.short;
  if (typeof patch.metric === 'string') target.metric = patch.metric;
  if (typeof patch.dur === 'number') target.dur = patch.dur;
  if (typeof patch.est === 'number') target.est = patch.est;
  if (typeof patch.status === 'string' && VALID_STAGE_STATUSES.has(patch.status as StageStatus)) {
    const nextStatus = patch.status as StageStatus;
    if (nextStatus === 'running' && target.status !== 'running') {
      target.startedAt = now;
      target.eta = undefined;
      target.sub = undefined;
      target.rate = undefined;
    } else if ((nextStatus === 'done' || nextStatus === 'failed') && target.dur == null && target.startedAt) {
      target.dur = Math.max(1, Math.round((now - target.startedAt) / 1000));
    }
    target.status = nextStatus;
    if (nextStatus === 'done') {
      target.progress = 1;
      target.eta = 0;
      target.sub = undefined;
      if (Array.isArray(target.children)) {
        for (const c of target.children) {
          if (c.status === 'running') {
            c.status = 'done';
            c.progress = null;
            if (c.dur == null && c.startedAt != null) {
              c.dur = Math.max(1, Math.round((now - c.startedAt) / 1000));
            }
          }
        }
      }
    } else if (nextStatus === 'failed' && Array.isArray(target.children)) {
      for (const c of target.children) {
        if (c.status === 'running') {
          c.status = 'failed';
          c.progress = null;
          if (c.dur == null && c.startedAt != null) {
            c.dur = Math.max(1, Math.round((now - c.startedAt) / 1000));
          }
        }
      }
    }
  }
  if (target.status === 'running' && target.startedAt == null) {
    target.startedAt = now;
  }
  if (patch.progress !== undefined) {
    target.progress = normalizeProgress(patch.progress);
    target.rbManaged = true;
    target.progressUpdatedAt = now;
  }
  if (patch.round && typeof patch.round === 'object') {
    const r = patch.round as Record<string, unknown>;
    const prevCur = target.round?.cur;
    const nextCur = Number(r.cur ?? target.round?.cur ?? 0);
    target.round = {
      cur: nextCur,
      total: Math.max(1, Number(r.total ?? target.round?.total ?? 1)),
      unit: String(r.unit ?? target.round?.unit ?? 'Epoch'),
    };
    target.rbManaged = true;
    if (patch.progress === undefined && target.progress == null && target.round.total > 0) {
      target.progress = Math.min(1, target.round.cur / target.round.total);
    }
    target.progressUpdatedAt = now;
    if (prevCur !== undefined && nextCur !== prevCur && patch.sub === undefined) {
      target.sub = undefined;
    }
  }
  if (typeof patch.eta === 'number') {
    target.eta = patch.eta;
    target.rbManaged = true;
    if (target.status === 'running' && (patch.progress !== undefined || patch.round !== undefined)) {
      const p =
        target.progress ?? (target.round && target.round.total > 0 ? target.round.cur / target.round.total : null);
      target.rate = updateRateAndEstimateEta(target.rate, p, target.startedAt, now, 2).rate;
    }
  } else if (
    target.status === 'running' &&
    (patch.progress !== undefined || patch.round !== undefined)
  ) {
    const p =
      target.progress ?? (target.round && target.round.total > 0 ? target.round.cur / target.round.total : null);
    const { rate, eta: emaEta } = updateRateAndEstimateEta(target.rate, p, target.startedAt, now, 2);
    target.rate = rate;
    if (emaEta !== undefined) target.eta = emaEta;
  }
  if (patch.sub !== undefined) {
    target.sub = parseStageSub(patch.sub, target.sub, now);
    target.rbManaged = true;
    closeStaleFoldedChildren(target, target.sub?.label, now);
  } else if (typeof patch.metric === 'string') {
    extractMetricSub(target, patch.metric, now);
  }
  if (
    patch.eta === undefined &&
    target.status === 'running' &&
    target.sub?.eta != null &&
    target.sub.eta > 0 &&
    target.eta != null &&
    target.eta > 0 &&
    target.eta < target.sub.eta
  ) {
    target.eta = target.sub.eta;
  }
  if (Array.isArray(patch.children)) {
    target.children = patch.children as StageChild[];
  } else if (
    target.round &&
    target.round.total <= 30 &&
    (target.round.unit === 'Epoch' || target.round.unit === 'Round')
  ) {
    buildRoundChildren(target);
  }
}

function applyTransferTelemetry(
  task: TaskRecord,
  opts: {
    progress: number;
    doneGB?: number;
    totalGB?: number;
    speedMBs?: number;
    etaSec?: number;
  },
  now: number,
): void {
  if (opts.doneGB != null || opts.speedMBs != null) {
    if (task.source === 'transfer' || !task.resources || task.resources.kind === 'transfer') {
      const xfer = ensureTransferResource(task);
      if (opts.doneGB != null) {
        xfer.done = Math.round(opts.doneGB * 10000) / 10000;
      }
      const effectiveTotalGB =
        opts.totalGB && opts.totalGB > 0
          ? opts.totalGB
          : opts.doneGB != null && opts.progress > 0.001
            ? opts.doneGB / opts.progress
            : undefined;
      if (effectiveTotalGB) {
        xfer.total = Math.round(effectiveTotalGB * 10000) / 10000;
      }
      if (opts.speedMBs != null && Number.isFinite(opts.speedMBs)) {
        xfer.speed = Math.round(opts.speedMBs * 10) / 10;
        xfer.peak = Math.max(xfer.peak, xfer.speed);
        xfer.history.push(xfer.speed);
        if (xfer.history.length > HISTORY_CAP) xfer.history.shift();
        const sum = xfer.history.reduce((a, b) => a + b, 0);
        xfer.avg = Math.round((sum / xfer.history.length) * 10) / 10;
        upsertKpi(task, { key: 'speed', label: '当前速率', value: `${xfer.speed.toFixed(1)} MB/s` });
        upsertKpi(task, {
          key: 'avg',
          label: '平均速率',
          value: `${xfer.avg.toFixed(1)} MB/s`,
          delta: `峰值 ${xfer.peak.toFixed(1)}`,
        });
      }
    }
  }

  const p = clamp01(opts.progress);
  const st = activeStage(task);
  const rateRes = updateRateAndEstimateEta(
    st ? st.rate : task.rate,
    p,
    st?.startedAt || task.startedAt || task.createdAt,
    now,
    1,
  );
  if (st) st.rate = rateRes.rate;
  else task.rate = rateRes.rate;
  const etaSec = opts.etaSec !== undefined ? opts.etaSec : p >= 1 ? 0 : rateRes.eta;

  if (st) {
    st.progress = p;
    st.progressUpdatedAt = now;
    if (etaSec !== undefined) st.eta = etaSec;
    if (opts.speedMBs != null && opts.speedMBs > 0) {
      st.metric = `${opts.speedMBs.toFixed(1)} MB/s`;
    }
  }

  if (task.stagePlan !== 'declared' || task.stages.length <= 1) {
    if (task.source === 'transfer' || task.stages.length === 0) {
      task.progress =
        opts.totalGB && opts.totalGB > 0 && opts.doneGB != null ? clamp01(opts.doneGB / opts.totalGB) : p;
      task.progressUpdatedAt = now;
      if (etaSec !== undefined) {
        task.eta = etaSec;
      }
    } else {
      recalcTaskProgress(task, now);
      recalcTaskEta(task, now);
    }
  } else {
    recalcTaskProgress(task, now);
    recalcTaskEta(task, now);
  }
  task.updatedAt = now;
}

export class LineTelemetryParser {
  private traceBuffer: string[] = [];
  private inTraceback = false;
  private colabUploadCount = 0;
  private watchCache = new Map<string, RegExp | null>();

  private getCompiledWatchRegex(pattern: string): RegExp | null {
    if (this.watchCache.has(pattern)) {
      return this.watchCache.get(pattern) ?? null;
    }
    let compiled: RegExp | null = null;
    try {
      compiled = new RegExp(pattern, 'i');
    } catch {
      compiled = null;
    }
    this.watchCache.set(pattern, compiled);
    return compiled;
  }

  private matchWatchRules(task: TaskRecord, trimmed: string, now: number): boolean {
    const rules = task.watchRules;
    if (!rules || !rules.length) return false;

    for (const rule of rules) {
      const re = this.getCompiledWatchRegex(rule.regex);
      if (!re) continue;
      const m = re.exec(trimmed);
      if (!m) continue;

      const mode = rule.mode || 'auto';
      let roundObj: StageRound | undefined;
      let progress: number | null = null;
      const unit = rule.unit || 'Step';

      const g = m.groups;
      const rawCur = g?.cur ?? (mode !== 'pct' && m[2] !== undefined ? m[1] : undefined);
      const rawTotal = g?.total ?? (mode !== 'pct' && m[2] !== undefined ? m[2] : undefined);
      if (rawCur !== undefined && rawTotal !== undefined) {
        const cur = Number(rawCur);
        const total = Number(rawTotal);
        if (Number.isFinite(cur) && Number.isFinite(total) && total > 0 && cur >= 0 && cur <= total) {
          roundObj = { cur, total, unit };
          progress = clamp01(cur / total);
        }
      }

      if (progress === null && mode !== 'ratio') {
        const rawPct = g?.pct ?? (m[2] === undefined ? m[1] : undefined);
        if (rawPct !== undefined) {
          const pct = Number(rawPct);
          if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
            progress = clamp01(pct / 100);
          }
        }
      }

      if (progress === null) continue;

      if (task.stages.length === 0) {
        ensureObservedExecStage(task, now);
      }
      const st = activeStage(task);
      const target = rule.target || 'auto';
      const useSub =
        Boolean(st) &&
        (target === 'sub' ||
          (target === 'auto' &&
            Boolean(st?.rbManaged || (st?.round && st.round.unit.toLowerCase() !== unit.toLowerCase()))));

      if (useSub && st) {
        if (roundObj) {
          updateStageSub(st, roundObj, progress, undefined, now);
        } else {
          const prev = st.sub;
          const samePct = Boolean(
            prev && !prev.round && prev.label === unit && progress >= (prev.progress ?? 0),
          );
          const startedAt = samePct && prev?.startedAt ? prev.startedAt : now;
          const { rate, eta } = updateRateAndEstimateEta(
            samePct ? prev?.rate : undefined,
            progress,
            startedAt,
            now,
            1,
          );
          st.sub = {
            label: unit,
            progress,
            eta,
            startedAt,
            progressUpdatedAt: now,
            rate,
          };
        }
        st.progressUpdatedAt = now;
        if (g?.metric) st.metric = g.metric.trim();
        if (task.progress == null) {
          recalcTaskProgress(task, now);
        } else {
          task.progressUpdatedAt = now;
        }
        recalcTaskEta(task, now);
      } else if (st) {
        if (roundObj) st.round = roundObj;
        st.progress = progress;
        st.progressUpdatedAt = now;
        if (g?.metric) st.metric = g.metric.trim();
        const { rate, eta } = updateRateAndEstimateEta(st.rate, progress, st.startedAt, now, 1);
        st.rate = rate;
        st.eta = eta;
        recalcTaskProgress(task, now);
        recalcTaskEta(task, now);
      } else {
        task.progress = progress;
        task.progressUpdatedAt = now;
        const { rate, eta } = updateRateAndEstimateEta(
          task.rate,
          progress,
          task.startedAt || task.createdAt,
          now,
          1,
        );
        task.rate = rate;
        if (eta !== undefined) {
          task.eta = eta;
        }
      }

      task.updatedAt = now;
      return true;
    }

    return false;
  }

  parseLine(task: TaskRecord, rawLine: string, now = Date.now()): ParseResult {
    const line = stripAnsi(rawLine).replace(/\r$/, '').trimEnd();
    if (!line.trim()) return { changed: false };
    const trimmed = line.trim();

    // 1. Explicit @@RB JSON or compact single-line protocol
    if (trimmed.startsWith('@@RB ')) {
      const body = trimmed.slice(5).trim();
      if (body.startsWith('{')) {
        try {
          const obj = JSON.parse(body) as Record<string, unknown>;
          return applyRbPayload(task, obj, now);
        } catch {
          // fall through to normal log if invalid JSON
        }
      } else {
        const compact = parseCompactRbLine(task, body, now);
        if (compact) return compact;
      }
    }

    // 2. ::rb-highlight:: alias
    if (trimmed.startsWith('::rb-highlight::')) {
      const text = trimmed.slice('::rb-highlight::'.length).trim();
      if (text) {
        pushHighlight(task, 'INFO', text, now);
        pushLogLine(task, 'info', line, now);
        task.updatedAt = now;
        return { changed: true };
      }
    }

    const level = inferLogLevel(trimmed);
    pushLogLine(task, level, trimmed, now);
    let changed = true;

    // 3. Python Traceback capture
    if (trimmed.startsWith('Traceback (most recent call last):')) {
      this.inTraceback = true;
      this.traceBuffer = [trimmed];
    } else if (this.inTraceback) {
      this.traceBuffer.push(trimmed);
      if (this.traceBuffer.length > 24) this.traceBuffer.shift();
      if (/^[A-Za-z_][A-Za-z0-9_.]*(Error|Exception):/.test(trimmed)) {
        this.inTraceback = false;
        const failIdx = Math.max(
          0,
          task.stages.findIndex((s) => s.status === 'running' || s.status === 'failed'),
        );
        task.error = {
          code: 1,
          stageIdx: failIdx,
          short: trimmed.slice(0, 120),
          trace: [...this.traceBuffer],
          hot: [Math.max(0, this.traceBuffer.length - 2), this.traceBuffer.length - 1],
        };
        pushHighlight(task, 'ERROR', trimmed, now);
      }
    }

    // 4. Colab usage balance line (e.g. "Compute units balance: 84.20" / "84.2 CU")
    const cuMatch = trimmed.match(/(?:compute\s*units?(?:\s*balance)?|balance|余额)\s*[:=]\s*(\d+(?:\.\d+)?)/i);
    if (cuMatch) {
      const cu = parseFloat(cuMatch[1]);
      if (Number.isFinite(cu)) {
        if (task.resources && task.resources.kind === 'gpu') {
          task.resources.cu = cu;
        }
        task.updatedAt = now;
        return { changed: true, cuUpdate: { cu, raw: trimmed } };
      }
    }

    // 5. Native transfer progress parsers (rclone, rsync, curl, wget, scp)
    // 5a. rclone Transferred progress line
    // Matches both: "Transferred: 8.20 GiB / 12.80 GiB, 64%, 52.4 MiB/s, ETA 1m32s"
    // and "--stats-one-line": "8.200 GiB / 12.800 GiB, 64%, 52.400 MiB/s, ETA 1m32s"
    const rcloneMatch = trimmed.match(
      /(?:Transferred:\s*)?(\d+(?:\.\d+)?)\s*([KMGT]?i?B)\s*\/\s*(\d+(?:\.\d+)?)\s*([KMGT]?i?B),\s*(\d+)%,\s*(\d+(?:\.\d+)?)\s*([KMGT]?i?B\/s)(?:,\s*ETA\s*([^\s,]+))?/i,
    );
    if (rcloneMatch) {
      const doneGB = parseSizeToGB(rcloneMatch[1], rcloneMatch[2]);
      const totalGB = parseSizeToGB(rcloneMatch[3], rcloneMatch[4]);
      const p = clamp01(Number(rcloneMatch[5]) / 100);
      const speedMBs = parseSpeedToMBs(rcloneMatch[6], rcloneMatch[7]);
      const etaSec = rcloneMatch[8] ? parseEtaToSec(rcloneMatch[8]) : 0;
      applyTransferTelemetry(task, { progress: p, doneGB, totalGB, speedMBs, etaSec }, now);
      return { changed: true };
    }

    // 5b. rsync --info=progress2 / --progress
    // e.g. "1,234,567,890  64%   52.40MB/s    0:01:32" or "820.50M  64%   52.40MB/s    0:01:32 (xfr#1, to-chk=0/1)"
    const rsyncMatch = trimmed.match(
      /^([\d,]+(?:\.\d+)?)([KMGT]?i?B?)?\s+(\d{1,3})%\s+(\d+(?:\.\d+)?)\s*([KMGT]?i?B\/s)\s+(\d+:\d{2}:\d{2})(?:\s+\(.*\))?$/i,
    );
    if (rsyncMatch) {
      const doneGB = parseSizeToGB(rsyncMatch[1], rsyncMatch[2] || 'B');
      const pct = Number(rsyncMatch[3]);
      const p = clamp01(pct / 100);
      const speedMBs = parseSpeedToMBs(rsyncMatch[4], rsyncMatch[5]);
      const etaSec = pct >= 100 ? 0 : parseEtaToSec(rsyncMatch[6]);
      const totalGB = pct >= 100 ? doneGB : undefined;
      applyTransferTelemetry(task, { progress: p, doneGB, totalGB, speedMBs, etaSec }, now);
      return { changed: true };
    }

    // 5c. curl tabular progress meter (12 columns) & curl -# bar
    const curlTableMatch = trimmed.match(
      /^(\d{1,3})\s+([0-9.]+)([kMGT]?)\s+(\d{1,3})\s+([0-9.]+)([kMGT]?)\s+(\d{1,3})\s+([0-9.]+)([kMGT]?)\s+([0-9.]+)([kMGT]?)\s+([0-9.]+)([kMGT]?)\s+(?:\d+:\d{2}:\d{2}|--:--:--)\s+(?:\d+:\d{2}:\d{2}|--:--:--)\s+(\d+:\d{2}:\d{2}|--:--:--)\s+([0-9.]+)([kMGT]?)$/,
    );
    if (curlTableMatch) {
      const p = clamp01(Number(curlTableMatch[1]) / 100);
      const totalGB = parseSizeToGB(curlTableMatch[2], curlTableMatch[3]);
      const isUpload = Number(curlTableMatch[7]) > Number(curlTableMatch[4]);
      const doneGB = isUpload
        ? parseSizeToGB(curlTableMatch[8], curlTableMatch[9])
        : parseSizeToGB(curlTableMatch[5], curlTableMatch[6]);
      const curSpeed = parseSpeedToMBs(curlTableMatch[15], curlTableMatch[16]);
      const avgSpeed = isUpload
        ? parseSpeedToMBs(curlTableMatch[12], curlTableMatch[13])
        : parseSpeedToMBs(curlTableMatch[10], curlTableMatch[11]);
      const speedMBs = curSpeed > 0 ? curSpeed : avgSpeed;
      const etaSec = curlTableMatch[14].includes('-') ? 0 : parseEtaToSec(curlTableMatch[14]);
      applyTransferTelemetry(task, { progress: p, doneGB, totalGB, speedMBs, etaSec }, now);
      return { changed: true };
    }

    const curlBarMatch = trimmed.match(/^#+[\s#O=-]*(\d{1,3}(?:\.\d+)?)%$/);
    if (curlBarMatch) {
      applyTransferTelemetry(task, { progress: clamp01(Number(curlBarMatch[1]) / 100) }, now);
      return { changed: true };
    }

    // 5d. wget --progress=bar and --progress=dot
    const wgetBarMatch = trimmed.match(
      /(\d{1,3})%\[[=>\s-]+\]\s*([\d,]+(?:\.\d+)?)([KMGT]?i?B?)\s+(\d+(?:\.\d+)?)\s*([KMGT]?i?B\/s)(?:\s+(?:eta\s+([0-9hms.\s]+)|in\s+[0-9hms.\s]+))?$/i,
    );
    if (wgetBarMatch) {
      const pct = Number(wgetBarMatch[1]);
      const p = clamp01(pct / 100);
      const doneGB = parseSizeToGB(wgetBarMatch[2], wgetBarMatch[3] || 'B');
      const totalGB = pct >= 100 ? doneGB : undefined;
      const speedMBs = parseSpeedToMBs(wgetBarMatch[4], wgetBarMatch[5]);
      const etaSec = pct >= 100 ? 0 : wgetBarMatch[6] ? parseEtaToSec(wgetBarMatch[6]) : undefined;
      applyTransferTelemetry(task, { progress: p, doneGB, totalGB, speedMBs, etaSec }, now);
      return { changed: true };
    }

    const wgetDotMatch = trimmed.match(
      /^(\d+)([KMGT])\s+(?:\.{1,10}\s*){1,5}\s+(\d{1,3})%\s+(\d+(?:\.\d+)?)([KMGT]?)(?:\s+((?:[0-9.]+[dhms])+)|=(?:[0-9.]+[dhms])+)?$/i,
    );
    if (wgetDotMatch) {
      const pct = Number(wgetDotMatch[3]);
      const p = clamp01(pct / 100);
      const doneGB = parseSizeToGB(wgetDotMatch[1], wgetDotMatch[2]);
      const totalGB = pct >= 100 ? doneGB : undefined;
      const speedMBs = parseSpeedToMBs(wgetDotMatch[4], wgetDotMatch[5]);
      const etaSec = pct >= 100 ? 0 : wgetDotMatch[6] ? parseEtaToSec(wgetDotMatch[6]) : undefined;
      applyTransferTelemetry(task, { progress: p, doneGB, totalGB, speedMBs, etaSec }, now);
      return { changed: true };
    }

    // 5e. scp progress line
    // e.g. "data.tar.gz   64%  820MB  52.4MB/s   01:32 ETA" or "100% 1280MB 55.1MB/s 00:23"
    const scpMatch = trimmed.match(
      /\s(\d{1,3})%\s+(\d+(?:\.\d+)?)([KMGT]?i?B)\s+(\d+(?:\.\d+)?)\s*([KMGT]?i?B\/s)\s+(\d+:\d{2}(?::\d{2})?)(?:\s+(ETA))?$/i,
    );
    if (scpMatch) {
      const pct = Number(scpMatch[1]);
      const p = clamp01(pct / 100);
      const doneGB = parseSizeToGB(scpMatch[2], scpMatch[3]);
      const totalGB = pct >= 100 ? doneGB : undefined;
      const speedMBs = parseSpeedToMBs(scpMatch[4], scpMatch[5]);
      const etaSec = scpMatch[7] ? parseEtaToSec(scpMatch[6]) : 0;
      applyTransferTelemetry(task, { progress: p, doneGB, totalGB, speedMBs, etaSec }, now);
      return { changed: true };
    }

    if (/429.*rateLimitExceeded|retry \d+\/\d+/i.test(trimmed)) {
      if (task.resources && task.resources.kind === 'transfer') {
        task.resources.retries += 1;
        upsertKpi(task, {
          key: 'retries',
          label: '重试次数',
          value: String(task.resources.retries),
          tone: 'warning',
        });
      }
      pushHighlight(task, 'WARN', trimmed.slice(0, 140), now);
    }

    // 6. Colab lifecycle, GPU allocation & guarded runner telemetry (event-driven observed stages)
    const createSessionMatch = trimmed.match(/\[colab\]\s+Creating session\s+['"]?([A-Za-z0-9._-]+)['"]?/i);
    if (createSessionMatch || /\[colab\]\s+requesting runtime/i.test(trimmed)) {
      if (createSessionMatch && !task.session.includes(createSessionMatch[1])) {
        task.session = `session: ${createSessionMatch[1]}`;
      }
      observeStage(
        task,
        'colab_session',
        '创建 Colab 会话',
        '创建会话',
        now,
        createSessionMatch ? { metric: createSessionMatch[1] } : undefined,
      );
    }

    if (/\[colab\]\s+Session READY/i.test(trimmed) || /\[colab\]\s+runtime allocated/i.test(trimmed)) {
      observeStage(task, 'colab_session', '创建 Colab 会话', '创建会话', now, { markDone: true });
    }

    const colabUploadMatch = trimmed.match(/\[colab\]\s+Uploaded\s+['"]([^'"]+)['"]\s+to\s+['"]([^'"]+)['"]/i);
    if (colabUploadMatch) {
      this.colabUploadCount += 1;
      const base = colabUploadMatch[2].split(/[\\/]/).pop() || colabUploadMatch[2];
      const metric = this.colabUploadCount > 1 ? `已上传 ${this.colabUploadCount} 个文件 · ${base}` : base;
      observeStage(task, 'colab_upload', '上传文件到 Colab', '上传文件', now, { metric });
    }

    const gpuModelMatch = trimmed.match(
      /(NVIDIA\s+(?:A100|A800|H100|V100|L4|T4|P100)[^\s,·|]*|Tesla\s+T4|A100-SXM4-\d+GB)/i,
    );
    if (gpuModelMatch) {
      const model = gpuModelMatch[1];
      const shortMatch = model.match(/(A100|A800|H100|V100|L4|T4)/i);
      const vramGuess = /80G/i.test(model) ? 80 : /40G/i.test(model) ? 40 : /L4/i.test(model) ? 24 : 16;
      const gpu = ensureGpuResource(task, {
        model,
        short: shortMatch ? `${shortMatch[1].toUpperCase()} ${vramGuess}G` : model.slice(0, 10),
        vramTotal: vramGuess,
      });
      gpu.model = model;
      if (shortMatch) gpu.short = `${shortMatch[1].toUpperCase()} ${vramGuess}G`;
      pushHighlight(task, 'INFO', `已分配显卡 · ${model}`, now);
    }

    // [RECOVERY] colab exec exited ... Switching to non-blocking Drive/session watch mode
    if (trimmed.includes('[RECOVERY]') && /watch mode/i.test(trimmed)) {
      task.status = 'reconnecting';
      const gpu = ensureGpuResource(task);
      gpu.channel = 'drive';
      gpu.heartbeatAt = now;
      gpu.heartbeatAgo = 0;
      pushHighlight(task, 'WARN', 'WebSocket 断开，已切换至 Drive 心跳监控模式', now);
    }

    // [WATCH] session=active, elapsed=120.5s, child_alive=True, gpu=87% (24500/40960MB), log_bytes=12345
    const watchMatch = trimmed.match(
      /\[WATCH\].*?gpu=(\d+)%\s*\((\d+)\/(\d+)MB\)/i,
    );
    if (watchMatch) {
      const gpu = ensureGpuResource(task);
      gpu.channel = 'drive';
      gpu.heartbeatAt = now;
      gpu.heartbeatAgo = 0;
      gpu.util = Number(watchMatch[1]);
      gpu.vramUsed = Math.round((Number(watchMatch[2]) / 1024) * 10) / 10;
      gpu.vramTotal = Math.round((Number(watchMatch[3]) / 1024) * 10) / 10;
      const elapsedM = trimmed.match(/\belapsed=([\d.]+)s/i);
      if (elapsedM) {
        task.elapsed = Math.round(parseFloat(elapsedM[1]));
      }
      if (task.status === 'reconnecting') {
        gpu.channel = 'drive';
      }
    }

    if (/Starting synchronous `colab exec`|Starting synchronous colab exec/i.test(trimmed)) {
      task.status = 'running';
      const gpu = ensureGpuResource(task);
      gpu.channel = 'stream';
      observeStage(task, 'colab_boot', '初始化远端环境', '初始化环境', now, { metric: '连接远端内核…' });
    }

    if (/Loaded job config overrides|Enforced 0600 permissions/i.test(trimmed)) {
      observeStage(task, 'colab_boot', '初始化远端环境', '初始化环境', now, { metric: '加载任务配置…' });
    }
    if (/rclone not found; attempting apt-get installation|Downloading rclone from/i.test(trimmed)) {
      observeStage(task, 'install_rclone', '安装 rclone', '安装 rclone', now, { metric: '安装中…' });
    }
    if (/Installed rclone/i.test(trimmed)) {
      observeStage(task, 'install_rclone', '安装 rclone', '安装 rclone', now, { metric: '安装完成', markDone: true });
    }
    if (/Pulling Drive data/i.test(trimmed)) {
      observeStage(task, 'pull_data', '拉取 Drive 数据', '拉取数据', now);
      pushHighlight(task, 'INFO', trimmed.replace(/^\[[^\]]+\]\s*/, ''), now);
    }
    if (/Extracted archive/i.test(trimmed)) {
      observeStage(task, 'extract_code', '解压代码归档', '解压代码', now, { markDone: true });
    }
    if (/Launching command in\s+/i.test(trimmed)) {
      observeStage(task, 'exec_job', '执行实验 / 训练', '执行训练', now);
    }
    if (/Uploading output_dir ->/i.test(trimmed)) {
      observeStage(task, 'upload_result', '回传结果到 Drive', '回传结果', now);
      pushHighlight(task, 'INFO', '正在回传结果到 Google Drive…', now);
    }
    if (/Verified Drive upload succeeded/i.test(trimmed)) {
      observeStage(task, 'upload_result', '回传结果到 Drive', '回传结果', now, { metric: '校验通过', markDone: true });
      pushHighlight(task, 'DONE', '结果已上传并校验完成 (UPLOAD_COMPLETE.json)', now);
    }
    if (/Calling google\.colab\.runtime\.unassign/i.test(trimmed)) {
      observeStage(task, 'unassign_runtime', '释放 Colab Runtime', '释放 GPU', now);
      pushHighlight(task, 'INFO', '正在释放 Colab Runtime 停止计费', now);
    }

    if (this.matchWatchRules(task, trimmed, now)) {
      return { changed: true };
    }

    // 7. Generic semantic iteration progress: e.g. "Epoch 6/10", "Trial 3/8", "Model 2/6", "Fold 1/5"
    const iterParsed = matchSemanticIter(trimmed);
    if (iterParsed) {
      ensureObservedExecStage(task, now);
      const { unit, cur, total } = iterParsed;
      const st = activeStage(task);
      if (st) {
        const roundObj: StageRound = { cur, total, unit };
        if (st.round && st.round.unit.toLowerCase() !== unit.toLowerCase()) {
          // Nested inner loop (e.g., Epoch inside Trial): route to st.sub without clobbering outer Trial progress/ETA
          updateStageSub(st, roundObj, clamp01(cur / total), undefined, now);
          st.progressUpdatedAt = now;
          task.progressUpdatedAt = now;
          recalcTaskEta(task, now);
        } else if (!st.rbManaged) {
          st.round = roundObj;
          st.progress = clamp01(cur / total);
          st.progressUpdatedAt = now;
          if (total <= 30 && (unit === 'Epoch' || unit === 'Round')) {
            buildRoundChildren(st);
          }
          recalcTaskProgress(task, now);
          const { rate, eta } = updateRateAndEstimateEta(st.rate, st.progress, st.startedAt, now, 1);
          st.rate = rate;
          if (eta !== undefined) {
            st.eta = eta;
          }
          recalcTaskEta(task, now);
        }
      }
    }

    // 8. tqdm-style percentage: " 64%|██████    | 640/1000 [01:12<00:40, 8.85it/s]"
    const tqdmMatch = trimmed.match(/(\d{1,3})%\|[^|]*\|\s*(\d+)\/(\d+)\s*\[([^<\]]+)<([^,\]]+)/);
    if (tqdmMatch) {
      ensureObservedExecStage(task, now);
      const p = clamp01(Number(tqdmMatch[1]) / 100);
      const etaSec = parseEtaToSec(tqdmMatch[5]);
      const st = activeStage(task);
      if (st) {
        const stepRound: StageRound = { cur: Number(tqdmMatch[2]), total: Number(tqdmMatch[3]), unit: 'Step' };
        if (st.round && st.round.unit !== 'Step') {
          updateStageSub(st, stepRound, p, etaSec, now);
          st.progressUpdatedAt = now;
          task.progressUpdatedAt = now;
          recalcTaskEta(task, now);
        } else if (!st.rbManaged) {
          st.progress = p;
          st.progressUpdatedAt = now;
          st.rate = updateRateAndEstimateEta(st.rate, p, st.startedAt, now, 1).rate;
          st.eta = etaSec;
          if (!st.round) {
            st.round = stepRound;
          } else {
            st.round.cur = stepRound.cur;
            st.round.total = stepRound.total;
          }
          recalcTaskProgress(task, now);
          recalcTaskEta(task, now);
        }
      }
      if (task.stages.length === 0) {
        task.progress = p;
        task.progressUpdatedAt = now;
        task.rate = updateRateAndEstimateEta(task.rate, p, task.startedAt || task.createdAt, now, 1).rate;
        task.eta = etaSec;
      }
    }

    // 9. Generic ML KPIs (loss=0.214, val_acc=93.6%, eval_loss=0.312, lr=3e-4)
    const lossM = trimmed.match(/(?:'loss'|\bloss)\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (lossM) {
      ensureObservedExecStage(task, now);
      const v = Number(lossM[1]).toFixed(3);
      upsertKpi(task, { key: 'train_loss', label: 'train_loss', short: 'loss', value: v });
      const st = activeStage(task);
      if (st && (!st.rbManaged || !st.metric)) st.metric = `loss ${v}`;
    }
    const valAccM = trimmed.match(/\bval_acc\s*[:=]\s*([0-9]+(?:\.[0-9]+)?%?)/i);
    if (valAccM) {
      ensureObservedExecStage(task, now);
      const v = valAccM[1].endsWith('%') ? valAccM[1] : `${valAccM[1]}%`;
      upsertKpi(task, { key: 'val_acc', label: 'val_acc', value: v, tone: 'success' });
    }
    const evalLossM = trimmed.match(/(?:'eval_loss'|\beval_loss)\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (evalLossM) {
      upsertKpi(task, {
        key: 'eval_loss',
        label: 'eval_loss',
        value: Number(evalLossM[1]).toFixed(3),
      });
    }
    if (/new best/i.test(trimmed)) {
      pushHighlight(task, 'BEST', trimmed.slice(0, 140), now);
    }

    task.updatedAt = now;
    return { changed };
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
