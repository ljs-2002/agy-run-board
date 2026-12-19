import {
  App,
  McpUiHostContext,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  DEFAULT_SETTINGS,
  LOG_CAP,
  MetaSeg,
  RunBoardSettings,
  StageRound,
  StorageStats,
  TaskKpi,
  TaskRecord,
  TaskSource,
  TaskStage,
  TaskStatus,
  Tone,
} from '../shared/types.js';

const ICONS: Record<string, string> = {
  search: '<circle cx="11" cy="11" r="7.5"/><path d="m20.5 20.5-4.2-4.2"/>',
  settings:
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  eraser:
    '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6M14 11v6"/>',
  arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronsUpDown: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  copy: '<rect width="13" height="13" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
  alert:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  inbox:
    '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  database:
    '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  folder:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  lightbulb:
    '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
};

const icon = (name: string, size = 14, cls = '') =>
  `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

const LOGO = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x=".5" y=".5" width="17" height="17" rx="4.5" fill="currentColor" opacity=".14"/><rect x="4" y="5" width="10" height="2" rx="1" fill="currentColor"/><rect x="4" y="8.25" width="6" height="2" rx="1" fill="currentColor" opacity=".75"/><rect x="4" y="11.5" width="8" height="2" rx="1" fill="currentColor" opacity=".5"/></svg>`;

const SOURCE: Record<TaskSource, string> = {
  colab: 'Colab',
  transfer: '传输',
  ssh: 'SSH',
  build: '构建',
  script: '脚本',
};

const STATUS: Record<TaskStatus, { label: string; tone: Tone }> = {
  running: { label: '运行中', tone: 'info' },
  reconnecting: { label: '重连中', tone: 'warning' },
  done: { label: '已完成', tone: 'success' },
  failed: { label: '失败', tone: 'danger' },
  queued: { label: '排队中', tone: 'neutral' },
};

const STAGE_WORD: Record<string, string> = {
  done: '已完成',
  running: '运行中',
  pending: '待执行',
  failed: '失败',
  skipped: '已跳过',
};

const TAG_TONE: Record<string, Tone> = {
  BEST: 'success',
  DONE: 'success',
  EVAL: 'info',
  INFO: 'neutral',
  WARN: 'warning',
  ERROR: 'danger',
};

const PAGE_SIZE = 8;

const isActive = (t: TaskRecord) => t.status === 'running' || t.status === 'reconnecting';
const FILTERS: { id: 'all' | 'running' | 'done' | 'failed'; label: string; test: (t: TaskRecord) => boolean }[] = [
  { id: 'all', label: '全部', test: () => true },
  { id: 'running', label: '运行中', test: isActive },
  { id: 'done', label: '已完成', test: (t) => t.status === 'done' },
  { id: 'failed', label: '失败', test: (t) => t.status === 'failed' },
];

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const pad = (n: number) => String(n).padStart(2, '0');
const pct = (p: number | null | undefined) => `${Math.round(clamp(p ?? 0, 0, 1) * 100)}%`;
const fmt1 = (n: number) => (Math.round((n || 0) * 10) / 10).toFixed(1);
function fmtTransferGB(gb: number): string {
  if (!gb || gb <= 0) return '0 MB';
  if (gb < 1) {
    const mb = gb * 1024;
    return mb >= 10 ? `${Math.round(mb)} MB` : `${fmt1(mb)} MB`;
  }
  return `${fmt1(gb)} GB`;
}

function fmtDur(sec: number | null | undefined): string {
  sec = Math.max(0, Math.round(sec || 0));
  if (sec < 60) return `${sec}s`;
  if (sec < 600) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s ? `${m}m ${pad(s)}s` : `${m}m`;
  }
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${h}h ${pad(m)}m`;
}
const fmtEta = (s: number | undefined) => (s && s > 0 ? fmtDur(s) : '即将完成');

function fmtAgo(ts: number): string {
  const d = Math.max(0, (Date.now() - ts) / 1000);
  if (d < 45) return '刚刚';
  if (d < 3600) return `${Math.round(d / 60)} 分钟前`;
  if (d < 86400) return `${Math.round(d / 3600)} 小时前`;
  return `${Math.round(d / 86400)} 天前`;
}

const fmtClock = (ts: number) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const fmtDateTime = (ts: number) => {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtKB = (kb: number) => (kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`);

const isIterUnit = (u: string) => u === 'Epoch' || u === 'Round';
function fmtRound(r: StageRound | undefined): string {
  if (!r) return '';
  return isIterUnit(r.unit) ? `${r.unit} ${r.cur}/${r.total}` : `${r.cur.toLocaleString()}/${r.total.toLocaleString()} ${r.unit}`;
}
function roundText(st: TaskStage): string {
  return fmtRound(st.round);
}

interface UiState {
  tasks: TaskRecord[];
  filter: 'all' | 'running' | 'done' | 'failed';
  query: string;
  selectedId: string | null;
  view: 'list' | 'detail';
  layout: 'narrow' | 'wide';
  visibleCount: number;
  expanded: Record<string, Set<number>>;
  sessionOpen: boolean;
  logFilter: string;
  autoScroll: boolean;
  autoScrollLockedOff: boolean;
  settingsOpen: boolean;
  settings: RunBoardSettings;
  storage: StorageStats;
  toast: { id: number; msg: string; undo?: () => void } | null;
  listScroll: number;
  restoreListScroll: boolean;
  lastSyncTs: number;
  loading: boolean;
}

const state: UiState = {
  tasks: [],
  filter: 'all',
  query: '',
  selectedId: null,
  view: 'list',
  layout: 'narrow',
  visibleCount: PAGE_SIZE,
  expanded: {},
  sessionOpen: false,
  logFilter: '',
  autoScroll: true,
  autoScrollLockedOff: false,
  settingsOpen: false,
  settings: structuredClone(DEFAULT_SETTINGS),
  storage: { totalKB: 0, taskCount: 0, logsKB: 0, stagesKB: 0, metaKB: 0, doneUnpinnedCount: 0 },
  toast: null,
  listScroll: 0,
  restoreListScroll: false,
  lastSyncTs: Date.now(),
  loading: true,
};

const getTask = (id: string | null) => (id ? state.tasks.find((t) => t.id === id) : undefined);

function displayElapsed(t: TaskRecord): number {
  if (!isActive(t)) return t.elapsed || 0;
  const delta = Math.max(0, Math.floor((Date.now() - state.lastSyncTs) / 1000));
  return (t.elapsed || 0) + Math.min(delta, 5);
}

function sortTasks(arr: TaskRecord[]): TaskRecord[] {
  const rank = (t: TaskRecord) => (t.pinned ? 0 : isActive(t) ? 1 : 2);
  return [...arr].sort(
    (a, b) => rank(a) - rank(b) || (rank(a) < 2 ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt),
  );
}

function getFilteredTasks(): TaskRecord[] {
  const f = FILTERS.find((x) => x.id === state.filter) || FILTERS[0];
  const q = state.query.trim().toLowerCase();
  return sortTasks(
    state.tasks.filter(
      (t) =>
        f.test(t) &&
        (!q ||
          t.title.toLowerCase().includes(q) ||
          (SOURCE[t.source] || '').toLowerCase().includes(q) ||
          t.source.includes(q) ||
          (t.session || '').toLowerCase().includes(q)),
    ),
  );
}

const toneOf = (t: TaskRecord): Tone => STATUS[t.status]?.tone || 'neutral';
function pill(t: TaskRecord): string {
  const s = STATUS[t.status] || STATUS.queued;
  const dot = t.status === 'running' ? 'pulse' : t.status === 'reconnecting' ? 'blink' : '';
  return `<span class="pill t-${s.tone}"><span class="dot ${dot}"></span>${s.label}</span>`;
}
function bar(p: number | null | undefined, tone: Tone, cls = ''): string {
  const indet = p == null;
  return `<div class="bar ${cls} ${indet ? 'indet' : ''} t-${tone}"><i style="--p:${indet ? 0 : (clamp(p, 0, 1) * 100).toFixed(2)}%"></i></div>`;
}
const runningStageIdx = (t: TaskRecord) => (t.stages || []).findIndex((s) => s.status === 'running');
const segs = (arr: MetaSeg[]) =>
  arr.map((s) => `<span class="${s.tone ? 'tx-' + s.tone : ''}">${esc(s.text)}</span>`).join('<span class="sep">·</span>');
const findKpi = (t: TaskRecord, key?: string): TaskKpi | undefined =>
  key ? (t.kpis || []).find((k) => k.key === key) : undefined;

