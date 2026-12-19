export type TaskSource = 'colab' | 'transfer' | 'ssh' | 'build' | 'script';
export type TaskStatus = 'running' | 'reconnecting' | 'done' | 'failed' | 'queued';
export type StageStatus = 'done' | 'running' | 'pending' | 'failed' | 'skipped';
export type HighlightTag = 'BEST' | 'DONE' | 'EVAL' | 'INFO' | 'WARN' | 'ERROR';
export type LogLevel = 'dim' | 'info' | 'ok' | 'warn' | 'error';
export type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

export interface LogWatchRule {
  regex: string;
  unit?: string;
  target?: 'auto' | 'sub' | 'stage';
  mode?: 'auto' | 'ratio' | 'pct';
}

export interface ProgressSample {
  p: number;
  ts: number;
}

export interface ProgressRateState {
  samples?: ProgressSample[];
  zeroTs?: number;
  lastP: number;
  lastTs: number;
  emaRate?: number;
}

export interface StageRound {
  cur: number;
  total: number;
  unit: string;
}

export interface StageSubProgress {
  label?: string;
  round?: StageRound;
  progress?: number | null;
  eta?: number;
  startedAt?: number;
  progressUpdatedAt?: number;
  rate?: ProgressRateState;
}

export interface StageChild {
  label: string;
  status: StageStatus;
  meta?: string;
  progress?: number | null;
  startedAt?: number;
  dur?: number | null;
}

export interface TaskStage {
  name: string;
  short?: string;
  status: StageStatus;
  kind?: string;
  model?: string;
  kpi?: string;
  dur?: number | null;
  eta?: number;
  est?: number;
  progress?: number | null;
  round?: StageRound;
  sub?: StageSubProgress | null;
  rbManaged?: boolean;
  metric?: string;
  childMode?: 'rounds' | 'list';
  children?: StageChild[];
  startedAt?: number;
  progressUpdatedAt?: number;
  rate?: ProgressRateState;
}

export interface GpuResources {
  kind: 'gpu';
  model: string;
  short: string;
  gpuCount?: number;
  util?: number;
  vramUsed?: number;
  vramTotal: number;
  ramUsed?: number;
  ramTotal?: number;
  cu?: number;
  cuRate?: number;
  channel: 'stream' | 'drive' | 'ssh' | 'local';
  latency?: number;
  heartbeatAgo?: number;
  heartbeatAt?: number;
  region?: string;
  host?: string;
  ip?: string;
  tmux?: string;
}

export interface TransferResources {
  kind: 'transfer';
  speed: number;
  done: number;
  total: number;
  transfers?: number;
  chunk?: string;
  src?: string;
  dest?: string;
  history: number[];
  peak: number;
  avg: number;
  retries: number;
}

export interface ArtifactItem {
  name: string;
  size: string;
  note?: string;
  ic: 'folder' | 'file';
}

export interface ArtifactsResources {
  kind: 'artifacts';
  summary: string;
  items: ArtifactItem[];
}

export type TaskResources = GpuResources | TransferResources | ArtifactsResources;

export interface TaskKpi {
  key: string;
  label: string;
  short?: string;
  value: string;
  delta?: string;
  tone?: Tone;
}

export interface TaskHighlight {
  ts: number;
  tag: HighlightTag;
  text: string;
}

export interface TaskLogLine {
  seq?: number;
  ts: number;
  level: LogLevel;
  text: string;
}

export interface TaskError {
  code: number;
  stageIdx: number;
  short: string;
  trace: string[];
  hot: number[];
  hint?: string;
}

export interface MetaSeg {
  text: string;
  tone?: Tone;
}

export interface TaskRecord {
  id: string;
  title: string;
  source: TaskSource;
  status: TaskStatus;
  pinned: boolean;
  createdAt: number;
  startedAt?: number;
  updatedAt: number;
  elapsed: number;
  eta: number;
  progress: number | null;
  progressUpdatedAt?: number;
  rate?: ProgressRateState;
  session: string;
  command: string;
  pid?: number;
  ownerPid?: number;
  groupKey?: string;
  stagePlan?: 'declared' | 'observed';
  watchRules?: LogWatchRule[];
  resources?: TaskResources | null;
  stages: TaskStage[];
  kpis: TaskKpi[];
  highlights: TaskHighlight[];
  logs: TaskLogLine[];
  logSeq?: number;
  logCount?: number;
  logKB?: number;
  error?: TaskError | null;
  metaLine?: MetaSeg[];
  cardKpi?: string;
  storageKB?: number;
}

export interface CaptureSettings {
  colab: boolean;
  rclone: boolean;
  longCmd: boolean;
}

export interface RunBoardSettings {
  retentionDays: number;
  maxDone: number;
  capture: CaptureSettings;
  longCmdThreshold: number;
  autoAppearSec: number;
}

export interface StorageStats {
  totalKB: number;
  taskCount: number;
  logsKB: number;
  stagesKB: number;
  metaKB: number;
  doneUnpinnedCount: number;
}

export interface ColabMeta {
  cu?: number;
  cuRate?: number;
  updatedAt: number;
  raw?: string;
}

export interface GroupMapEntry {
  taskId: string;
  updatedAt: number;
  source: TaskSource;
}

export interface ExecSpec {
  commandLine: string;
  cwd?: string;
  conversationId?: string;
  toolSummary?: string;
  source?: TaskSource;
  title?: string;
  groupKey?: string;
  stageHint?: string;
  deferMs?: number;
  createdAt: number;
}

export const LOG_CAP = 500;
export const LOG_MAX_BYTES = 96 * 1024;
export const HIGHLIGHTS_CAP = 40;
export const HISTORY_CAP = 40;
export const STORE_VERSION = 1;

export const DEFAULT_SETTINGS: RunBoardSettings = {
  retentionDays: 30,
  maxDone: 50,
  capture: {
    colab: true,
    rclone: true,
    longCmd: true,
  },
  longCmdThreshold: 60,
  autoAppearSec: 3,
};
