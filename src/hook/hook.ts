#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { RunBoardStore, resolveDataDir, resolvePluginRoot } from '../shared/store.js';
import { ExecSpec, RunBoardSettings } from '../shared/types.js';

interface HookInput {
  toolCall?: {
    id?: string;
    name?: string;
    args?: {
      CommandLine?: string;
      WaitMsBeforeAsync?: number;
      IsDaemon?: boolean;
      toolSummary?: string;
    };
  };
  conversationId?: string;
  cwd?: string;
}

export interface HookOutput {
  decision: 'ask';
  overwrite?: {
    CommandLine: string;
  };
}

export interface HookCaptureDecision {
  capture: boolean;
  deferMs?: number;
}

const INTERNAL_OR_HELP_PATTERNS: RegExp[] = [
  /(?:^|\s)--help(?:\s|$)/i,
  /\b(colab|rclone|python(?:\d+(?:\.\d+)?)?|node|npm|pnpm|cargo|uv|git|go|docker)\b[^;&|]*(?:\s-h(?:\s|$)|\shelp(?:\s|$))/i,
  /wait_job\.py/i,
  /lsrpc/i,
  /LanguageServerService/i,
  /RefreshMcpServers/i,
];

const INSTANT_SIMPLE_CMD_RE =
  /^(?:ls|dir|pwd|cd|echo|printf|cat|type|head|tail|rg|grep|egrep|fgrep|findstr|find|fd|which|where|command|stat|wc|sort|uniq|cut|tr|sed|awk|jq|mkdir|rmdir|rm|mv|cp|touch|chmod|chown|ln|readlink|realpath|basename|dirname|env|printenv|export|set|unset|uname|hostname|whoami|id|date|ps|pgrep|df|du|free|uptime|lscpu|nvidia-smi|true|false|test|\[)(?=\s|$)/i;

const INSTANT_PS_CMDLET_RE =
  /^(?:Get-ChildItem|Get-Content|Select-String|Test-Path|Get-Location|Get-Item|Set-Location|New-Item|Remove-Item|Copy-Item|Move-Item|Write-Output|Get-FileHash|ConvertTo-Json|Invoke-RestMethod)(?=\s|$)/i;

const INSTANT_GIT_CMD_RE =
  /^git\s+(?:status|diff|log|branch|show|rev-parse|remote|add|commit|checkout|switch|tag|config|stash|ls-files|describe|shortlog)(?=\s|$)/i;

const INSTANT_VERSION_CMD_RE =
  /^(?:node|npm|pnpm|python(?:\d+(?:\.\d+)?)?|uv|rclone|colab|git|go|cargo|rustc|docker)\s+(?:-v|-V|--version|version)\s*$/i;

const READONLY_COLAB_RE =
  /^colab\b[^;&|]*\s(?:whoami|sessions|session|status|ls|list|info|auth|help)(?=\s|$)/i;

const READONLY_RCLONE_RE =
  /^rclone\b[^;&|]*\s(?:ls|lsf|lsd|cat|version|listremotes|about|size|help)(?=\s|$)/i;

const COLAB_ACTION_RE =
  /\bcolab\b[^;&|]*\s(?:new|exec|run|upload|install|download|stop|usage)(?=\s|$)/i;

const RCLONE_ACTION_RE =
  /\brclone\b[^;&|]*\s(?:copy|copyto|sync|move|moveto|bisync|check|delete|purge)(?=\s|$)/i;

export function splitShellSegments(cmd: string): string[] {
  const segments: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      cur += ch;
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ';' || ch === '|') {
      if (cmd[i + 1] === '|') i++;
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      continue;
    }
    if (ch === '&' && cmd[i + 1] === '&') {
      i++;
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

function stripLeadingEnvAssignments(seg: string): string {
  return seg
    .replace(/^(?:\s*(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)|\$env:[A-Za-z_][A-Za-z0-9_]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s;]+))\s+)+/, '')
    .trim();
}

export function isInstantSegment(rawSeg: string): boolean {
  const seg = stripLeadingEnvAssignments(rawSeg);
  if (!seg) return true;
  if (INSTANT_SIMPLE_CMD_RE.test(seg)) return true;
  if (INSTANT_PS_CMDLET_RE.test(seg)) return true;
  if (INSTANT_GIT_CMD_RE.test(seg)) return true;
  if (INSTANT_VERSION_CMD_RE.test(seg)) return true;
  if (READONLY_COLAB_RE.test(seg) && !COLAB_ACTION_RE.test(seg)) return true;
  if (READONLY_RCLONE_RE.test(seg) && !RCLONE_ACTION_RE.test(seg)) return true;
  return false;
}