function cardStageText(t: TaskRecord): string {
  const stages = t.stages || [];
  const n = stages.length;
  const declared = t.stagePlan === 'declared';
  if (t.status === 'queued') return '排队中 · 等待执行';
  if (n === 0) {
    if (t.status === 'done') return '执行完成';
    if (t.status === 'failed') return '执行失败';
    return '运行中';
  }
  if (t.status === 'done') return declared ? `${n}/${n} 阶段 · 全部完成` : `已完成 · ${n} 个阶段`;
  if (t.status === 'failed') {
    const i = stages.findIndex((s) => s.status === 'failed');
    if (i >= 0) {
      const prefix = declared ? `阶段 ${i + 1}/${n} · ` : '';
      return `${prefix}${stages[i].short || stages[i].name} 失败`;
    }
    return `${n} 阶段 · 执行失败`;
  }
  const i = runningStageIdx(t);
  if (i < 0) {
    const doneN = stages.filter((s) => s.status === 'done').length;
    return declared ? `${doneN}/${n} 阶段 · 运行中` : `已完成 ${doneN} 步 · 继续运行中`;
  }
  const st = stages[i];
  const prefix = declared ? `阶段 ${i + 1}/${n} · ` : '';
  const inner = st.sub?.round && (!st.round || st.sub.round.unit !== st.round.unit) ? ` · ${fmtRound(st.sub.round)}` : '';
  return `${prefix}${st.short || st.name}${st.round ? ' · ' + roundText(st) : ''}${inner}`;
}

function liveEta(
  eta: number | undefined,
  progressUpdatedAt: number | undefined,
  active: boolean,
): { eta: number; stale: boolean } {
  if (!active || !eta || eta <= 0) return { eta: 0, stale: false };
  if (!progressUpdatedAt) return { eta, stale: false };
  const silentSec = Math.max(0, (Date.now() - progressUpdatedAt) / 1000);
  if (silentSec > Math.max(90, eta * 1.5)) return { eta: 0, stale: true };
  return { eta, stale: false };
}

function cardNumText(t: TaskRecord): string {
  if (t.status === 'queued') return `<b>—</b> · ${fmtAgo(t.updatedAt)}`;
  if (t.status === 'done') return `<b>${fmtDur(t.elapsed)}</b> · ${fmtAgo(t.updatedAt)}`;
  if (t.status === 'failed') return `<b>${t.progress == null ? '—' : pct(t.progress)}</b> · ${fmtAgo(t.updatedAt)}`;
  const approx = t.status === 'reconnecting' ? '~' : '';
  const { eta: showEta } = liveEta(t.eta, t.progressUpdatedAt, true);
  if (t.progress == null) {
    const elStr = fmtDur(displayElapsed(t));
    return showEta > 0 ? `<b>${elStr}</b> · ETA ${approx}${fmtEta(showEta)}` : `<b>${elStr}</b>`;
  }
  const etaStr = showEta > 0 ? `ETA ${approx}${fmtEta(showEta)}` : fmtDur(displayElapsed(t));
  return `<b>${pct(t.progress)}</b> · ${etaStr}`;
}

function cardMetricSegs(t: TaskRecord): MetaSeg[] {
  if (t.status === 'failed' && t.error) return [{ text: t.error.short, tone: 'danger' }];
  const r = t.resources;
  if (r && r.kind === 'gpu') {
    const out: MetaSeg[] = [{ text: r.short }];
    if (t.status === 'reconnecting') out.push({ text: 'Drive 心跳接管', tone: 'warning' });
    else if (!isActive(t)) out.push({ text: t.source === 'colab' ? 'runtime 已释放' : '已结束' });
    const st = t.stages?.[runningStageIdx(t)];
    const k = findKpi(t, (st && st.kpi) || t.cardKpi || t.kpis?.[0]?.key);
    if (k) out.push({ text: `${k.short || k.label} ${k.value}` });
    return out;
  }
  if (r && r.kind === 'transfer') {
    if (t.status === 'done') {
      const seg: MetaSeg[] = [{ text: fmtTransferGB(r.total) }, { text: `avg ${fmt1(r.avg)} MB/s` }];
      if (r.transfers) seg.push({ text: `${r.transfers} 并发` });
      return seg;
    }
    const seg: MetaSeg[] = [{ text: `${fmt1(r.speed)} MB/s` }, { text: `${fmtTransferGB(r.done)} / ${fmtTransferGB(r.total)}` }];
    if (r.transfers) seg.push({ text: `${r.transfers} 并发` });
    return seg;
  }
  if (t.metaLine && t.metaLine.length) return t.metaLine;
  if (t.kpis && t.kpis.length) {
    return t.kpis.slice(0, 3).map((k) => ({ text: `${k.short || k.label} ${k.value}`, tone: k.tone }));
  }
  return [{ text: SOURCE[t.source] || t.source }, { text: t.session ? t.session.split('·')[0].trim() : fmtDur(displayElapsed(t)) }];
}

function renderTopbar(): string {
  const nRun = state.tasks.filter((t) => t.status === 'running').length;
  const nRe = state.tasks.filter((t) => t.status === 'reconnecting').length;
  return `<div class="topbar">
    <div class="brand">
      <span class="logo">${LOGO}</span><span class="brand-name">run-board</span>
      ${nRun ? `<span class="count-badge t-info"><span class="dot pulse"></span><b>${nRun}</b> 运行中</span>` : `<span class="count-badge">无运行任务</span>`}
      ${nRe ? `<span class="count-badge t-warning"><span class="dot blink"></span><b>${nRe}</b> 重连</span>` : ''}
    </div>
    <div class="top-actions">
      <button class="icon-btn" data-action="clean-done" title="清理已结束（已完成 / 失败，保留置顶）" aria-label="清理已结束">${icon('eraser', 15)}</button>
      <button class="icon-btn" data-action="open-settings" title="设置" aria-label="设置">${icon('settings', 15)}</button>
    </div>
  </div>`;
}

function renderFilterbar(): string {
  const chips = FILTERS.map((f) => {
    const n = state.tasks.filter(f.test).length;
    return `<button class="chip ${state.filter === f.id ? 'on' : ''}" data-action="filter" data-filter="${f.id}" role="tab" aria-selected="${state.filter === f.id}">${f.label}<span class="n">${n}</span></button>`;
  }).join('');
  return `<div class="filterbar" data-key="filterbar">
    <div class="chips" role="tablist">${chips}</div>
    <label class="search">${icon('search', 13)}
      <input data-input="query" type="text" placeholder="搜索任务 / 来源" value="${esc(state.query)}" aria-label="搜索任务" />
      ${state.query ? `<button class="icon-btn" data-action="clear-query" aria-label="清除">${icon('x', 11)}</button>` : ''}
    </label>
  </div>`;
}

function renderCard(t: TaskRecord): string {
  const sel = state.layout === 'wide' && t.id === state.selectedId;
  const tone = toneOf(t);
  const shimmer = t.status === 'reconnecting' ? 'shimmer' : '';
  return `<article class="card ${sel ? 'is-selected' : ''}" data-key="card-${t.id}" data-action="open" data-id="${t.id}" tabindex="0">
    <div class="c-row1">
      ${t.pinned ? icon('pin', 12, 'pin-ic') : ''}
      <span class="c-title" title="${esc(t.title)}">${esc(t.title)}</span>
      <span class="c-tags"><span class="src">${SOURCE[t.source] || t.source}</span>${pill(t)}</span>
      <span class="c-actions">
        <button class="icon-btn sm ${t.pinned ? 'on' : ''}" data-action="pin" data-id="${t.id}" title="${t.pinned ? '取消置顶' : '置顶'}" aria-label="置顶">${icon('pin', 13)}</button>
        <button class="icon-btn sm danger" data-action="delete" data-id="${t.id}" title="删除记录" aria-label="删除">${icon('trash', 13)}</button>
      </span>
    </div>
    <div class="c-bar">${bar(t.progress, tone, shimmer)}</div>
    <div class="c-row2"><span class="c-stage">${esc(cardStageText(t))}</span><span class="c-num mono">${cardNumText(t)}</span></div>
    <div class="c-row3 mono">${segs(cardMetricSegs(t))}</div>
  </article>`;
}

