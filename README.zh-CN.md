<div align="center">
  <img src="assets/logo.svg" alt="Run Board logo" width="48" height="48" />
  <h1>Run Board (<code>run-board</code>)</h1>
  <p>面向 Google Antigravity 的实时后台与远端任务看板插件 — 专为 GPU 训练、远端任务、大文件传输、编译构建及长耗时脚本打造。</p>
  <p>
    <img alt="Version" src="https://img.shields.io/badge/version-0.1.9-blue" />
    <img alt="Platform" src="https://img.shields.io/badge/Antigravity-Plugin%20%2B%20MCP%20App-6366f1" />
    <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20-16a34a" />
    <img alt="License" src="https://img.shields.io/badge/license-MIT-green" />
  </p>
  <p><a href="README.md">English</a> | <strong>简体中文</strong></p>
</div>

**Run Board** 将 Antigravity 中的耗时后台与远端任务集中呈现在侧边栏（`aux_pane`）和全屏视图（`global`）中，提供完整阶段树、嵌套循环（如外层 `Trial` + 内层 `Epoch`）双层进度条、ETA 预估、传输速率曲线、GPU 硬件规格、置顶 KPI、关键高亮输出以及可搜索的有界尾部日志。

---

## 界面预览

<p align="center">
  <img src="assets/screenshot-wide-light.png" alt="Run Board 全屏主从视图（浅色主题）：GPU 训练双层 Trial/Epoch 进度与 KPI" width="100%" />
</p>

<table>
  <tr>
    <td width="38%" align="center">
      <img src="assets/screenshot-sidebar-light.png" alt="Run Board 侧边栏视图（aux_pane）" width="100%" />
      <br />
      <sub><strong>侧边栏视图（<code>aux_pane</code>）</strong> — 多任务卡片与实时进度总览</sub>
    </td>
    <td width="62%" align="center">
      <img src="assets/screenshot-wide-dark.png" alt="Run Board 深色主题：rclone 传输速率曲线与阶段树" width="100%" />
      <br />
      <sub><strong>深色主题</strong> — <code>rclone</code> 传输速率曲线、重试告警与阶段进度</sub>
    </td>
  </tr>
</table>

---

## 核心特性

- **双层零漏捕获架构**：
  - **极简即时命令排除表（`PreToolUse` Hook）**：纯只读或瞬时命令（`git status`、`ls`、`cat`、`rg`、`nvidia-smi`、`--help`、`colab sessions`、`rclone lsf` 等）直接放行，同时保留正常的命令审批安全边界（`decision: "ask"`）。
  - **运行时延迟落盘阈值（`deferMs`，默认 `3s`）**：其余所有命令均由 `rb.cjs` 在内存中监管，运行满阈值或提前输出进度/遥测时立即出卡；瞬时辅助脚本静默退出，不在看板留下垃圾卡片。
- **常驻轻量约束 + 按需详情技能**：
  - `rules/AGENTS.md` 固化三条极简硬契约（预计 >10s 异步任务显式使用 `rb.cjs run --stages`、含外层循环的脚本默认输出轻量进度、零手工 `export` 环境变量门控）。
  - `skills/run-board/SKILL.md` 按需加载完整字段协议，不膨胀日常上下文。
- **确定性环境变量自动注入**：`rb.cjs` 在拉起子进程时无条件自动注入 `PYTHONUNBUFFERED=1`（根治 Python 管道块缓冲导致的日志假死）、`RUN_BOARD=1`、`RB_PROGRESS=1`、`RUN_BOARD_TASK_ID` 与 `RB_STAGE_PLAN`（`declared` / `observed`）。
- **双模 `@@RB` 遥测协议（JSON + 单行简写）**：
  - **结构化 JSON（`@@RB {...}`）**：完整支持预声明阶段计划、`stage.sub` 嵌套子循环进度、KPI、Highlight 与资源字段。
  - **极简单行文本简写**：支持 `@@RB stage 2/6 Holmes 40% acc=82.1%`、`@@RB prog 45/80`、`@@RB kpi ...`、`@@RB hl BEST ...`，降低临时脚本接入成本。