export function classifyHookCapture(
  args: NonNullable<NonNullable<HookInput['toolCall']>['args']>,
  settings: RunBoardSettings,
): HookCaptureDecision {
  const cmd = (args.CommandLine || '').trim();
  if (!cmd) return { capture: false };
  if (args.IsDaemon === true) return { capture: false };
  if (/dist[\\/]+rb\.cjs/i.test(cmd)) return { capture: false };

  for (const pat of INTERNAL_OR_HELP_PATTERNS) {
    if (pat.test(cmd)) return { capture: false };
  }

  const segments = splitShellSegments(cmd);
  if (segments.length > 0 && segments.every(isInstantSegment)) {
    return { capture: false };
  }

  const isColabAction =
    /colab_exec_guarded\.py/i.test(cmd) ||
    /colab_runner/i.test(cmd) ||
    COLAB_ACTION_RE.test(cmd);
  if (isColabAction) {
    return { capture: settings.capture.colab };
  }
  if (/\bcolab\b/i.test(cmd) && !segments.some((s) => /\b(python(?:\d+(?:\.\d+)?)?|bash|sh|pytest|node)\b/i.test(s))) {
    return { capture: false };
  }

  const isRcloneAction = RCLONE_ACTION_RE.test(cmd);
  if (isRcloneAction) {
    return { capture: settings.capture.rclone };
  }
  if (/\brclone\b/i.test(cmd) && !segments.some((s) => /\b(python(?:\d+(?:\.\d+)?)?|bash|sh|pytest|node)\b/i.test(s))) {
    return { capture: false };
  }

  if (!settings.capture.longCmd) {
    return { capture: false };
  }

  if (/\b(ssh|scp|rsync)\b/i.test(cmd)) {
    return { capture: true };
  }

  if (typeof args.WaitMsBeforeAsync === 'number' && args.WaitMsBeforeAsync <= 2000) {
    return { capture: true };
  }

  const deferMs = Math.max(0, (settings.autoAppearSec ?? 3) * 1000);
  return deferMs > 0 ? { capture: true, deferMs } : { capture: true };
}

export function shouldCaptureCommand(
  args: NonNullable<NonNullable<HookInput['toolCall']>['args']>,
  settings: RunBoardSettings,
): boolean {
  return classifyHookCapture(args, settings).capture;
}

export function evaluateHookInput(
  input: HookInput,
  pluginRoot: string,
  dataDir?: string,
): HookOutput {
  const args = input?.toolCall?.args;
  if (!args || !args.CommandLine) {
    return { decision: 'ask' };
  }

  const resolvedDataDir = resolveDataDir(dataDir, pluginRoot);
  const store = new RunBoardStore(resolvedDataDir);
  const settings = store.getSettings();

  const decision = classifyHookCapture(args, settings);
  if (!decision.capture) {
    return { decision: 'ask' };
  }

  store.pruneStaleSpecs();
  const specName = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.json`;
  const specPath = path.join(store.specsDir, specName);
  const spec: ExecSpec = {
    commandLine: args.CommandLine,
    cwd: input.cwd,
    conversationId: input.conversationId,
    toolSummary: args.toolSummary,
    deferMs: decision.deferMs,
    createdAt: Date.now(),
  };
  fs.mkdirSync(store.specsDir, { recursive: true });
  fs.writeFileSync(specPath, JSON.stringify(spec), 'utf8');

  const rbPath = path.join(pluginRoot, 'dist', 'rb.cjs').replace(/\\/g, '/');
  const specPosix = specPath.replace(/\\/g, '/');
  return {
    decision: 'ask',
    overwrite: {
      CommandLine: `node "${rbPath}" exec --spec "${specPosix}"`,
    },
  };
}

function main(): void {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    if (!raw.trim()) {
      process.stdout.write(JSON.stringify({ decision: 'ask' }) + '\n');
      return;
    }
    const input = JSON.parse(raw) as HookInput;
    const pluginRoot = resolvePluginRoot(__dirname);
    const out = evaluateHookInput(input, pluginRoot);
    process.stdout.write(JSON.stringify(out) + '\n');
  } catch {
    // Never break run_command if hook encounters malformed input or transient FS error
    process.stdout.write(JSON.stringify({ decision: 'ask' }) + '\n');
  }
}

if (require.main === module) {
  main();
}