function renderList(): string {
  const all = getFilteredTasks();
  const shown = all.slice(0, state.visibleCount);
  const rest = all.length - shown.length;
  let body: string;
  if (!state.tasks.length && !state.loading) {
    body = `<div class="empty" data-key="empty-zero">${icon('inbox', 28)}<div>暂无后台任务记录</div>
      <div class="empty-sub">运行 <span class="mono">colab</span>、<span class="mono">rclone</span> 或长耗时命令时会自动出现在这里；脚本也可打印 <span class="mono">@@RB {...}</span> 上报阶段树与指标。</div></div>`;
  } else if (!all.length) {
    body = `<div class="empty" data-key="empty">${icon('inbox', 28)}<div>${state.loading ? '正在加载任务…' : '没有匹配的任务'}</div>
      ${state.query || state.filter !== 'all' ? `<button class="btn" data-action="reset-filter">清除筛选</button>` : ''}</div>`;
  } else {
    body = `<div class="cards" data-key="cards">${shown.map(renderCard).join('')}</div>
      <div class="list-foot" data-key="foot">${
        rest > 0
          ? `<button class="btn load-more" data-action="load-more">加载更多（剩余 ${rest} 条）</button>`
          : `<span class="list-end">已显示全部 ${all.length} 条</span>`
      }</div>`;
  }
  return renderFilterbar() + body;
}

function renderDetailHead(t: TaskRecord): string {
  const narrow = state.layout === 'narrow';
  const { eta: showEta, stale: etaStale } = liveEta(t.eta, t.progressUpdatedAt, isActive(t));
  const etaVal = isActive(t)
    ? etaStale
      ? '等待更新'
      : showEta > 0
        ? (t.status === 'reconnecting' ? '~' : '') + fmtEta(showEta)
        : '—'
    : t.status === 'queued'
      ? '等待中'
      : '—';
  const metaCells = [
    ['总耗时', fmtDur(displayElapsed(t))],
    ['预计剩余 ETA', etaVal],
    ['创建时间', fmtDateTime(t.createdAt)],
    ['最近更新', fmtAgo(t.updatedAt)],
  ];
  return `<div class="d-head" data-key="d-head">
    ${narrow ? `<div><button class="back-btn" data-action="back">${icon('arrowLeft', 14)}<span>返回列表</span></button></div>` : ''}
    <div class="d-title-row">
      <h2 class="d-title">${t.pinned ? icon('pin', 13, 'pin-ic') : ''}<span>${esc(t.title)}</span></h2>
      <div class="d-actions">
        <button class="icon-btn ${t.pinned ? 'on' : ''}" data-action="pin" data-id="${t.id}" title="${t.pinned ? '取消置顶' : '置顶'}" aria-label="置顶">${icon('pin', 15)}</button>
        <button class="icon-btn danger" data-action="delete" data-id="${t.id}" title="归档并删除记录" aria-label="删除">${icon('trash', 15)}</button>
      </div>
    </div>
    <div class="d-tags"><span class="src">${SOURCE[t.source] || t.source}</span>${pill(t)}<span class="d-id mono">${esc(t.id)}</span></div>
    <div class="d-progress">${bar(t.progress, toneOf(t), 'lg ' + (t.status === 'reconnecting' ? 'shimmer' : ''))}<span class="mono">${t.progress == null ? '—' : pct(t.progress)}</span></div>
    <div class="d-meta">${metaCells.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>
    ${
      t.session || t.command
        ? `<div class="d-session ${state.sessionOpen ? 'open' : ''}" data-action="toggle-session" title="${state.sessionOpen ? '收起命令' : '展开完整命令'}">
      ${icon('chevronRight', 12)}<code>${esc(t.session || t.command)}</code>
    </div>
    ${state.sessionOpen && t.command ? `<pre class="d-cmd" data-key="cmd"><span class="tx3">$ </span>${esc(t.command)}</pre>` : ''}`
        : ''
    }
  </div>`;
}

function renderCallout(t: TaskRecord): string {
  if (t.status === 'failed' && t.error) {
    const e = t.error;
    const st = t.stages?.[e.stageIdx];
    const stLabel = st ? `阶段 ${e.stageIdx + 1}/${t.stages.length}「${esc(st.name)}」· ` : '';
    const trace = e.trace || [];
    const hot = e.hot || [];
    return `<div class="callout t-danger" data-key="callout-err">${icon('alert', 16)}
      <div class="co-body">
        <div class="co-title">进程异常退出 · <span class="mono">exit ${e.code}</span></div>
        <div class="co-sub">${stLabel}${fmtAgo(t.updatedAt)} · 已运行 ${fmtDur(t.elapsed)}</div>
        ${trace.length ? `<div class="co-trace mono">${trace.map((l, i) => `<div class="${hot.includes(i) ? 'hot' : ''}">${esc(l)}</div>`).join('')}</div>` : ''}
        ${e.hint ? `<div class="co-hint">${icon('lightbulb', 13)}<span>${esc(e.hint)}</span></div>` : ''}
      </div></div>`;
  }
  if (t.status === 'done' && t.resources && t.resources.kind === 'artifacts') {
    return `<div class="callout t-success" data-key="callout-ok">${icon('checkCircle', 16)}
      <div class="co-body"><div class="co-title">构建成功</div>
      <div class="co-sub mono">${t.stages.length}/${t.stages.length} 阶段 · 用时 ${fmtDur(t.elapsed)} · ${esc(t.resources.summary)}</div></div></div>`;
  }
  return '';
}

function meter(label: string, value: string, p: number, tone: Tone): string {
  return `<div><div class="meter-h"><span>${label}</span><span class="mono">${value}</span></div>${bar(p, tone, 'meter')}</div>`;
}
function stat(k: string, v: string, s = '', tone = ''): string {
  return `<div class="stat"><div class="k">${k}</div><div class="v ${tone ? 'tx-' + tone : ''}">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
}
function sparkline(vals: number[], w = 132, h = 32): string {
  if (!vals || vals.length < 2) return '';
  const min = Math.min(...vals) * 0.9;
  const max = Math.max(...vals) * 1.05;
  const span = Math.max(1e-6, max - min);
  const pts = vals.map((v, i) => [(i / (vals.length - 1)) * w, h - ((v - min) / span) * (h - 2) - 1]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <path d="${d} L${w} ${h} L0 ${h} Z" fill="currentColor" opacity=".08"/>
    <path d="${d}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.2" fill="currentColor"/></svg>`;
}