- **零侵入内置解析器**：无需改动 `colab-runner` 或外部 CLI，自动识别 `rclone` 速率/剩余流量/ETA/429 重试、`colab` GPU/算力余额、`colab_exec_guarded.py` `[RECOVERY]` / `[WATCH]` 心跳、`tqdm`、带语义词的迭代进度（`Epoch/Round/Step/Trial/Fold/Model X/Y`）以及 Python `Traceback`。
- **一次性本地 GPU 硬件规格探测**：识别 `CUDA_VISIBLE_DEVICES` 时在建卡时异步查询一次 `nvidia-smi`，自动展示 GPU 型号、卡数与显存容量，不做后台定时轮询。
- **响应式 MCP App 界面**：全屏主从双栏（`global`，`≥ 960px`）与紧凑侧边栏卡片跳转视图（`aux_pane`），支持键控 DOM 增量更新、日志实时过滤与自动滚底、置顶防清理、Toast 撤销删除与宿主主题同步。
- **数据隔离与自动清理**：所有状态保存在 `~/.gemini/antigravity/plugin_data/run-board/`（与插件安装目录完全隔离），单任务尾部日志上限 500 行 / 96 KB，支持按天数与数量自动清理（保留置顶及运行中任务）。

---

## 工作流架构

```text
  Agent run_command ──▶ PreToolUse (dist/hook.cjs) ──[即时/只读命令]──▶ 直接执行原命令
                                │
                          [非即时命令]
                                ▼
                     node dist/rb.cjs exec/run
                     ├─ 自动注入 PYTHONUNBUFFERED=1, RUN_BOARD=1, RUN_BOARD_TASK_ID
                     ├─ 解析 @@RB JSON/简写 + rclone / colab / tqdm / Python Traceback
                     ├─ 运行满 deferMs（或收到遥测信号）立即落盘建卡
                     └─ 原子写入快照 ──▶ ~/.gemini/antigravity/plugin_data/run-board/tasks/
                                                                      ▲
  Antigravity 界面 (dist/ui.html) ◀── MCP Apps (dist/server.cjs) ─────┘
```

---

## 环境要求

- Agent 后端所在宿主机 `PATH` 中需有 **Node.js 20+**。
- 面向终端用户 **零原生编译、零 `npm install` 依赖**，开箱即用。

---

## 安装方式

### 方式一：通过 Release 压缩包安装（推荐）

