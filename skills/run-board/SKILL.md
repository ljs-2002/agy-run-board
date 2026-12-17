---
name: run-board
description: >-
  ALWAYS load before launching any GPU job, training, evaluation, benchmark,
  test suite, hyperparameter sweep, colab-runner job, rclone transfer, SSH run,
  or local build so the run appears in the Antigravity Run Board sidebar with
  an upfront stage plan and live progress via rb.cjs / @@RB.
---

# Run Board Integration

`run-board` automatically captures non-instant commands via its `PreToolUse` hook (`hooks.json`) once they run for `autoAppearSec` (default `3s`) or emit progress, and displays live cards in the **Run Board** sidebar (`aux_pane`) or full-page view (`global`).

## 0. Always Wrap Agent-Launched Runs with `rb.cjs`

The `PreToolUse` hook acts as a zero-gap safety net for any command running `>= 3s`, while **explicitly wrapping** experiments, GPU runs, benchmarks, test suites, or multi-step pipelines with `rb.cjs` + `@@RB` gives the user clean titles, a complete stage plan, accurate ETA, and KPIs from second 0. Prefer:

```bash
node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
  --title "Human-Readable Job Title" --source script \
  --stages "Stage A,Stage B" \
  -- python3 your_script.py
```

### Auto-Injected Environment Variables (`rb.cjs`)

Whether launched explicitly via `rb.cjs run` or captured by the hook (`rb.cjs exec`), `rb.cjs` unconditionally injects:
- `PYTHONUNBUFFERED=1` (prevents Python pipe block-buffering)
- `RUN_BOARD=1`, `RB_PROGRESS=1`
- `RUN_BOARD_TASK_ID=<id>`
- `RB_STAGE_PLAN=declared|observed`
- `RCLONE_STATS_LOG_LEVEL=NOTICE`, `RCLONE_STATS=2s`, `RCLONE_STATS_ONE_LINE=true` (ensures `rclone` emits parseable progress without requiring `-v` or `--progress`)

Scripts should detect `RUN_BOARD=1` (or emit unconditionally) and never depend on manual `export` flags.

For all long-running tasks (`>10s` or async), always enable pipe-friendly progress output — keep native progress enabled for CLI tools (`rclone`, `rsync --info=progress2` preferred over `scp`, `curl` default meter without `-s`, `wget` default/`--progress=bar:force`, `git --progress`, `pytest -v`, etc.) and emit lightweight logs or `@@RB` / `tqdm` progress in scripts and multi-step shell pipelines instead of running silently.

## 1. Plugin-Assigned Task IDs (Zero Collision by Default)