function renderResources(t: TaskRecord): string {
  const r = t.resources;
  if (!r) return '';
  if (r.kind === 'gpu') {
    const ended = !isActive(t);
    const hbSec = r.heartbeatAt ? Math.max(0, Math.round((Date.now() - r.heartbeatAt) / 1000)) : Math.round(r.heartbeatAgo || 0);
    const isLocal = r.channel === 'local' || (t.source !== 'colab' && t.source !== 'ssh' && r.channel !== 'drive');
    const ch = ended
      ? isLocal
        ? { tone: 'neutral' as Tone, label: '已释放', sub: '进程已结束', dot: '' }
        : { tone: 'neutral' as Tone, label: '已断开', sub: 'runtime 已释放', dot: '' }
      : isLocal
        ? { tone: 'success' as Tone, label: '本机直连', sub: 'Local CUDA', dot: 'pulse' }
        : r.channel === 'stream'
          ? { tone: 'success' as Tone, label: '实时流', sub: `WebSocket${r.latency ? ` · ${r.latency}ms` : ''}`, dot: 'pulse' }
          : r.channel === 'drive'
            ? { tone: 'warning' as Tone, label: 'Drive 心跳接管', sub: `上次心跳 ${hbSec}s 前`, dot: 'blink' }
            : { tone: 'info' as Tone, label: 'SSH 隧道', sub: r.tmux ? `tmux: ${r.tmux}` : esc(r.host || 'ssh'), dot: 'pulse' };
    const gpuCount = r.gpuCount && r.gpuCount > 1 ? r.gpuCount : 1;
    const vramStat =
      r.vramTotal > 0
        ? stat(
            '显存容量',
            `${fmt1(r.vramTotal)} GB`,
            gpuCount > 1 ? `${gpuCount} 张卡 · 共 ${fmt1(r.vramTotal * gpuCount)} GB` : 'VRAM',
          )
        : '';
    const first =
      r.cu != null
        ? stat(
            'Colab 算力余额',
            `${r.cu.toFixed(1)} CU`,
            r.cuRate ? `≈ ${fmtDur((r.cu / r.cuRate) * 3600)} @ ${r.cuRate} CU/h` : 'colab usage',
          )
        : r.host
          ? stat('远端主机', esc(r.host), esc(r.ip || ''))
          : '';
    const ramStat =
      r.ramTotal != null && r.ramTotal > 0
        ? stat('系统内存 RAM', `${fmt1(r.ramTotal)} GB`, 'System RAM')
        : '';
    const statCells = [
      vramStat,
      first,
      stat('连接通道', ch.label, ch.sub, ch.tone === 'neutral' ? '' : ch.tone),
      ramStat,
    ].filter(Boolean);
    const statsHtml = statCells.length
      ? `<div class="stats cols-${Math.min(4, statCells.length)}">${statCells.join('')}</div>`
      : '';
    const gpuSub = t.source === 'colab' ? 'Colab Runtime' : t.source === 'ssh' ? 'Remote GPU' : 'Local GPU';
    const modelLabel = `${gpuCount > 1 ? `${gpuCount}× ` : ''}${esc(r.model)}`;
    return `<section class="d-sec" data-key="sec-res">
      <div class="sec-head"><h3>资源与硬件</h3><span class="sec-sub">${gpuSub}</span>
        <span class="sec-right"><span class="chan t-${ch.tone}"><span class="dot ${ch.dot}"></span>${ch.label}</span></span></div>
      <div class="gpu-name">${icon('cpu', 14)}<span class="mono">${modelLabel}</span>${r.region ? `<span class="tx3 mono">· ${esc(r.region)}</span>` : ''}</div>
      ${statsHtml}
    </section>`;
  }
  if (r.kind === 'transfer') {
    const done = t.status === 'done';
    const tp = r.total > 0 ? r.done / r.total : t.progress || 0;
    const curSt = (t.stages || []).find((s) => s.status === 'running');
    const xferEta = curSt?.eta && curSt.eta > 0 ? curSt.eta : t.eta;
    return `<section class="d-sec" data-key="sec-res">
      <div class="sec-head"><h3>传输状态</h3><span class="sec-sub">rclone</span>
        <span class="sec-right"><span class="chan t-${done ? 'success' : 'info'}"><span class="dot ${done ? '' : 'pulse'}"></span>${done ? '传输完成' : '传输中'}</span></span></div>
      <div class="xfer-top">
        <div><div class="big">${done ? fmt1(r.avg) : fmt1(r.speed)}<span class="unit">MB/s${done ? ' avg' : ''}</span></div>
          <div class="tx3 small mono">峰值 ${fmt1(r.peak)} · 平均 ${fmt1(r.avg)} MB/s</div></div>
        ${sparkline(r.history)}
      </div>
      ${meter('已传输', `${fmtTransferGB(r.done)} / ${fmtTransferGB(r.total)} · ${pct(tp)}`, tp, done ? 'success' : 'info')}
      <div class="stats cols-3">
        ${stat('并发', r.transfers ? `${r.transfers} transfers` : 'default', r.chunk ? `chunk ${r.chunk}` : '')}
        ${stat('剩余', fmtTransferGB(Math.max(0, r.total - r.done)), done ? '—' : xferEta > 0 ? `ETA ${fmtEta(xferEta)}` : '—')}
        ${stat('重试', String(r.retries || 0), r.retries ? 'rate limit / retry' : '无', r.retries ? 'warning' : '')}
      </div>
      ${r.src && r.dest ? `<div class="path mono"><span>${esc(r.src)}</span>${icon('arrowRight', 12)}<span>${esc(r.dest)}</span></div>` : ''}
    </section>`;
  }
  if (r.kind === 'artifacts') {
    return `<section class="d-sec" data-key="sec-res">
      <div class="sec-head"><h3>产物摘要</h3><span class="sec-sub">Artifacts</span><span class="sec-right mono">${esc(r.summary)}</span></div>
      <div class="artifacts">${r.items
        .map((a) => `<div class="art">${icon(a.ic || 'file', 13)}<span class="nm" title="${esc(a.name)}">${esc(a.name)}</span><span class="nt">${esc(a.note || '')}</span><span class="sz">${esc(a.size)}</span></div>`)
        .join('')}</div>
    </section>`;
  }
  return '';
}

function liveElapsedSec(startedAt: number | undefined): number | null {
  if (startedAt == null || !Number.isFinite(startedAt)) return null;
  return Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
}

function stageMeta(st: TaskStage): string[] {
  const p: string[] = [];
  if (st.status === 'running') {
    if (st.round) p.push(roundText(st));
    if (st.progress != null) p.push(pct(st.progress));
    const el = liveElapsedSec(st.startedAt);
    if (el != null) p.push('已用 ' + fmtDur(el));
    const { eta: stEta } = liveEta(st.eta, st.progressUpdatedAt, true);
    if (stEta > 0) p.push('ETA ' + fmtEta(stEta));
  } else if (st.status === 'done') {
    if (st.round) p.push(isIterUnit(st.round.unit) ? `${st.round.total}/${st.round.total} ${st.round.unit}` : `${st.round.total.toLocaleString()} ${st.round.unit}`);
    if (st.metric) p.push(st.metric);
    if (st.dur != null) p.push(fmtDur(st.dur));
  } else if (st.status === 'failed') {
    if (st.metric) p.push(st.metric);
    if (st.dur != null) p.push(fmtDur(st.dur));
  } else if (st.status === 'pending') {
    if (st.round) p.push(`${st.round.total.toLocaleString()} ${st.round.unit}`);
    if (st.est) p.push('预计 ' + fmtDur(st.est));
  }
  return p;
}

function getExpanded(t: TaskRecord): Set<number> {
  if (!state.expanded[t.id]) {
    state.expanded[t.id] = new Set(
      (t.stages || [])
        .map((s, i) => ((s.status === 'running' || s.status === 'failed') && s.children?.length ? i : -1))
        .filter((i) => i >= 0),
    );
  }
  return state.expanded[t.id];
}

function renderStages(t: TaskRecord): string {
  const stages = t.stages || [];
  if (!stages.length) {
    const hint = isActive(t)
      ? '等待阶段事件…（运行中自动识别，或通过 <span class="mono">--stages</span> / <span class="mono">@@RB {"stages":[...]}</span> 声明计划）'
      : '当前任务未上报细分阶段。可通过 <span class="mono">--stages</span> 或 <span class="mono">@@RB {"stages": [...]}</span> 声明阶段计划。';
    return `<section class="d-sec" data-key="sec-stg">
      <div class="sec-head"><h3>阶段</h3><span class="sec-sub">Stages</span></div>
      <div class="hint-empty">${hint}</div>
    </section>`;
  }
  const ex = getExpanded(t);
  const doneN = stages.filter((s) => s.status === 'done').length;
  const expandable = stages.some((s) => s.children && s.children.length);
  const allOpen = expandable && stages.every((s, i) => !(s.children && s.children.length) || ex.has(i));
  const items = stages
    .map((st, i) => {
      const hasKids = !!(st.children && st.children.length);
      const open = hasKids && ex.has(i);
      const dotInner =
        st.status === 'done'
          ? icon('check', 11)
          : st.status === 'failed'
            ? icon('x', 11)
            : st.status === 'running'
              ? '<span class="dot pulse"></span>'
              : '<span class="hollow"></span>';
      const meta = stageMeta(st);
      const run =
        st.status === 'running'
          ? (() => {
              const box = st.sub;
              const boxLabel = box ? box.label || (box.round ? fmtRound(box.round) : '当前子轮次') : st.round ? roundText(st) : '进行中';
              const boxProg = box ? box.progress : st.progress;
              const boxEtaRaw = box ? box.eta : st.eta;
              const boxUpdatedAt = box ? box.progressUpdatedAt : st.progressUpdatedAt;
              const boxEl = liveElapsedSec(box ? box.startedAt : st.startedAt);
              const { eta: boxEta, stale: boxStale } = liveEta(boxEtaRaw, boxUpdatedAt, true);
              const boxStats = [
                boxProg != null ? pct(boxProg) : '—',
                ...(boxEl != null ? ['已用 ' + fmtDur(boxEl)] : []),
                ...(boxStale ? ['等待更新'] : boxEta > 0 ? ['ETA ' + fmtEta(boxEta)] : []),
              ].join(' · ');
              return `<div class="stg-run">
        <div class="stg-run-h mono"><span><b>${esc(boxLabel)}</b></span><span>${boxStats}</span></div>
        ${bar(boxProg, 'info')}
        ${st.metric ? `<div class="stg-run-m mono">最新 · ${esc(st.metric)}</div>` : ''}
      </div>`;
            })()
          : '';
      const kids = open
        ? `<ul class="sub" data-key="sub-${i}">${st.children!
            .map((c) => {
              const parts: string[] = [];
              if (c.meta) parts.push(c.meta);
              if (c.status === 'running') {
                const el = liveElapsedSec(c.startedAt);
                if (el != null) parts.push('已用 ' + fmtDur(el));
              } else if ((c.status === 'done' || c.status === 'failed') && c.dur != null) {
                parts.push(fmtDur(c.dur));
              } else if (c.status === 'pending' && !parts.length) {
                parts.push('待执行');
              }
              return `<li class="sub-it st-${c.status}">
        <span class="md"></span><span class="lb">${esc(c.label)}</span><span class="mt mono">${esc(parts.join(' · '))}</span>
        ${c.status === 'running' && c.progress != null ? bar(c.progress, 'info') : ''}
      </li>`;
            })
            .join('')}</ul>`
        : '';
      return `<li class="stg st-${st.status} ${open ? 'open' : ''}" data-key="stg-${i}">
      <span class="stg-dot">${dotInner}</span>
      <div class="stg-body">
        <div class="stg-head ${hasKids ? 'can' : ''}" ${hasKids ? `data-action="toggle-stage" data-idx="${i}" role="button" aria-expanded="${open}"` : ''}>
          <div class="stg-main">
            <div class="stg-name"><span class="stg-idx mono">${i + 1}.</span>${esc(st.name)}</div>
            <div class="stg-sub"><span class="stg-word">${STAGE_WORD[st.status] || st.status}</span>${meta.length ? '<span class="sep">·</span>' + `<span class="mono">${meta.map(esc).join(' · ')}</span>` : ''}</div>
          </div>
          <span class="stg-chev">${hasKids ? icon('chevronRight', 13) : ''}</span>
        </div>
        ${run}${kids}
      </div>
    </li>`;
    })
    .join('');
  const tailItem =
    isActive(t) && !stages.some((s) => s.status === 'running')
      ? `<li class="stg st-running st-tail" data-key="stg-tail">
        <span class="stg-dot"><span class="dot pulse"></span></span>
        <div class="stg-body">
          <div class="stg-head">
            <div class="stg-main">
              <div class="stg-name">进程仍在执行中</div>
              <div class="stg-sub"><span class="stg-word">运行中</span><span class="sep">·</span><span>${
                t.stagePlan === 'declared' ? '等待下一阶段开始或收尾…' : '已记录阶段均已完成，等待后续上报或进程结束…'
              }</span></div>
            </div>
          </div>
        </div>
      </li>`
      : '';
  const subLabel = t.stagePlan === 'declared' ? `Stages · ${doneN}/${stages.length}` : `Stages · 已记录 ${stages.length} 步`;
  return `<section class="d-sec" data-key="sec-stg">
    <div class="sec-head"><h3>阶段</h3><span class="sec-sub">${subLabel}</span>
      <span class="sec-right">${expandable ? `<button class="btn ghost" data-action="toggle-all-stages">${icon('chevronsUpDown', 12)}${allOpen ? '全部收起' : '全部展开'}</button>` : ''}</span></div>
    <ol class="tree">${items}${tailItem}</ol>
  </section>`;
}