1. 从 [Releases](https://github.com/ljs-2002/agy-run-board/releases) 页面下载 `run-board-v0.1.9.zip`。
2. 将压缩包内的 `run-board/` 文件夹解压到 **Agent 后端实际运行机器** 的 Antigravity 全局插件目录中：
   - **Windows**：`C:\Users\<你的用户名>\.gemini\config\plugins\run-board\`
   - **macOS / Linux**：`~/.gemini/config/plugins/run-board/`
   - **Remote-SSH 远端开发**：务必解压到 **远端服务器** 的 `~/.gemini/config/plugins/run-board/`（仅装在本地笔记本上不会触发远端 Hook 与后端观测）。
3. 确认目录结构包含：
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
4. 刷新 MCP 服务器或重启 Antigravity，然后从左侧栏或侧边面板 `+` 菜单打开 **Run Board**。

### 方式二：从源码构建并同步到本地插件目录

```bash
git clone https://github.com/ljs-2002/agy-run-board.git
cd agy-run-board
npm install
npm run build   # 打包 dist/* 并自动同步至 ~/.gemini/config/plugins/run-board/
```

---

## 使用与遥测协议

### 1. 命令行包装器（`rb.cjs`）

每次 `rb.cjs run` 都会由插件分配全局唯一任务 ID（输出 `[run-board] task_id=<id>`），多个并行任务天然各自成卡、互不覆盖：

```bash
# 单命令或并行 worker（预声明完整阶段计划）
node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
  --title "A800 Fine-Tune" --source script \
  --stages "Load Data,Train,Eval" \
  -- python train.py --epochs 10

# 多步串行命令合并到同一张卡片
TASK_ID=$(node ~/.gemini/config/plugins/run-board/dist/rb.cjs init \
  --title "Colab Experiment" --source colab \
  --stages "Upload Data,Train,Download")

node ~/.gemini/config/plugins/run-board/dist/rb.cjs run \
  --id "$TASK_ID" --stage "Upload Data" \
  -- rclone copy ./data gdrive:/exp/data --progress
```

合法 `--source`：`colab | transfer | ssh | build | script`（兼容 `local`、`python`、`gpu` 等常见别名，自动归一化为 `script`）。

### 2. 单行 `@@RB` 文本简写

适合临时或轻量脚本直接 `print` 到 `stdout`：

```text
@@RB stages Upload, Train, Eval
@@RB stage 2/3 Train 40% acc=82.1%
@@RB stage 2/3 Train done acc=85.0%
@@RB prog 45/80 loss=0.214
@@RB kpi val_acc=93.6% loss=0.214
@@RB hl BEST New best checkpoint F1=89.1%
```

### 3. 结构化 JSON `@@RB`（支持嵌套 `stage.sub`）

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

### 4. 自动注入环境变量

| 变量名 | 值 | 作用 |
| :--- | :--- | :--- |
| `PYTHONUNBUFFERED` | `1` | 强制 Python 行缓冲输出，避免管道阻塞导致日志不更新 |
| `RUN_BOARD` | `1` | 告知脚本当前处于 Run Board 监控下 |
| `RB_PROGRESS` | `1` | 启用轻量进度上报标识 |
| `RUN_BOARD_TASK_ID` | `<task_id>` | 当前任务卡片对应的插件唯一 ID |
| `RB_STAGE_PLAN` | `declared \| observed` | 指示外层 CLI 是否已预声明完整阶段计划 |
| `RCLONE_STATS_LOG_LEVEL` / `RCLONE_STATS` / `RCLONE_STATS_ONE_LINE` | `NOTICE` / `2s` / `true` | 让 `rclone` 即使未显式传 `-v`/`--progress` 也能默认输出可解析速率与进度 |

---

## 设置与数据隔离

- **存储位置**：`~/.gemini/antigravity/plugin_data/run-board/`（`tasks/`、`specs/`、`settings.json`、`groups.json`）。插件代码目录零个人数据写入，升级或分享安装包均不会泄露个人记录。
- **可在设置抽屉调整**：
  - 已完成任务保留天数（`retentionDays`，默认 `30` 天）与最大保留数（`maxDone`，默认 `50` 条；置顶及运行中任务永不被清理）。
  - 自动捕获开关（`colab`、`rclone`、`longCmd`）。
  - 延迟出卡阈值（`autoAppearSec`，默认 `3` 秒，可选 `0s / 3s / 5s / 10s` 或自定义）。

---

## 本地开发、测试与自动发版

```bash
npm install
npm run typecheck   # TypeScript 类型检查
npm run build       # 使用 esbuild 构建 dist/* 并同步至本机插件目录
npm test            # 运行全部单测与 MCP 端到端测试（31 项）
npm run pack        # 构建、同步并生成 release/run-board-v<version>.zip
```

> **GitHub Actions 自动 CI/CD**：
> - 每次 `push` / PR 到 `main` 分支会触发 [`.github/workflows/ci.yml`](.github/workflows/ci.yml) 在 Ubuntu 与 Windows 双平台运行 `typecheck`、`build:only` 与全部测试。
> - 推送与 `plugin.json` 版本号一致的 `v*` 标签（例如 `git tag v0.1.9 && git push origin v0.1.9`）会自动触发 [`.github/workflows/release.yml`](.github/workflows/release.yml) 完成测试、打包 `run-board-v<version>.zip` 与 `SHA256SUMS.txt` 并发布 GitHub Release。

### 仓库结构

```text
├── src/
│   ├── shared/     # 公共类型定义、原子持久化存储、@@RB 与日志解析器
│   ├── cli/        # rb.cjs 运行器（init, run, exec, emit）
│   ├── hook/       # PreToolUse 即时命令排除与延迟捕获分类器
│   ├── server/     # MCP 服务端（暴露 open_run_board 与 app-only 状态工具）
│   └── ui/         # 单文件 CSP 安全 MCP App 界面（HTML/CSS + TypeScript）
├── rules/          # 常驻精简规则 AGENTS.md
├── skills/         # 按需加载的 run-board SKILL.md
├── scripts/        # esbuild 构建、本地同步与零依赖 ZIP 打包脚本
├── .github/        # GitHub Actions CI 与 Release 自动发版工作流
└── tests/          # parser、store、hook 与 MCP/CLI 端到端回归测试
```

---

## 安全与架构护栏

- **审批流零绕过**：`dist/hook.cjs` 始终返回 `decision: "ask"`，绝不自动放行命令审批。
- **App-Only 数据隔离**：任务删除、置顶、设置修改等接口均使用 `visibility: ["app"]`，仅 `open_run_board` 对模型可见。
- **零外链前端包**：`dist/ui.html` 全量内联样式与脚本，严格满足 MCP App CSP 规范。

---

## 开源协议

基于 [MIT](LICENSE) 协议开源。© 2026 ljs-2002
