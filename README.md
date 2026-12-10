<div align="center">
  <img src="assets/logo.svg" alt="Run Board logo" width="48" height="48" />
  <h1>Run Board (<code>run-board</code>)</h1>
  <p>Real-time background &amp; remote task monitor for Google Antigravity — track GPU training, remote jobs, file transfers, builds, and long-running scripts.</p>
  <p>
    <img alt="Version" src="https://img.shields.io/badge/version-0.1.9-blue" />
    <img alt="Platform" src="https://img.shields.io/badge/Antigravity-Plugin%20%2B%20MCP%20App-6366f1" />
    <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20-16a34a" />
    <img alt="License" src="https://img.shields.io/badge/license-MIT-green" />
  </p>
  <p><strong>English</strong> | <a href="README.zh-CN.md">简体中文</a></p>
</div>

**Run Board** surfaces every non-trivial command and multi-stage experiment in Antigravity's sidebar (`aux_pane`) and full-page view (`global`), complete with stage trees, nested inner-loop (`Trial` + `Epoch`) progress bars, ETA estimation, transfer speeds, GPU hardware specs, pinned KPIs, highlights, and searchable bounded tail logs.

---

## Screenshots

<p align="center">
  <img src="assets/screenshot-wide-light.png" alt="Run Board full-page view (light theme): GPU training with dual-level Trial/Epoch progress and KPIs" width="100%" />
</p>

<table>
  <tr>
    <td width="38%" align="center">
      <img src="assets/screenshot-sidebar-light.png" alt="Run Board compact sidebar view (aux_pane)" width="100%" />
      <br />
      <sub><strong>Sidebar Mode (<code>aux_pane</code>)</strong> — multi-task cards with live progress &amp; ETA</sub>
    </td>
    <td width="62%" align="center">
      <img src="assets/screenshot-wide-dark.png" alt="Run Board dark theme: rclone transfer telemetry & sparkline" width="100%" />
      <br />
      <sub><strong>Dark Theme</strong> — <code>rclone</code> throughput sparkline, retries, and stage tree</sub>
    </td>
  </tr>
</table>

---

## Highlights

- **Two-Layer Zero-Gap Capture**:
  - **Minimal Instant-Command Denylist (`PreToolUse` Hook)**: Pure read-only commands (`git status`, `ls`, `cat`, `rg`, `nvidia-smi`, `--help`, `colab sessions`, `rclone lsf`) pass through untouched while still preserving normal command approval (`decision: "ask"`).
  - **Runtime Materialization Guard (`deferMs`, default `3s`)**: All other commands are supervised in memory by `rb.cjs` and appear automatically once they run ≥ `autoAppearSec` or emit progress/telemetry — fast helper scripts exit cleanly with zero dashboard clutter.
- **Always-On Rules + On-Demand Skill**:
  - `rules/AGENTS.md` establishes concise contracts (wrap `>10s`/async jobs, emit lightweight progress in outer loops, zero manual `export` env-gating).
  - `skills/run-board/SKILL.md` provides complete schemas only when needed.
- **Deterministic Runtime Environment**: `rb.cjs` unconditionally injects `PYTHONUNBUFFERED=1` (eliminating pipe block-buffering freezes), `RUN_BOARD=1`, `RB_PROGRESS=1`, `RUN_BOARD_TASK_ID`, and `RB_STAGE_PLAN` (`declared` / `observed`).
- **Dual `@@RB` Telemetry Protocol (JSON + Compact One-Liner)**:
  - Structured JSON (`@@RB {...}`) supporting declared multi-stage plans, nested `stage.sub` inner loops, KPIs, highlights, and hardware resources.
  - Ultra-compact one-line shorthand (`@@RB stage 2/6 Holmes 40% acc=82.1%`, `@@RB prog 45/80`, `@@RB kpi ...`, `@@RB hl BEST ...`).