function renderOutputs(t: TaskRecord): string {
  const kpis = t.kpis || [];
  const hls = t.highlights || [];
  const kpiHtml = kpis.length
    ? `<div class="kpis">${kpis
        .map(
          (k) => `<div class="kpi ${k.tone ? 't-' + k.tone : ''}">
      <div class="k">${esc(k.label)}</div><div class="v">${esc(k.value)}</div>${k.delta ? `<div class="d">${esc(k.delta)}</div>` : '<div class="d">&nbsp;</div>'}</div>`,
        )
        .join('')}</div>`
    : '';
  const ordered = hls.slice().reverse();
  const hlHtml = ordered.length
    ? `<ul class="hl" data-key="hl-${t.id}">${ordered
        .map(
          (h, idx) => `<li data-key="hl-${h.ts}-${h.tag}-${idx}" class="${Date.now() - h.ts < 2500 ? 'new' : ''}">
      <span class="tm">${fmtClock(h.ts)}</span><span class="tg t-${TAG_TONE[h.tag] || 'neutral'}">${esc(h.tag)}</span><span class="tx">${esc(h.text)}</span></li>`,
        )
        .join('')}</ul>`
    : `<div class="hint-empty">暂无关注输出。任务脚本中打印 <span class="mono">@@RB {"highlight": {"tag": "BEST", "text": "..."}}</span> 或 <span class="mono">::rb-highlight::</span> 即可在此展示。</div>`;
  return `<section class="d-sec" data-key="sec-out">
    <div class="sec-head"><h3>关注的实时输出</h3><span class="sec-sub">Highlights &amp; KPIs</span><span class="sec-right">${hls.length ? `${hls.length} 条` : ''}</span></div>
    ${kpiHtml}${hlHtml}
  </section>`;
}

function highlightText(text: string, q: string): string {
  if (!q) return esc(text);
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  let out = '';
  let i = 0;
  let j: number;
  while ((j = lower.indexOf(ql, i)) >= 0) {
    out += esc(text.slice(i, j)) + '<mark>' + esc(text.slice(j, j + q.length)) + '</mark>';
    i = j + q.length;
  }
  return out + esc(text.slice(i));
}

function getFilteredLogs(t: TaskRecord) {
  const logs = t.logs || [];
  const q = state.logFilter.trim().toLowerCase();
  return q ? logs.filter((l) => l.text.toLowerCase().includes(q)) : logs;
}

type KeyedLogLine = TaskRecord['logs'][number] & { _uiKey?: string };
let nextLegacyLogId = 1;

function reconcileTaskLogKeys(tasks: TaskRecord[], prevById: Map<string, KeyedLogLine[]>): void {
  for (const t of tasks) {
    const logs = (t.logs || []) as KeyedLogLine[];
    if (!logs.length) continue;
    const prev = prevById.get(t.id) || [];
    let overlapStart = -1;
    if (prev.length) {
      for (let i = 0; i < prev.length; i++) {
        const len = Math.min(prev.length - i, logs.length);
        let ok = true;
        for (let k = 0; k < len; k++) {
          const a = prev[i + k];
          const b = logs[k];
          if (a.seq !== b.seq || a.ts !== b.ts || a.level !== b.level || a.text !== b.text) {
            ok = false;
            break;
          }
        }
        if (ok) {
          overlapStart = i;
          break;
        }
      }
    }
    const matchedLen = overlapStart >= 0 ? Math.min(prev.length - overlapStart, logs.length) : 0;
    for (let k = 0; k < logs.length; k++) {
      const l = logs[k];
      if (l.seq != null) {
        l._uiKey = `ln-${l.seq}`;
      } else if (k < matchedLen && prev[overlapStart + k]._uiKey) {
        l._uiKey = prev[overlapStart + k]._uiKey;
      } else {
        l._uiKey = `ln-legacy-${nextLegacyLogId++}`;
      }
    }
  }
}

function renderLogs(t: TaskRecord): string {
  const allLogs = t.logs || [];
  const logs = getFilteredLogs(t) as KeyedLogLine[];
  const q = state.logFilter.trim();
  const kb = allLogs.reduce((s, l) => s + l.text.length + 12, 0) / 1024;
  const lines = logs.length
    ? logs
        .map(
          (l, idx) =>
            `<div class="ln lv-${l.level}" data-key="${l.seq != null ? `ln-${l.seq}` : l._uiKey || `ln-legacy-${l.ts}-${idx}`}"><span class="ln-t">${fmtClock(l.ts)}</span><span class="ln-x">${highlightText(l.text, q)}</span></div>`,
        )
        .join('')
    : `<div class="log-empty">${q ? `没有包含「${esc(q)}」的日志行` : '暂无日志输出'}</div>`;
  return `<section class="d-sec" data-key="sec-log">
    <div class="sec-head"><h3>实时日志</h3><span class="sec-sub">Live Output</span>
      <span class="sec-right mono" title="有界尾部缓冲：最多保留 ${LOG_CAP} 行">${q ? `${logs.length} 匹配 · ` : ''}最近 ${allLogs.length}/${LOG_CAP} 行 · ${kb.toFixed(1)} KB</span></div>
    <div class="log-tools">
      <label class="search">${icon('search', 13)}<input data-input="logFilter" type="text" placeholder="过滤关键字，如 loss / WARN / Error" value="${esc(state.logFilter)}" aria-label="过滤日志" />
        ${q ? `<button class="icon-btn" data-action="clear-log-filter" aria-label="清除">${icon('x', 11)}</button>` : ''}</label>
      <button class="switch-wrap" data-action="toggle-autoscroll" role="switch" aria-checked="${state.autoScroll}"><span class="switch ${state.autoScroll ? 'on' : ''}"></span>自动滚底</button>
      <button class="btn" data-action="copy-log" title="复制当前（过滤后）日志">${icon('copy', 12)}复制</button>
    </div>
    <div class="log" data-key="log-${t.id}">${lines}</div>
  </section>`;
}