1. **Default & parallel runs — omit `--id`, `--group`, and `--merge-key`**:
   - Simply run `rb.cjs run --title "..." --source <source> -- <cmd...>` (or let the hook wrap automatically).
   - The plugin allocates a globally unique ID, logs `[run-board] task_id=<id>` to stderr, and binds all `@@RB {...}` stdout lines from that process to its own card.
   - Running parallel jobs (e.g. local GPU + Colab #1 + Colab #2) without `--id`/`--group` guarantees independent cards.
2. **Multi-step sequential single card — request an ID first with `init`**:
   - When multiple sequential commands should update **one** card, call `rb.cjs init` first to get a plugin-assigned ID, then pass `--id "$TASK_ID"` to each subsequent step (or `rb.cjs emit`).
   - **Never** share the same `--id`, `--merge-key`, or `--group` across concurrent/parallel tasks.
3. **Valid `--source` enum**:
   - Allowed values: `colab | transfer | ssh | build | script`.
   - Local GPU / Python scripts **must** use `--source script` (not `local`).

## 2. Declaring the Complete Stage Plan (Required for `rb.cjs` & `@@RB`)

`run-board` **never hardcodes stages** for Colab or any task type.

- **Mandatory upfront full plan**: Whenever you invoke `rb.cjs` (`init`/`run`) or write `@@RB` telemetry in a script, you **MUST declare the complete planned stage list upfront** before emitting any per-stage progress update:
  - **CLI upfront declaration** (`--stages` or `--stages-json` on `init` or `run`):
    ```bash
    TASK_ID=$(node ~/.gemini/config/plugins/run-board/dist/rb.cjs init \
      --title "3-Model Compare" --source colab \
      --stages "Upload Data,Model 1 Train,Model 1 Eval,Model 2 Train,Model 2 Eval")

    node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
      --id "$TASK_ID" --stage "Upload Data" \
      -- rclone copy ./data gdrive:/exp/data --progress
    ```
  - **In-script upfront JSON declaration**: Print `@@RB {"stages": [{"name": "...", "status": "pending"}, ...]}` listing **all** planned stages at startup before entering stage 0.
- **Explicit stage transitions**: Upon entering each stage, **MUST** emit `status: "running"` (e.g. `@@RB {"stage": {"index": i, "status": "running", ...}}`), and emit `status: "done"` (or `"failed"`) when finishing it. Never append ad-hoc `done` stages without an upfront plan, which leaves remaining stages invisible to the user.
- **Single-owner stage hierarchy**: Only one layer may own top-level stages on a card. When an outer wrapper declares `--stages` (or `rb.cjs init --stages ...`), inner scripts MUST report nested progress via `stage.sub` or `--watch-log ... --watch-target sub` instead of emitting separate top-level `@@RB stage` names; conversely, if the inner script manages its own full `@@RB {"stages": [...]}`, omit `--stages` on the outer `rb.cjs run` call.
- *(Unmodified third-party commands captured automatically by the hook, such as raw `rclone` or `colab exec`, still fall back silently to auto-observed mode.)*

### Parallel Multi-Worker Example

```bash
# Worker 1: Local GPU
node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
  --title "Local GPU1: ResNet50" --source script \
  -- python train.py --gpu 1

# Worker 2: Colab L4 #1
node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
  --title "Colab L4 #1: ConvNeXt" --source colab \
  -- python3 colab_exec_guarded.py --session w2_l4_1 ...
```

## 3. Fine-Grained & Two-Level Progress Reporting (`@@RB`)

Remote or local scripts (including `colab-runner` jobs without modifying `colab-runner`) can print single-line JSON prefixed with `@@RB ` to stdout:

```python
import json

def rb_emit(payload: dict) -> None:
    print("@@RB " + json.dumps(payload, ensure_ascii=False), flush=True)
```

### Nested Outer Stage + Inner Loop (`stage.sub`)

When a stage has nested loops (for example `Trial 7/8` on the outer stage and `Epoch 45/80` inside each trial), report the **stage's** overall progress & stage ETA on `stage` (`round`, `progress`, `eta`) and the **inner loop's** progress & inner ETA on `stage.sub` so the two bars never overwrite each other:

```python
rb_emit({
    "stage": {
        "index": 0,
        "status": "running",
        "round": {"cur": 7, "total": 8, "unit": "Trial"},
        "progress": 0.82,
        "eta": 50,
        "sub": {
            "label": "Epoch 45/80",
            "round": {"cur": 45, "total": 80, "unit": "Epoch"},
            "progress": 45 / 80,
            "eta": 18,
        },
        "metric": "T7/8 ep 45/80 best_F1=75.85%",
    }
})
```

Plain stdout lines like `ep 45/80` inside an active `Trial` stage are also automatically routed into `stage.sub` without overwriting the outer stage's progress or ETA.

### Compact One-Line `@@RB` Shorthand

For quick scripts where full JSON payloads are verbose, single-line text syntax is also supported alongside `@@RB {...}` JSON:
- `@@RB stages Upload, Train, Eval`
- `@@RB stage 2/3 Train 40% acc=82.1%` / `@@RB stage 2/3 Train done acc=85.0%`
- `@@RB prog 45/80 loss=0.214` (or `@@RB prog 60%`)
- `@@RB kpi val_acc=93.6% loss=0.214`
- `@@RB hl BEST F1=89.1% on day0`

### Supported `@@RB` Fields

- **Task metadata**: `{"title": "3-Model Compare", "source": "colab", "progress": 0.45, "eta": 620}` (`progress` accepts `0..1` or `0..100`).
- **Declare stage tree**:
  `{"stages": [{"name": "Model 1 Train", "short": "M1 Train", "status": "pending", "round": {"cur": 0, "total": 10, "unit": "Epoch"}}]}`
- **Update a stage (by `index` or `name`)**:
  `{"stage": {"index": 0, "status": "running", "progress": 0.6, "eta": 240, "round": {"cur": 6, "total": 10, "unit": "Epoch"}, "sub": {...}, "metric": "loss 0.214"}}`
- **Nested sub-items inside a stage**:
  `{"stage": {"index": 0, "children": [{"label": "Epoch 1", "status": "done", "meta": "acc 88.2%"}]}}`
- **KPIs & highlights**:
  - `{"kpi": {"key": "val_acc", "label": "val_acc", "value": "93.6%", "delta": "+1.5%", "tone": "success"}}`
  - `{"highlight": {"tag": "BEST", "text": "ConvNeXt epoch 5 val_acc=93.6%"}}` (or `::rb-highlight:: ...`)
- **Resources**:
  - `{"resources": {"kind": "gpu", "model": "NVIDIA A100-SXM4-40GB", "short": "A100 40G", "util": 88, "vramUsed": 26.4, "vramTotal": 40}}` (local `--source script` tasks default to `channel: "local"` → `Local GPU / 本机直连`).

### Declarative Log Regex Registration (`--watch-log` / `@@RB watch`)

When existing code or a CLI tool already emits progress logs in a custom format (or you add a single print once per epoch/block/step without refactoring library signatures), register a regex so `rb.cjs` parses progress and ETA automatically (native `rclone`, `rsync`, `curl`, `wget`, `scp`, and `tqdm` are already built in and do **not** need `--watch-log`):

- Capture either `(cur, total)` (e.g. `(\d+)/(\d+)` or named `(?<cur>\d+)...(?<total>\d+)`) or a single percentage `(pct)` (e.g. `(\d+(?:\.\d+)?)%`), plus optional `(?<metric>...)`.
- CLI flags (`--watch-log` may be repeated; `::Unit::sub` or JSON overrides are also supported):
  ```bash
  # Inner-loop custom log automatically routed into stage.sub alongside outer @@RB stages
  node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
    --title "Periodic DA Eval" --source script --stages "Method 1,Method 2" \
    --watch-log '\[DA\] block=(\d+)/(\d+)' --watch-unit Block --watch-target sub \
    -- python3 diag.py

  # Custom CLI tool emitting percentage progress
  node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
    --title "Custom Tool" --source script \
    --watch-log 'done:\s*(\d+(?:\.\d+)?)%' --watch-unit Progress \
    -- my_cli_tool --verbose
  ```
- Dynamic in-script registration: print `@@RB watch \[DA\] block=(\d+)/(\d+) unit=Block target=sub` or `@@RB {"watch":{"regex":"...","unit":"Block","target":"sub"}}`.

## 4. Direct Update (`emit`)

Push a direct state update onto a plugin-allocated task ID without wrapping a subprocess:

```bash
node ~/.gemini/config/plugins/run-board/dist/rb.cjs emit --id "$TASK_ID" --json '{"progress": 0.5}'
```