- **Built-In Parsers (Zero Modification Required)**: Automatically extracts `rclone` speeds/ETA/429 retries, `colab` GPU/CU info, `colab_exec_guarded.py` `[RECOVERY]` / `[WATCH]` telemetry, `tqdm`, semantic iteration ratios (`Epoch/Round/Step/Trial/Fold/Model X/Y`), and Python tracebacks.
- **One-Shot Local GPU Spec Detection**: Commands setting `CUDA_VISIBLE_DEVICES` trigger a single async `nvidia-smi` query to display GPU model, card count, and VRAM capacity with zero periodic polling overhead.
- **Responsive MCP App UI**: Master-detail layout (`global`, ≥ 960px) and compact card-to-detail view (`aux_pane` sidebar), DOM morphing, live log filtering, pinned cards, toast Undo, and theme synchronization.
- **Isolated & Bounded Storage**: All state lives in `~/.gemini/antigravity/plugin_data/run-board/` (never inside the plugin directory), capped at 500 log lines / 96 KB per task and configurable retention auto-pruning.

---

## Architecture

```text
  Agent run_command ──▶ PreToolUse (dist/hook.cjs) ──[instant / read-only]──▶ direct shell
                                │
                         [non-instant]
                                ▼
                     node dist/rb.cjs exec/run
                     ├─ injects PYTHONUNBUFFERED=1, RUN_BOARD=1, RUN_BOARD_TASK_ID
                     ├─ parses @@RB JSON / shorthand + rclone / colab / tqdm / tracebacks
                     ├─ materializes card after deferMs (or immediately on telemetry)
                     └─ writes atomic JSON snapshots ──▶ ~/.gemini/antigravity/plugin_data/run-board/tasks/
                                                                      ▲
  Antigravity UI (dist/ui.html) ◀── MCP Apps (dist/server.cjs) ───────┘
```

---

## Prerequisites

- **Node.js 20+** available in `PATH` on the host where the Antigravity agent backend runs.
- Zero external runtime dependencies and zero native compilation required.

---

## Installation

### Option 1: From Release Archive (Recommended)