function renderDetail(t: TaskRecord | undefined): string {
  if (!t) {
    return `<div class="detail-empty" data-key="detail-empty"><div>${icon('inbox', 28)}<p>选择左侧任务查看详情</p></div></div>`;
  }
  return `<div class="detail" data-key="detail-body">
    ${renderDetailHead(t)}
    ${renderCallout(t)}
    ${renderResources(t)}
    ${renderStages(t)}
    ${renderOutputs(t)}
    ${renderLogs(t)}
  </div>`;
}

function renderSettings(): string {
  const s = state.settings;
  const st = state.storage;
  const totalKB = st.totalKB || state.tasks.reduce((a, t) => a + (t.storageKB || 1), 0);
  const taskCount = st.taskCount || state.tasks.length;
  const doneN =
    st.doneUnpinnedCount ??
    state.tasks.filter((t) => (t.status === 'done' || t.status === 'failed') && !t.pinned).length;
  const sum = Math.max(0.1, st.logsKB + st.stagesKB + st.metaKB);
  const pLogs = Math.round((st.logsKB / sum) * 100);
  const pStages = Math.round((st.stagesKB / sum) * 100);
  const pMeta = Math.max(0, 100 - pLogs - pStages);

  const toggleRow = (key: keyof RunBoardSettings['capture'], title: string, desc: string) =>
    `<div class="row"><div class="lbl"><b>${title}</b><span>${desc}</span></div>
    <button class="switch-wrap" data-action="toggle-capture" data-key-name="${key}" role="switch" aria-checked="${s.capture[key]}"><span class="switch ${s.capture[key] ? 'on' : ''}"></span></button></div>`;

  return `<div class="overlay" data-key="settings" data-action="overlay">
    <aside class="drawer" role="dialog" aria-label="设置">
      <div class="dr-head"><h3>设置</h3><button class="icon-btn" data-action="close-settings" aria-label="关闭">${icon('x', 15)}</button></div>
      <div class="dr-body">
        <div>
          <div class="grp-t">自动清理策略</div>
          <div class="grp">
            <div class="row col">
              <div class="lbl"><b>已完成任务保留天数</b><span>仅作用于未置顶的已完成 / 失败任务</span></div>
              <div class="row-ctl">
                <span class="num-in"><input type="number" min="1" max="365" data-input="retentionDays" value="${s.retentionDays}" aria-label="保留天数" /><span>天</span></span>
                <span class="quick">${[7, 30, 90].map((d) => `<button class="chip ${s.retentionDays === d ? 'on' : ''}" data-action="set-days" data-days="${d}">${d}d</button>`).join('')}</span>
              </div>
            </div>
            <div class="row">
              <div class="lbl"><b>最大保留已完成数量</b><span>超出后自动删除最早的记录</span></div>
              <span class="num-in"><input type="number" min="5" max="500" data-input="maxDone" value="${s.maxDone}" aria-label="最大保留数量" /><span>条</span></span>
            </div>
            <div class="usage">
              <div class="usage-h">${icon('database', 14)}<span>当前占用 <b>${fmtKB(totalKB)}</b> · <b>${taskCount}</b> 个任务</span></div>
              <div class="stack"><i style="width:${pLogs}%;background:var(--info)"></i><i style="width:${pStages}%;background:color-mix(in srgb,var(--info) 50%,transparent)"></i><i style="width:${pMeta}%;background:var(--text3);opacity:.5"></i></div>
              <div class="legend"><span><i style="background:var(--info)"></i>尾部日志 ${pLogs}%</span><span><i style="background:color-mix(in srgb,var(--info) 50%,transparent)"></i>阶段与指标 ${pStages}%</span><span><i style="background:var(--text3);opacity:.5"></i>元数据 ${pMeta}%</span></div>
              <button class="btn danger" data-action="clean-done" style="align-self:flex-start">${icon('eraser', 13)}立即清理已结束（${doneN} 条）</button>
            </div>
          </div>
        </div>
        <div>
          <div class="grp-t">自动捕获</div>
          <div class="grp">
            ${toggleRow('colab', 'Colab 任务', '通过 colab / colab-runner 启动的训练与推理')}
            ${toggleRow('rclone', 'rclone 传输', '自动解析 --progress 输出为速率与进度')}
            ${toggleRow('longCmd', '普通命令自动兜底', '除即时只读/Git 命令外，其余命令按下方阈值自动上板')}
            <div class="row col">
              <div class="lbl"><b>延迟出卡阈值</b><span>普通命令运行满此时长或输出进度后才建卡，避免短命令刷屏</span></div>
              <div class="row-ctl">
                <span class="num-in"><input type="number" min="0" max="60" data-input="autoAppearSec" value="${s.autoAppearSec ?? 3}" aria-label="延迟出卡阈值" /><span>秒</span></span>
                <span class="quick">${[0, 3, 5, 10].map((sec) => `<button class="chip ${(s.autoAppearSec ?? 3) === sec ? 'on' : ''}" data-action="set-appear-sec" data-sec="${sec}">${sec}s</button>`).join('')}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="dr-foot"><span>设置自动保存于本地</span><span class="mono">run-board v0.1.15</span></div>
    </aside>
  </div>`;
}

function renderToast(): string {
  const t = state.toast;
  if (!t) return '';
  return `<div class="toast" data-key="toast-${t.id}" role="status"><span>${esc(t.msg)}</span>${t.undo ? '<button data-action="undo">撤销</button>' : ''}</div>`;
}

function renderApp(): string {
  const wide = state.layout === 'wide';
  let sel = getTask(state.selectedId);
  if (wide && !sel) {
    sel = getFilteredTasks()[0];
    state.selectedId = sel ? sel.id : null;
  }
  const showList = wide || state.view === 'list' || !sel;
  const showDetail = wide || (state.view === 'detail' && Boolean(sel));
  return `<header class="rb-head" data-key="head">${renderTopbar()}</header>
    <main class="rb-main" data-key="main">
      ${showList ? `<section class="pane pane-list" data-key="pane-list">${renderList()}</section>` : ''}
      ${showDetail ? `<section class="pane pane-detail" data-key="pane-detail-${sel ? sel.id : 'none'}">${renderDetail(sel)}</section>` : ''}
    </main>
    ${state.settingsOpen ? renderSettings() : ''}
    ${renderToast()}`;
}

/* ---------- minimal keyed DOM morph ---------- */
function morphChildren(from: Node, to: Node): void {
  const toNodes = Array.from(to.childNodes);
  const keyed = new Map<string, Element>();
  for (const c of Array.from(from.childNodes)) {
    if (c.nodeType === 1) {
      const k = (c as HTMLElement).dataset?.key;
      if (k) keyed.set(k, c as Element);
    }
  }
  let cur: ChildNode | null = from.firstChild;
  for (const t of toNodes) {
    const k = t.nodeType === 1 ? (t as HTMLElement).dataset?.key : null;
    let f: ChildNode | null = null;
    if (k) {
      const c = keyed.get(k);
      if (c && c.nodeName === t.nodeName) {
        f = c;
        keyed.delete(k);
      }
    } else if (cur && !(cur.nodeType === 1 && (cur as HTMLElement).dataset?.key) && cur.nodeName === t.nodeName) {
      f = cur;
    }
    if (f) {
      if (f === cur) cur = cur.nextSibling;
      else from.insertBefore(f, cur);
      morphNode(f, t);
    } else {
      from.insertBefore(t, cur);
    }
  }
  while (cur) {
    const n = cur.nextSibling;
    from.removeChild(cur);
    cur = n;
  }
}

function morphNode(f: Node, t: Node): void {
  if (f.nodeType === 3 || f.nodeType === 8) {
    if (f.nodeValue !== t.nodeValue) f.nodeValue = t.nodeValue;
    return;
  }
  const fe = f as Element;
  const te = t as Element;
  for (const a of Array.from(fe.attributes)) {
    if (!te.hasAttribute(a.name)) fe.removeAttribute(a.name);
  }
  for (const a of Array.from(te.attributes)) {
    if (fe.getAttribute(a.name) !== a.value) fe.setAttribute(a.name, a.value);
  }
  if (fe.tagName === 'INPUT') {
    const fi = fe as HTMLInputElement;
    const ti = te as HTMLInputElement;
    if (fi !== document.activeElement && fi.value !== ti.value) fi.value = ti.value;
    return;
  }
  morphChildren(f, t);
}

function patch(el: HTMLElement, html: string): void {
  const tmp = document.createElement(el.tagName);
  tmp.innerHTML = html;
  morphChildren(el, tmp);
}

const appEl = document.getElementById('app') as HTMLElement;
let programmaticScroll = false;
let programmaticScrollSeq = 0;
let lastLogScrollTop = 0;

function markProgrammaticScroll(log: HTMLElement): void {
  programmaticScroll = true;
  lastLogScrollTop = log.scrollTop;
  const seq = ++programmaticScrollSeq;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (seq === programmaticScrollSeq) programmaticScroll = false;
    });
  });
}

function render(): void {
  let prevLogKey = '';
  let prevScrollTop = 0;
  const anchors: { key: string; relTop: number }[] = [];

  if (!state.autoScroll) {
    const prevLog = appEl.querySelector('.log') as HTMLElement | null;
    if (prevLog) {
      prevLogKey = prevLog.dataset.key || '';
      prevScrollTop = prevLog.scrollTop;
      const boxRect = prevLog.getBoundingClientRect();
      for (const child of Array.from(prevLog.children)) {
        if (child instanceof HTMLElement && child.classList.contains('ln') && child.dataset.key) {
          const rect = child.getBoundingClientRect();
          if (rect.bottom > boxRect.top + 1) {
            anchors.push({ key: child.dataset.key, relTop: rect.top - boxRect.top });
            if (rect.top >= boxRect.bottom - 1) break;
          }
        }
      }
    }
  }

  const prevHl = appEl.querySelector('.hl') as HTMLElement | null;
  const prevHlKey = prevHl?.dataset.key || '';
  const prevHlCount = prevHl?.children.length ?? 0;
  const prevHlScrollTop = prevHl?.scrollTop ?? 0;
  const prevHlAtBottom =
    !prevHl || prevHl.scrollTop + prevHl.clientHeight >= prevHl.scrollHeight - 24;

  appEl.dataset.layout = state.layout;
  appEl.dataset.view = state.view;
  patch(appEl, renderApp());
  const hl = appEl.querySelector('.hl') as HTMLElement | null;
  if (hl) {
    const hlKey = hl.dataset.key || '';
    if (hlKey !== prevHlKey || (prevHlAtBottom && hl.children.length !== prevHlCount)) {
      hl.scrollTop = hl.scrollHeight;
    } else if (!prevHlAtBottom) {
      hl.scrollTop = prevHlScrollTop;
    }
  }
  const log = appEl.querySelector('.log') as HTMLElement | null;
  if (log && state.autoScroll) {
    if (log.scrollTop + log.clientHeight < log.scrollHeight - 2) {
      log.scrollTop = log.scrollHeight;
      markProgrammaticScroll(log);
    } else {
      lastLogScrollTop = log.scrollTop;
    }
  } else if (log && !state.autoScroll && prevLogKey && log.dataset.key === prevLogKey) {
    if (anchors.length) {
      const childByKey = new Map<string, HTMLElement>();
      for (const c of Array.from(log.children)) {
        if (c instanceof HTMLElement && c.dataset.key) {
          childByKey.set(c.dataset.key, c);
        }
      }
      let matched: { el: HTMLElement; relTop: number } | null = null;
      for (const a of anchors) {
        const el = childByKey.get(a.key);
        if (el) {
          matched = { el, relTop: a.relTop };
          break;
        }
      }
      if (matched) {
        const afterRelTop = matched.el.getBoundingClientRect().top - log.getBoundingClientRect().top;
        const delta = afterRelTop - matched.relTop;
        if (Math.abs(delta) >= 0.5) {
          log.scrollTop += delta;
          markProgrammaticScroll(log);
        } else {
          lastLogScrollTop = log.scrollTop;
        }
      } else if (prevScrollTop > 0) {
        log.scrollTop = 0;
        markProgrammaticScroll(log);
      }
    } else {
      lastLogScrollTop = log.scrollTop;
    }
  } else if (log) {
    lastLogScrollTop = log.scrollTop;
  }
  if (state.restoreListScroll) {
    const pl = appEl.querySelector('.pane-list');
    if (pl) pl.scrollTop = state.listScroll;
    state.restoreListScroll = false;
  }
}

/* =====================================================================
   MCP APP CLIENT & DATA SYNC
   ===================================================================== */
const app = new App({ name: 'Run Board', version: '0.1.15' });
let isFetching = false;
let pollTimer: number | null = null;
let fetchingLogId: string | null = null;

function applyHostContext(ctx?: McpUiHostContext): void {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

async function callTool<T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T | null> {
  try {
    const res = await app.callServerTool({ name, arguments: args });
    return (res?.structuredContent as T) || null;
  } catch {
    return null;
  }
}

function fetchTaskLogs(id: string): void {
  if (fetchingLogId === id) return;
  fetchingLogId = id;
  callTool<{ task: TaskRecord | null }>('rb_get_task', { id })
    .then((res) => {
      if (res?.task) {
        const idx = state.tasks.findIndex((x) => x.id === id);
        if (idx >= 0) {
          const prevMap = new Map<string, KeyedLogLine[]>();
          if (state.tasks[idx].logs?.length) prevMap.set(id, state.tasks[idx].logs as KeyedLogLine[]);
          reconcileTaskLogKeys([res.task], prevMap);
          state.tasks[idx] = res.task;
        }
        render();
      }
    })
    .finally(() => {
      if (fetchingLogId === id) fetchingLogId = null;
    });
}

async function refreshState(): Promise<void> {
  if (isFetching || document.hidden) return;
  isFetching = true;
  let ok = false;
  try {
    const requestedSelectedId = state.selectedId || undefined;
    const data = await callTool<{
      tasks: TaskRecord[];
      settings: RunBoardSettings;
      storage: StorageStats;
    }>('rb_get_state', {
      selectedTaskId: requestedSelectedId,
    });
    if (data) {
      ok = true;
      const existingLogsById = new Map<string, KeyedLogLine[]>();
      for (const old of state.tasks) {
        if (old.logs?.length) existingLogsById.set(old.id, old.logs as KeyedLogLine[]);
      }
      state.tasks = (data.tasks || []).map((t) => {
        if ((!t.logs || !t.logs.length) && existingLogsById.has(t.id)) {
          return { ...t, logs: existingLogsById.get(t.id)! };
        }
        return t;
      });
      reconcileTaskLogKeys(state.tasks, existingLogsById);
      if (data.settings) state.settings = data.settings;
      if (data.storage) state.storage = data.storage;
      state.lastSyncTs = Date.now();
      state.loading = false;
      render();
      const sel = getTask(state.selectedId);
      const needsDetail =
        sel &&
        ((!sel.logs || !sel.logs.length) || sel.id !== requestedSelectedId) &&
        (sel.logCount || sel.logs?.length || 0) > 0;
      if (needsDetail && sel) {
        fetchTaskLogs(sel.id);
      }
    }
  } finally {
    isFetching = false;
    schedulePoll(ok);
  }
}

function schedulePoll(lastOk = true): void {
  if (pollTimer !== null) clearTimeout(pollTimer);
  const hasActive = state.tasks.some(isActive);
  const delay = !lastOk ? 5000 : hasActive ? 1500 : 5000;
  pollTimer = window.setTimeout(() => {
    refreshState();
  }, delay);
}

let toastTimer: number | null = null;
function showToast(msg: string, undo?: () => void): void {
  state.toast = { id: Date.now(), msg, undo };
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    state.toast = null;
    render();
  }, 4200);
}

function openTask(id: string): void {
  if (state.layout === 'narrow') {
    const pl = appEl.querySelector('.pane-list');
    state.listScroll = pl ? pl.scrollTop : 0;
    state.view = 'detail';
  }
  if (state.selectedId !== id) {
    state.sessionOpen = false;
    state.logFilter = '';
    state.autoScroll = true;
    state.autoScrollLockedOff = false;
    lastLogScrollTop = 0;
  }
  state.selectedId = id;
  const t = getTask(id);
  if (t && (!t.logs || !t.logs.length) && (t.logCount || 0) > 0) {
    fetchTaskLogs(id);
  }
}

function backToList(): void {
  state.view = 'list';
  state.restoreListScroll = true;
}

function togglePin(id: string): void {
  const t = getTask(id);
  if (!t) return;
  t.pinned = !t.pinned;
  showToast(t.pinned ? '已置顶 · 将始终显示在列表顶部' : '已取消置顶');
  callTool('rb_toggle_pin', { id }).then(() => refreshState());
}

function deleteTask(id: string): void {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const [removed] = state.tasks.splice(idx, 1);
  const wasSel = state.selectedId === id;
  if (wasSel) {
    if (state.layout === 'narrow') backToList();
    const next = getFilteredTasks()[0];
    state.selectedId = next ? next.id : null;
  }
  let restoreRecord: TaskRecord = removed;
  callTool<{ deleted: TaskRecord | null }>('rb_delete_task', { id }).then((res) => {
    if (res?.deleted) restoreRecord = res.deleted;
  });
  showToast(
    `已删除「${removed.title.length > 14 ? removed.title.slice(0, 14) + '…' : removed.title}」`,
    () => {
      state.tasks.splice(idx, 0, restoreRecord);
      if (wasSel) state.selectedId = restoreRecord.id;
      callTool('rb_restore_tasks', { tasks: [restoreRecord] }).then(() => refreshState());
    },
  );
}