1. Download `run-board-v0.1.9.zip` from [Releases](https://github.com/ljs-2002/agy-run-board/releases).
2. Extract the `run-board/` folder into Antigravity's global plugins directory on the host where the agent backend executes:
   - **Windows**: `C:\Users\<YourName>\.gemini\config\plugins\run-board\`
   - **macOS / Linux**: `~/.gemini/config/plugins/run-board/`
   - **Remote-SSH**: Extract into `~/.gemini/config/plugins/run-board/` on the **remote server** (not only your local machine).
3. Verify the extracted layout:
   ```text
   run-board/
   ├── plugin.json
   ├── mcp_config.json
   ├── hooks.json
   ├── README.md
   ├── assets/logo.svg
   ├── rules/AGENTS.md
   ├── skills/run-board/SKILL.md
   └── dist/
       ├── server.cjs
       ├── rb.cjs
       ├── hook.cjs
       └── ui.html
   ```
4. Reload MCP servers or restart Antigravity, then open **Run Board** from the left navigation sidebar or side-pane `+` menu.

### Option 2: Build & Sync from Source

```bash
git clone https://github.com/ljs-2002/agy-run-board.git
cd agy-run-board
npm install
npm run build   # Bundles dist/* and syncs to ~/.gemini/config/plugins/run-board/
```

---

## Usage & Telemetry Protocol

### 1. CLI Wrapper (`rb.cjs`)

Each `rb.cjs run` invocation allocates a globally unique plugin task ID (`[run-board] task_id=<id>`) so parallel runs never overwrite each other:

```bash
# Single command or parallel worker with declared stage plan
node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
  --title "A800 Fine-Tune" --source script \
  --stages "Load Data,Train,Eval" \
  -- python train.py --epochs 10

# Sequential multi-step pipeline sharing one card
TASK_ID=$(node ~/.gemini/config/plugins/run-board/dist/rb.cjs init \
  --title "Colab Experiment" --source colab \
  --stages "Upload Data,Train,Download")

node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
  --id "$TASK_ID" --stage "Upload Data" \
  -- rclone copy ./data gdrive:/exp/data --progress
```

Supported `--source` values: `colab | transfer | ssh | build | script` (common aliases like `local` / `python` / `gpu` automatically normalize to `script`).

### 2. Compact One-Line `@@RB` Shorthand

Scripts can emit simple line-based telemetry directly to `stdout`:

```text
@@RB stages Upload, Train, Eval
@@RB stage 2/3 Train 40% acc=82.1%
@@RB stage 2/3 Train done acc=85.0%
@@RB prog 45/80 loss=0.214
@@RB kpi val_acc=93.6% loss=0.214
@@RB hl BEST New best checkpoint F1=89.1%
```

### 3. Structured JSON `@@RB` (With Nested `stage.sub`)

```python
import json

def rb_emit(payload: dict) -> None:
    print("@@RB " + json.dumps(payload, ensure_ascii=False), flush=True)

rb_emit({"stages": [{"name": "DF/day0", "status": "running", "round": {"cur": 7, "total": 8, "unit": "Trial"}}]})
rb_emit({
    "stage": {
        "index": 0,
        "status": "running",
        "round": {"cur": 7, "total": 8, "unit": "Trial"},
        "progress": 0.82,
        "sub": {"label": "Epoch 45/80", "round": {"cur": 45, "total": 80, "unit": "Epoch"}, "progress": 45 / 80},
        "metric": "T7/8 ep 45/80 best_F1=75.85%",
    }
})
```

### 4. Auto-Injected Environment Variables

| Variable | Value | Purpose |
| :--- | :--- | :--- |
| `PYTHONUNBUFFERED` | `1` | Flushes Python `stdout`/`stderr` line-by-line over pipes |
| `RUN_BOARD` | `1` | Signals scripts that Run Board supervision is active |
| `RB_PROGRESS` | `1` | Signals lightweight telemetry output is enabled |
| `RUN_BOARD_TASK_ID` | `<task_id>` | Unique plugin-allocated ID for the active card |
| `RB_STAGE_PLAN` | `declared \| observed` | Indicates whether stages were declared upfront |
| `RCLONE_STATS_LOG_LEVEL` / `RCLONE_STATS` / `RCLONE_STATS_ONE_LINE` | `NOTICE` / `2s` / `true` | Ensures `rclone` emits parseable progress without requiring `-v` or `--progress` |

---

## Settings & Data Isolation

- **Storage Location**: `~/.gemini/antigravity/plugin_data/run-board/` (`tasks/`, `specs/`, `settings.json`, `groups.json`). Nothing personal is written inside the plugin directory, so sharing or reinstalling the plugin never leaks data or loses task history.
- **Configurable in UI Drawer**:
  - Retained days (`retentionDays`, default `30`) & max finished tasks (`maxDone`, default `50`) — pinned and active tasks are never pruned.
  - Auto-capture toggles (`colab`, `rclone`, `longCmd`).
  - Delayed card threshold (`autoAppearSec`, default `3s`, `0s / 3s / 5s / 10s`).

---

## Development & Packaging

```bash
npm install
npm run typecheck   # TypeScript verification
npm run build       # Bundles dist/* (esbuild) & syncs to ~/.gemini/config/plugins/run-board/
npm test            # Runs full unit & MCP E2E suite (31 tests)
npm run pack        # Builds, syncs, and creates release/run-board-v<version>.zip
```

> **Automated Releases (GitHub Actions)**: Pushing a `v*` tag matching `plugin.json` (e.g. `git tag v0.1.9 && git push origin v0.1.9`) triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) to run typecheck/build/tests, pack `run-board-v<version>.zip` + `SHA256SUMS.txt`, and publish the GitHub Release automatically.

### Repository Structure

```text
├── src/
│   ├── shared/     # Shared types, atomic persistent store, @@RB & log parsers
│   ├── cli/        # rb.cjs runner (init, run, exec, emit)
│   ├── hook/       # PreToolUse instant-denylist classifier & spec writer
│   ├── server/     # MCP server exposing open_run_board & app-only state tools
│   └── ui/         # Single-file CSP-safe MCP App UI (HTML/CSS + TypeScript)
├── rules/          # Always-on AGENTS.md contracts
├── skills/         # On-demand run-board SKILL.md reference
├── scripts/        # Zero-dep build (esbuild), local sync, and release packager
└── tests/          # Parser, store, hook, and MCP/CLI end-to-end tests
```

---

## Security & Architecture Notes

- **Approval Preserving Hook**: `dist/hook.cjs` always emits `decision: "ask"` and never auto-approves shell commands.
- **App-Only State Mutations**: All UI state/deletion/settings tools use `visibility: ["app"]`; only `open_run_board` is model-visible.
- **Zero External Requests UI**: `dist/ui.html` inlines all styles and scripts with zero external CDNs, compliant with strict MCP App CSP.

---

## License

[MIT](LICENSE) © 2026 ljs-2002