function cleanDone(): void {
  const victims = state.tasks.filter((t) => (t.status === 'done' || t.status === 'failed') && !t.pinned);
  if (!victims.length) {
    showToast('没有可清理的已结束任务');
    return;
  }
  const snapshot = state.tasks.slice();
  state.tasks = state.tasks.filter((t) => !victims.includes(t));
  if (!getTask(state.selectedId)) {
    if (state.layout === 'narrow' && state.view === 'detail') backToList();
    const next = getFilteredTasks()[0];
    state.selectedId = next ? next.id : null;
  }
  let restoreList: TaskRecord[] = victims;
  callTool<{ deleted: TaskRecord[] }>('rb_clean_done', {}).then((res) => {
    if (res?.deleted?.length) restoreList = res.deleted;
    refreshState();
  });
  showToast(`已清理 ${victims.length} 个已结束任务（进行中与置顶保留）`, () => {
    state.tasks = snapshot;
    callTool('rb_restore_tasks', { tasks: restoreList }).then(() => refreshState());
  });
}

function copyLog(): void {
  const t = getTask(state.selectedId);
  if (!t) return;
  const logs = getFilteredLogs(t);
  const text = logs.map((l) => `${fmtClock(l.ts)}  ${l.text}`).join('\n');
  const done = () => {
    showToast(`已复制 ${logs.length} 行日志`);
    render();
  };
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch {
      // noop
    }
    ta.remove();
    done();
  };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

let settingsSaveTimer: number | null = null;
function persistSettings(patchObj: Partial<RunBoardSettings>, immediate = false): void {
  if (settingsSaveTimer !== null) clearTimeout(settingsSaveTimer);
  const exec = () => {
    callTool<{ settings: RunBoardSettings; storage: StorageStats }>('rb_update_settings', patchObj as Record<string, unknown>).then(
      (res) => {
        if (res?.settings) state.settings = res.settings;
        if (res?.storage) state.storage = res.storage;
        refreshState();
      },
    );
  };
  if (immediate) exec();
  else settingsSaveTimer = window.setTimeout(exec, 250);
}

const ACTIONS: Record<string, (el: HTMLElement, e: Event) => boolean | void> = {
  open: (el) => openTask(el.dataset.id!),
  back: () => backToList(),
  pin: (el) => togglePin(el.dataset.id!),
  delete: (el) => deleteTask(el.dataset.id!),
  filter: (el) => {
    state.filter = el.dataset.filter as UiState['filter'];
    state.visibleCount = PAGE_SIZE;
  },
  'clear-query': () => {
    state.query = '';
    state.visibleCount = PAGE_SIZE;
  },
  'reset-filter': () => {
    state.query = '';
    state.filter = 'all';
    state.visibleCount = PAGE_SIZE;
  },
  'load-more': () => {
    state.visibleCount += PAGE_SIZE;
  },
  'clean-done': () => cleanDone(),
  'open-settings': () => {
    state.settingsOpen = true;
  },
  'close-settings': () => {
    state.settingsOpen = false;
  },
  overlay: (el, e) => {
    if (e.target === el) state.settingsOpen = false;
    else return false;
  },
  'set-days': (el) => {
    state.settings.retentionDays = +(el.dataset.days || 30);
    persistSettings({ retentionDays: state.settings.retentionDays }, true);
  },
  'set-appear-sec': (el) => {
    state.settings.autoAppearSec = Math.max(0, Math.min(60, +(el.dataset.sec ?? 3)));
    persistSettings({ autoAppearSec: state.settings.autoAppearSec }, true);
  },
  'toggle-capture': (el) => {
    const k = el.dataset.keyName as keyof RunBoardSettings['capture'];
    state.settings.capture[k] = !state.settings.capture[k];
    persistSettings({ capture: state.settings.capture }, true);
  },
  'toggle-session': () => {
    state.sessionOpen = !state.sessionOpen;
  },
  'toggle-stage': (el) => {
    const t = getTask(state.selectedId);
    if (!t) return;
    const ex = getExpanded(t);
    const i = +(el.dataset.idx || 0);
    if (ex.has(i)) ex.delete(i);
    else ex.add(i);
  },
  'toggle-all-stages': () => {
    const t = getTask(state.selectedId);
    if (!t) return;
    const ex = getExpanded(t);
    const idxs = t.stages.map((s, i) => (s.children && s.children.length ? i : -1)).filter((i) => i >= 0);
    const allOpen = idxs.every((i) => ex.has(i));
    idxs.forEach((i) => (allOpen ? ex.delete(i) : ex.add(i)));
  },
  'toggle-autoscroll': () => {
    state.autoScroll = !state.autoScroll;
    state.autoScrollLockedOff = !state.autoScroll;
  },
  'clear-log-filter': () => {
    state.logFilter = '';
  },
  'copy-log': () => {
    copyLog();
    return false;
  },
  undo: () => {
    if (state.toast && state.toast.undo) state.toast.undo();
    state.toast = null;
  },
};

appEl.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement)?.closest('[data-action]') as HTMLElement | null;
  if (!el || !appEl.contains(el)) return;
  const fn = ACTIONS[el.dataset.action || ''];
  if (fn && fn(el, e) !== false) render();
});

appEl.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  if ((e.key === 'Enter' || e.key === ' ') && target.classList.contains('card')) {
    e.preventDefault();
    if (target.dataset.id) {
      openTask(target.dataset.id);
      render();
    }
  }
});

appEl.addEventListener('input', (e) => {
  const target = e.target as HTMLInputElement;
  const k = target.dataset.input;
  if (!k) return;
  if (k === 'query') {
    state.query = target.value;
    state.visibleCount = PAGE_SIZE;
  } else if (k === 'logFilter') {
    state.logFilter = target.value;
  } else if (k === 'retentionDays' || k === 'maxDone') {
    const v = parseInt(target.value, 10);
    if (v > 0) {
      state.settings[k] = v;
      persistSettings({ [k]: v });
    }
  } else if (k === 'autoAppearSec') {
    const v = parseInt(target.value, 10);
    if (Number.isFinite(v) && v >= 0 && v <= 60) {
      state.settings.autoAppearSec = v;
      persistSettings({ autoAppearSec: v });
    }
  }
  render();
});

appEl.addEventListener(
  'scroll',
  (e) => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || !el.classList.contains('log')) return;
    if (programmaticScroll) {
      lastLogScrollTop = el.scrollTop;
      return;
    }
    const prevTop = lastLogScrollTop;
    lastLogScrollTop = el.scrollTop;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    if (!atBottom && state.autoScroll && el.scrollTop < prevTop) {
      state.autoScroll = false;
      state.autoScrollLockedOff = false;
      render();
    } else if (atBottom && !state.autoScroll && !state.autoScrollLockedOff && el.scrollTop > prevTop) {
      state.autoScroll = true;
      render();
    }
  },
  true,
);

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (state.settingsOpen) state.settingsOpen = false;
  else if (state.layout === 'narrow' && state.view === 'detail') backToList();
  else return;
  render();
});

new ResizeObserver((entries) => {
  const w = entries[0].contentRect.width;
  const layout = w >= 960 ? 'wide' : 'narrow';
  if (layout !== state.layout) {
    state.layout = layout;
    if (layout === 'narrow') state.view = 'list';
    render();
  }
}).observe(appEl);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshState();
});

window.setInterval(() => {
  if (document.hidden) return;
  if (state.tasks.some(isActive)) render();
}, 1000);

window.setInterval(() => {
  if (!document.hidden && !state.tasks.some(isActive)) render();
}, 30000);

async function boot(): Promise<void> {
  // CRITICAL: register handlers BEFORE await app.connect()
  app.ontoolinput = () => {
    render();
  };
  app.ontoolresult = (result) => {
    const sc = (result?.structuredContent || {}) as { task_id?: string | null; filter?: UiState['filter'] };
    if (sc.filter && FILTERS.some((f) => f.id === sc.filter)) {
      state.filter = sc.filter;
    }
    if (sc.task_id) {
      openTask(sc.task_id);
    }
    refreshState();
  };
  app.onhostcontextchanged = (ctx) => {
    applyHostContext(ctx);
  };

  render();
  try {
    await app.connect();
    applyHostContext(app.getHostContext());
  } catch {
    // Allow standalone rendering if opened outside MCP host during tests
  }
  await refreshState();
}

boot();
