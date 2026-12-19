import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTsModule } from './helper.mjs';

const { LineTelemetryParser, inferLogLevel, pushLogLine } = loadTsModule('src/shared/parser.ts');

function makeTask(overrides = {}) {
  return {
    id: 't_test',
    title: 'Test Task',
    source: 'colab',
    status: 'running',
    pinned: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    elapsed: 0,
    eta: 0,
    progress: 0,
    session: 'session: test',
    command: 'python train.py',
    resources: null,
    stages: [{ name: 'Train', status: 'running', progress: 0 }],
    kpis: [],
    highlights: [],
    logs: [],
    ...overrides,
  };
}

test('parses @@RB stage tree, round, KPIs, and highlights', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask();

  parser.parseLine(
    task,
    '@@RB {"title":"3-Model Compare","stages":[{"name":"Upload","status":"done","dur":40},{"name":"M1 Train","status":"running","round":{"cur":0,"total":5,"unit":"Epoch"}}]}',
  );
  assert.equal(task.title, '3-Model Compare');
  assert.equal(task.stages.length, 2);
  assert.equal(task.stages[1].children.length, 5);

  parser.parseLine(
    task,
    '@@RB {"stage":{"index":1,"progress":0.6,"eta":120,"round":{"cur":3,"total":5,"unit":"Epoch"},"metric":"loss 0.214"},"kpi":{"key":"val_acc","label":"val_acc","value":"93.6%","tone":"success"},"highlight":{"tag":"BEST","text":"epoch 3 best"}}',
  );
  assert.equal(task.stages[1].round.cur, 3);
  assert.equal(task.stages[1].children[0].status, 'done');
  assert.equal(task.stages[1].children[2].status, 'running');
  assert.equal(task.kpis[0].value, '93.6%');
  assert.equal(task.highlights[0].tag, 'BEST');
});

test('parses rclone progress lines and 429 retry warnings', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ source: 'transfer' });

  parser.parseLine(task, 'Transferred: 8.20 GiB / 12.80 GiB, 64%, 52.4 MiB/s, ETA 1m32s');
  assert.equal(task.resources.kind, 'transfer');
  assert.equal(task.resources.done, 8.2);
  assert.equal(task.resources.total, 12.8);
  assert.equal(task.resources.speed, 52.4);
  assert.equal(task.eta, 92);
  assert.ok(task.progress > 0.63 && task.progress < 0.65);

  parser.parseLine(task, 'chunk 87: googleapi: Error 429: rateLimitExceeded · retry 1/10 in 2s');
  assert.equal(task.resources.retries, 1);
  assert.equal(task.highlights[0].tag, 'WARN');
});

test('parses colab_exec_guarded recovery, WATCH gpu stats, tqdm, Epoch X/Y, and Traceback', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stagePlan: 'declared' });

  parser.parseLine(task, '[colab] runtime allocated · NVIDIA A100-SXM4-40GB');
  assert.equal(task.resources.kind, 'gpu');
  assert.equal(task.resources.short, 'A100 40G');

  parser.parseLine(task, '[RECOVERY] colab exec exited (rc=1). Switching to non-blocking Drive/session watch mode...');
  assert.equal(task.status, 'reconnecting');
  assert.equal(task.resources.channel, 'drive');

  parser.parseLine(task, '[WATCH] session=active, elapsed=125.4s, child_alive=True, gpu=88% (26400/40960MB), log_bytes=999');
  assert.equal(task.resources.util, 88);
  assert.equal(task.resources.vramUsed, 25.8);
  assert.equal(task.resources.vramTotal, 40);
  assert.equal(task.elapsed, 125);

  parser.parseLine(task, 'Epoch 4/10 loss=0.312 val_acc=91.2%');
  assert.equal(task.stages[0].round.cur, 4);
  assert.equal(task.stages[0].round.total, 10);
  assert.equal(task.kpis.find((k) => k.key === 'train_loss').value, '0.312');
  assert.equal(task.kpis.find((k) => k.key === 'val_acc').value, '91.2%');

  parser.parseLine(task, '60%|██████    | 600/1000 [01:00<00:40, 10.0it/s]');
  assert.equal(task.stages[0].round.unit, 'Epoch');
  assert.equal(task.stages[0].sub.round.unit, 'Step');
  assert.equal(task.stages[0].sub.eta, 40);

  parser.parseLine(task, 'Traceback (most recent call last):');
  parser.parseLine(task, '  File "train.py", line 10, in <module>');
  parser.parseLine(task, "KeyError: 'uid'");
  assert.ok(task.error);
  assert.equal(task.error.short, "KeyError: 'uid'");
  assert.equal(task.error.trace.length, 3);
});

test('dynamically observes Colab stages from real logs without hardcoded future steps', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stages: [], progress: null, stagePlan: 'observed' });

  parser.parseLine(task, "[colab] Creating session 'tta_tune_ares_w2'...");
  assert.equal(task.stages.length, 1);
  assert.equal(task.stages[0].name, '创建 Colab 会话');
  assert.equal(task.stages[0].status, 'running');
  assert.equal(task.progress, null);

  parser.parseLine(task, '[colab] Session READY.');
  assert.equal(task.stages[0].status, 'done');

  parser.parseLine(task, "[colab] Uploaded './tmp_scratch/colab/code.tar.gz' to '/tmp/code.tar.gz'");
  parser.parseLine(task, "[colab] Uploaded './tmp_scratch/colab/job.json' to '/tmp/colab_job.json'");
  assert.equal(task.stages.length, 2);
  assert.equal(task.stages[1].name, '上传文件到 Colab');
  assert.equal(task.stages[1].status, 'running');
  assert.ok(task.stages[1].metric.includes('已上传 2 个文件'));

  parser.parseLine(task, "[2026-12-09T07:10:23Z] Starting synchronous `colab exec` for session 'tta_tune_ares_w2'...");
  assert.equal(task.stages.length, 3);
  assert.equal(task.stages[1].status, 'done');
  assert.equal(task.stages[2].name, '初始化远端环境');
  assert.equal(task.stages[2].status, 'running');

  parser.parseLine(task, '[2026-12-09T07:06:06Z] rclone not found; attempting apt-get installation...');
  assert.equal(task.stages.length, 4);
  assert.equal(task.stages[2].status, 'done');
  assert.equal(task.stages[3].name, '安装 rclone');
  assert.equal(task.stages[3].status, 'running');
  assert.equal(task.progress, null); // no fake % while installing rclone

  parser.parseLine(task, '[2026-12-09T07:06:30Z] Pulling Drive data (copy): gdrive:/data -> /content/data');
  assert.equal(task.stages.length, 5);
  assert.equal(task.stages[3].status, 'done');
  assert.equal(task.stages[4].name, '拉取 Drive 数据');
  assert.equal(task.stages[4].status, 'running');

  parser.parseLine(task, '[2026-12-09T07:07:10Z] Launching command in /content/work: ["python3", "train.py"]');
  assert.equal(task.stages.length, 6);
  assert.equal(task.stages[4].status, 'done');
  assert.equal(task.stages[5].name, '执行实验 / 训练');
  assert.equal(task.stages[5].status, 'running');

  parser.parseLine(task, 'Epoch 1/3 loss=0.450');
  assert.equal(task.stages[5].round.cur, 1);
  assert.equal(task.stages[5].round.total, 3);
  assert.ok(task.progress > 0.32 && task.progress < 0.34);

  parser.parseLine(task, '[2026-12-09T07:15:00Z] Uploading output_dir -> gdrive:/runs/w2 (attempt 1/3)');
  assert.equal(task.stages.length, 7);
  assert.equal(task.stages[5].status, 'done');
  assert.equal(task.stages[6].name, '回传结果到 Drive');

  parser.parseLine(task, '[2026-12-09T07:15:20Z] Calling google.colab.runtime.unassign() to release Colab VM immediately...');
  assert.equal(task.stages.length, 8);
  assert.equal(task.stages[6].status, 'done');
  assert.equal(task.stages[7].name, '释放 Colab Runtime');
});

test('skips non-occurring steps in observed mode (e.g. Found rclone at without apt-get)', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stages: [], progress: null, stagePlan: 'observed' });

  parser.parseLine(task, "[2026-12-09T07:10:23Z] Starting synchronous `colab exec` for session 's1'...");
  parser.parseLine(task, '[2026-12-09T07:10:25Z] Found rclone at /usr/bin/rclone');
  parser.parseLine(task, '[2026-12-09T07:10:26Z] Launching command in /content/work: ["python3", "eval.py"]');

  assert.equal(task.stages.some((s) => s.name === '安装 rclone'), false);
  assert.equal(task.stages.some((s) => s.name === '拉取 Drive 数据'), false);
  assert.equal(task.stages.length, 2);
  assert.equal(task.stages[1].name, '执行实验 / 训练');
});

test('routes nested inner ep X/Y into stage.sub without ping-ponging outer Trial progress/ETA', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stages: [], stagePlan: 'observed' });

  parser.parseLine(
    task,
    '@@RB {"stages":[{"name":"DF/day0","status":"running","round":{"cur":7,"total":8,"unit":"Trial"},"progress":0.82,"eta":50,"metric":"T7/8 ep 44/80 best_F1=75.85%"}]}',
    5000,
  );
  assert.equal(task.stagePlan, 'declared');
  assert.equal(task.stages[0].round.cur, 7);
  assert.equal(task.stages[0].progress, 0.82);
  assert.equal(task.stages[0].eta, 50);

  // Plain stdout line from inner epoch loop arrives
  parser.parseLine(task, 'T7/8 ep 45/80 loss=0.312 best_F1=75.85%', 10000);
  // Outer stage MUST stay Trial 7/8, 82%, ETA 50s, metric preserved!
  assert.equal(task.stages[0].round.unit, 'Trial');
  assert.equal(task.stages[0].round.cur, 7);
  assert.equal(task.stages[0].progress, 0.82);
  assert.equal(task.stages[0].eta, 50);
  assert.equal(task.stages[0].metric, 'T7/8 ep 44/80 best_F1=75.85%');
  // Inner loop routed to stage.sub
  assert.ok(task.stages[0].sub);
  assert.equal(task.stages[0].sub.round.unit, 'Epoch');
  assert.equal(task.stages[0].sub.round.cur, 45);
  assert.equal(task.stages[0].sub.round.total, 80);
  assert.equal(task.stages[0].sub.progress, 45 / 80);

  // Subsequent epoch computes inner ETA independently
  parser.parseLine(task, 'T7/8 ep 50/80 loss=0.290', 15000);
  assert.equal(task.stages[0].sub.round.cur, 50);
  assert.ok(task.stages[0].sub.eta > 0);
  assert.equal(task.stages[0].eta, 50);

  // Advancing outer Trial resets inner sub cleanly
  parser.parseLine(
    task,
    '@@RB {"stage":{"index":0,"round":{"cur":8,"total":8,"unit":"Trial"},"progress":0.9,"eta":20}}',
    20000,
  );
  assert.equal(task.stages[0].round.cur, 8);
  assert.equal(task.stages[0].sub, undefined);
});

test('custom @@RB stage trees are not overwritten by Colab setup log lines', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask();

  parser.parseLine(
    task,
    '@@RB {"stages":[{"name":"Custom Phase A","status":"running"},{"name":"Custom Phase B","status":"pending"}]}',
  );
  parser.parseLine(task, "[2026-12-09T07:10:23Z] Starting synchronous `colab exec` for session 's1'...");
  parser.parseLine(task, '[2026-12-09T07:06:06Z] rclone not found; attempting apt-get installation...');

  assert.equal(task.stagePlan, 'declared');
  assert.equal(task.stages.length, 2);
  assert.equal(task.stages[0].name, 'Custom Phase A');
  assert.equal(task.stages[0].status, 'running');
  assert.equal(task.stages[1].status, 'pending');
});

test('auto-estimates task/stage/sub ETA for @@RB-only streams omitting eta and extracts ep X/Y from metric', () => {
  const parser = new LineTelemetryParser();
  const t0 = 1_000_000;
  const task = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [],
    progress: 0,
    eta: 0,
    stagePlan: 'declared',
  });

  // Initial declared stages at t0
  parser.parseLine(
    task,
    '@@RB {"stages":[{"name":"DF/day0","status":"running","round":{"cur":1,"total":8,"unit":"Trial"},"progress":0.05},{"name":"DF/day1","status":"pending"}]}',
    t0,
  );
  assert.equal(task.eta, 0); // elapsed < 2s, no bogus ETA yet

  // 10s later: @@RB updates stage progress to 0.25 and metric includes ep 20/80 (still no eta field)
  parser.parseLine(
    task,
    '@@RB {"stage":{"index":0,"round":{"cur":2,"total":8,"unit":"Trial"},"progress":0.25,"metric":"T2/8 ep 20/80 best_F1=82.10%"}}',
    t0 + 10_000,
  );
  assert.ok(task.stages[0].eta > 0, `expected stage.eta > 0, got ${task.stages[0].eta}`);
  assert.ok(task.eta > 0, `expected task.eta > 0, got ${task.eta}`);
  assert.ok(task.stages[0].sub);
  assert.equal(task.stages[0].sub.round.unit, 'Epoch');
  assert.equal(task.stages[0].sub.round.cur, 20);
  assert.equal(task.stages[0].sub.round.total, 80);

  // 10s later: inner ep advances to 50/80 -> independent sub.eta estimated
  parser.parseLine(
    task,
    '@@RB {"stage":{"index":0,"round":{"cur":2,"total":8,"unit":"Trial"},"progress":0.30,"metric":"T2/8 ep 50/80 best_F1=89.79%"}}',
    t0 + 20_000,
  );
  assert.equal(task.stages[0].sub.round.cur, 50);
  assert.ok(task.stages[0].sub.eta > 0, `expected sub.eta > 0, got ${task.stages[0].sub.eta}`);

  // Explicit eta in @@RB overrides auto-estimation
  parser.parseLine(
    task,
    '@@RB {"eta":123,"stage":{"index":0,"eta":45,"progress":0.5}}',
    t0 + 30_000,
  );
  assert.equal(task.eta, 123);
  assert.equal(task.stages[0].eta, 45);
});

test('defaults GPU resource channel by task source (local for script, stream for colab, ssh for ssh)', () => {
  const parser = new LineTelemetryParser();

  const localTask = makeTask({ source: 'script' });
  parser.parseLine(
    localTask,
    '@@RB {"resources":{"kind":"gpu","model":"NVIDIA A800 80GB PCIe","short":"A800 80G","util":99,"vramUsed":2.7,"vramTotal":80}}',
  );
  assert.equal(localTask.resources.channel, 'local');

  const colabTask = makeTask({ source: 'colab' });
  parser.parseLine(
    colabTask,
    '@@RB {"resources":{"kind":"gpu","model":"Tesla L4","short":"L4","util":65,"vramUsed":8,"vramTotal":24}}',
  );
  assert.equal(colabTask.resources.channel, 'stream');

  const sshTask = makeTask({ source: 'ssh' });
  parser.parseLine(
    sshTask,
    '@@RB {"resources":{"kind":"gpu","model":"RTX 4090","short":"4090","util":70,"vramUsed":12,"vramTotal":24,"channel":"local"}}',
  );
  assert.equal(sshTask.resources.channel, 'local');
});

test('out-of-bounds stage.index without name does not overwrite existing stage', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({
    stages: [{ name: 'Stage 0', status: 'done', dur: 10, metric: 'F1=80%' }],
    stagePlan: 'observed',
  });

  parser.parseLine(task, '@@RB {"stage":{"index":9,"status":"running"}}');
  assert.equal(task.stages.length, 1);
  assert.equal(task.stages[0].name, 'Stage 0');
  assert.equal(task.stages[0].status, 'done');
  assert.equal(task.stages[0].metric, 'F1=80%');
});

test('multi-stage declared plan extrapolates remaining pending stages using recent stage rate or pending est', () => {
  const parser = new LineTelemetryParser();
  const t0 = 1_000_000;
  const task = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [],
    stagePlan: 'declared',
  });

  parser.parseLine(
    task,
    '@@RB {"stages":[{"name":"Stage 1","status":"running"},{"name":"Stage 2","status":"pending"},{"name":"Stage 3","status":"pending"},{"name":"Stage 4","status":"pending"}]}',
    t0,
  );
  // 10s into stage 1: Epoch 5/10 => stage 1 ETA = 10s, rate = 0.05/s => 3 pending stages = 60s => total = 70s
  parser.parseLine(task, 'Epoch 5/10 loss=0.400', t0 + 10_000);
  assert.equal(task.stages[0].eta, 10);
  assert.equal(task.eta, 70);

  // When pending stages declare est, overall ETA adds stage 1 ETA + explicit pending est (10 + 30*3 = 100s)
  const taskWithEst = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [],
    stagePlan: 'declared',
  });
  parser.parseLine(
    taskWithEst,
    '@@RB {"stages":[{"name":"Stage 1","status":"running"},{"name":"Stage 2","status":"pending","est":30},{"name":"Stage 3","status":"pending","est":30},{"name":"Stage 4","status":"pending","est":30}]}',
    t0,
  );
  parser.parseLine(taskWithEst, 'Epoch 5/10 loss=0.400', t0 + 10_000);
  assert.equal(taskWithEst.stages[0].eta, 10);
  assert.equal(taskWithEst.eta, 100);
});

test('parses compact single-line @@RB shorthand syntax', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stages: [], progress: null });

  parser.parseLine(task, '@@RB stages Upload, Train, Eval', 1000);
  assert.equal(task.stagePlan, 'declared');
  assert.deepEqual(
    task.stages.map((s) => [s.name, s.status]),
    [
      ['Upload', 'pending'],
      ['Train', 'pending'],
      ['Eval', 'pending'],
    ],
  );

  parser.parseLine(task, '@@RB stage 2/3 Train 40% acc=82.1%', 2000);
  assert.equal(task.stages[1].status, 'running');
  assert.equal(task.stages[1].progress, 0.4);
  assert.equal(task.stages[1].metric, 'acc=82.1%');

  parser.parseLine(task, '@@RB stage 2/3 Train done acc=85.0%', 3000);
  assert.equal(task.stages[1].status, 'done');
  assert.equal(task.stages[1].progress, 1);

  parser.parseLine(task, '@@RB kpi val_acc=93.6% loss=0.214', 3500);
  assert.equal(task.kpis.length, 2);
  assert.equal(task.kpis[0].value, '93.6%');

  parser.parseLine(task, '@@RB hl BEST F1=89.1% on day0', 4000);
  assert.equal(task.highlights[0].tag, 'BEST');
  assert.equal(task.highlights[0].text, 'F1=89.1% on day0');

  const progTask = makeTask({ stages: [], progress: null });
  parser.parseLine(progTask, '@@RB prog 45/80', 1000);
  assert.equal(progTask.progress, 45 / 80);
});

test('expands semantic iteration progress (Trial/Model/Fold/Batch) while ignoring bare brackets and bogus ratios', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stages: [], progress: null });

  parser.parseLine(task, '[3/10] loading worker checkpoint');
  assert.equal(task.stages.length, 0, 'bare [3/10] must not create progress stage');

  parser.parseLine(task, 'Processing batch 256/128');
  assert.equal(task.stages.length, 0, 'cur > total must be ignored');

  parser.parseLine(task, 'Model 2/6 evaluating...');
  assert.equal(task.stages.length, 1);
  assert.equal(task.stages[0].round.unit, 'Model');
  assert.equal(task.stages[0].round.cur, 2);
  assert.equal(task.stages[0].round.total, 6);

  parser.parseLine(task, 'Fold 1/4 val_acc=88.0%');
  assert.ok(task.stages[0].sub, 'inner Fold inside Model should route to stage.sub');
  assert.equal(task.stages[0].sub.round.unit, 'Fold');
  assert.equal(task.stages[0].sub.round.cur, 1);
  assert.equal(task.stages[0].sub.round.total, 4);
});

test('rclone sub-GB MiB lines preserve precision and respect multi-stage declared transfer progress', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({
    source: 'transfer',
    stagePlan: 'declared',
    stages: [
      { name: 'Pack', status: 'done', dur: 20, progress: 1 },
      { name: 'Upload', status: 'running', progress: 0 },
      { name: 'Verify', status: 'pending' },
    ],
  });

  parser.parseLine(task, '2026/12/10 18:17:22 NOTICE:   120.500 MiB / 420.000 MiB, 29%, 18.420 MiB/s, ETA 16s');
  assert.ok(task.resources && task.resources.kind === 'transfer');
  assert.ok(task.resources.done > 0.11 && task.resources.done < 0.125, `expected ~0.1177 GB, got ${task.resources.done}`);
  assert.ok(task.resources.total > 0.40 && task.resources.total < 0.42, `expected ~0.4102 GB, got ${task.resources.total}`);
  assert.equal(task.resources.speed, 18.4);
  assert.equal(task.resources.history.length, 1);
  assert.equal(task.stages[1].progress, 0.29);
  // Multi-stage 3-step declared task must reflect ~ (1 + 0.29) / 3 = 0.43 overall, not clobber to 0.29
  assert.ok(task.progress > 0.42 && task.progress < 0.44, `expected ~0.43 overall, got ${task.progress}`);
});

test('parses rsync --info=progress2 raw bytes and -h human-readable sizes', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ source: 'transfer', stages: [] });

  parser.parseLine(task, '    1,073,741,824  50%   52.40MB/s    0:00:20');
  assert.equal(task.resources?.kind, 'transfer');
  assert.equal(task.resources.done, 1);
  assert.equal(task.resources.total, 2);
  assert.equal(task.resources.speed, 52.4);
  assert.equal(task.resources.history.length, 1);
  assert.equal(task.eta, 20);
  assert.equal(task.progress, 0.5);

  parser.parseLine(task, '        820.50M  64%   48.00MB/s    0:01:12 (xfr#1, to-chk=0/1)');
  assert.ok(task.resources.done > 0.80 && task.resources.done < 0.81);
  assert.ok(task.resources.total > 1.25 && task.resources.total < 1.26);
  assert.equal(task.resources.speed, 48);
  assert.equal(task.resources.history.length, 2);
  assert.equal(task.eta, 72);
  assert.equal(task.progress, 0.64);

  parser.parseLine(task, '       1280.00M 100%   50.00MB/s    0:00:25 (xfr#1, to-chk=0/0)');
  assert.equal(task.eta, 0);
  assert.equal(task.progress, 1);
  assert.equal(task.resources.done, task.resources.total);
});

test('parses curl tabular meter (download & upload) and curl -# progress bar', () => {
  const parser = new LineTelemetryParser();
  const dlTask = makeTask({ source: 'transfer', stages: [] });

  parser.parseLine(
    dlTask,
    ' 64 1280M   64  820M    0     0  52.4M      0  0:00:24  0:00:15  0:00:09 55.1M',
  );
  assert.equal(dlTask.resources?.kind, 'transfer');
  assert.ok(dlTask.resources.done > 0.80 && dlTask.resources.done < 0.81);
  assert.ok(dlTask.resources.total > 1.24 && dlTask.resources.total < 1.26);
  assert.equal(dlTask.resources.speed, 55.1);
  assert.equal(dlTask.eta, 9);

  const ulTask = makeTask({ source: 'transfer', stages: [] });
  parser.parseLine(
    ulTask,
    ' 50  1000M    0     0   50  500M      0  25.0M  0:00:40  0:00:20  0:00:20 26.5M',
  );
  assert.equal(ulTask.resources?.kind, 'transfer');
  assert.ok(ulTask.resources.done > 0.48 && ulTask.resources.done < 0.49);
  assert.equal(ulTask.resources.speed, 26.5);
  assert.equal(ulTask.eta, 20);

  const barTask = makeTask({ source: 'transfer', stages: [], progress: null, createdAt: 1000 });
  parser.parseLine(barTask, '########################################                                  55.6%', 11000);
  assert.equal(barTask.resources, null, 'curl -# has no byte/speed fields and should not fabricate 0 MB/s');
  assert.ok(barTask.progress > 0.55 && barTask.progress < 0.56);
  assert.ok(barTask.eta >= 7 && barTask.eta <= 9);
});

test('parses wget --progress=bar and --progress=dot lines', () => {
  const parser = new LineTelemetryParser();
  const barTask = makeTask({ source: 'transfer', stages: [] });

  parser.parseLine(barTask, 'dataset.tar.gz          64%[=============>        ] 820.00M  52.4MB/s    eta 1m 12s');
  assert.equal(barTask.resources?.kind, 'transfer');
  assert.ok(barTask.resources.done > 0.80 && barTask.resources.done < 0.81);
  assert.equal(barTask.resources.speed, 52.4);
  assert.equal(barTask.eta, 72);
  assert.equal(barTask.progress, 0.64);

  parser.parseLine(barTask, 'dataset.tar.gz         100%[=====================>] 1.25G  55.0MB/s    in 23.2s');
  assert.equal(barTask.eta, 0);
  assert.equal(barTask.progress, 1);
  assert.equal(barTask.resources.done, 1.25);
  assert.equal(barTask.resources.total, 1.25);

  const dotTask = makeTask({ source: 'transfer', stages: [] });
  parser.parseLine(dotTask, '102400K .......... .......... .......... .......... .......... 64% 52.4M 1m12s');
  assert.equal(dotTask.resources?.kind, 'transfer');
  assert.ok(dotTask.resources.done > 0.097 && dotTask.resources.done < 0.099);
  assert.equal(dotTask.resources.speed, 52.4);
  assert.equal(dotTask.eta, 72);
  assert.equal(dotTask.progress, 0.64);

  parser.parseLine(dotTask, '163840K .......... .......... ........ 100% 50.0M=3.2s');
  assert.equal(dotTask.eta, 0);
  assert.equal(dotTask.progress, 1);
  assert.equal(dotTask.resources.done, dotTask.resources.total);
});

test('parses scp progress and completion lines', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ source: 'transfer', stages: [] });

  parser.parseLine(task, 'checkpoints.tar.gz                            64%  820MB  52.4MB/s   01:32 ETA');
  assert.equal(task.resources?.kind, 'transfer');
  assert.ok(task.resources.done > 0.80 && task.resources.done < 0.81);
  assert.equal(task.resources.speed, 52.4);
  assert.equal(task.eta, 92);
  assert.equal(task.progress, 0.64);

  parser.parseLine(task, 'checkpoints.tar.gz                           100% 1280MB  55.1MB/s   00:23');
  assert.equal(task.eta, 0);
  assert.equal(task.progress, 1);
  assert.equal(task.resources.done, task.resources.total);
});

test('supports @@RB watch / compact @@RB watch regex registration, sub routing, and progressUpdatedAt', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stages: [], progress: null });

  parser.parseLine(task, '@@RB stages Stage A, Stage B', 1000);
  parser.parseLine(task, '@@RB stage 1/2 Stage A 50%', 2000);
  assert.equal(task.stages[0].progress, 0.5);
  assert.equal(task.stages[0].progressUpdatedAt, 2000);
  assert.equal(task.progressUpdatedAt, 2000);

  // Register compact watch regex with colons and non-capturing group; routes into stage.sub on rbManaged stage
  parser.parseLine(
    task,
    '@@RB watch \\[DA\\](?:\\s+\\w+)?:\\s*block=(\\d+)/(\\d+)(?:\\s+(?<metric>acc=[0-9.]+%))? unit=Block',
    2500,
  );
  assert.equal(task.watchRules?.length, 1);

  parser.parseLine(task, '[DA] fast: block=2/4 acc=81.2%', 4500);
  assert.equal(task.stages[0].progress, 0.5, 'outer stage progress must remain 0.5');
  assert.ok(task.stages[0].sub, 'watch match should route into stage.sub');
  assert.equal(task.stages[0].sub.round?.unit, 'Block');
  assert.equal(task.stages[0].sub.round?.cur, 2);
  assert.equal(task.stages[0].sub.round?.total, 4);
  assert.equal(task.stages[0].sub.progress, 0.5);
  assert.equal(task.stages[0].sub.progressUpdatedAt, 4500);
  assert.equal(task.stages[0].metric, 'acc=81.2%');
  assert.equal(task.progressUpdatedAt, 4500);

  // Register JSON percentage-only watch rule targeting stage directly on another task
  const pctTask = makeTask({
    stages: [{ name: 'Transfer', status: 'running', progress: 0, startedAt: 1000 }],
    stagePlan: 'declared',
    progress: 0,
    startedAt: 1000,
  });
  parser.parseLine(
    pctTask,
    '@@RB {"watch":{"regex":"copied:\\\\s*(\\\\d+(?:\\\\.\\\\d+)?)%","unit":"Copy","target":"sub","mode":"pct"}}',
    2000,
  );
  parser.parseLine(pctTask, 'copied: 40.0%', 6000);
  assert.ok(pctTask.stages[0].sub);
  assert.equal(pctTask.stages[0].sub.label, 'Copy');
  assert.equal(pctTask.stages[0].sub.round, undefined, 'pct-only rule should not fabricate cur/total round');
  assert.equal(pctTask.stages[0].sub.progress, 0.4);
  assert.equal(pctTask.stages[0].sub.progressUpdatedAt, 6000);

  parser.parseLine(pctTask, 'copied: 60.0%', 8000);
  assert.equal(pctTask.stages[0].sub.progress, 0.6);
  assert.equal(pctTask.stages[0].sub.progressUpdatedAt, 8000);
  assert.ok((pctTask.stages[0].sub.eta ?? 0) > 0);
});

test('strips ANSI color and OSC escape codes before watch/semantic matching and log storage', () => {
  const parser = new LineTelemetryParser();
  const task = makeTask({ stages: [], progress: null });

  parser.parseLine(task, '@@RB watch \\[DA\\] block=(\\d+)/(\\d+) unit=Block', 1000);
  parser.parseLine(task, '\x1b[32m[DA] block=3/6\x1b[0m', 2000);
  assert.equal(task.stages[0].round?.unit, 'Block');
  assert.equal(task.stages[0].round?.cur, 3);
  assert.equal(task.stages[0].round?.total, 6);
  assert.equal(task.logs[0].text, '[DA] block=3/6');
  assert.equal(task.logs[0].text.includes('\x1b'), false);

  const semTask = makeTask({ stages: [], progress: null });
  parser.parseLine(semTask, '\x1b[1;36mEpoch 2/5\x1b[0m loss=0.250');
  assert.equal(semTask.stages[0].round?.cur, 2);
  assert.equal(semTask.stages[0].round?.total, 5);
  assert.equal(semTask.logs[0].text, 'Epoch 2/5 loss=0.250');
});

test('inferLogLevel ignores benign null/zero/metric fields while flagging real errors and assigning monotonic log seq', () => {
  assert.equal(
    inferLogLevel(
      '[2026-12-13T02:41:36Z] Final run status: {"run_id": "smoke_driveapi_20261213_104251", "status": "success", "return_code": 0, "error": null, "elapsed_seconds": 132.35}',
    ),
    'ok',
  );
  assert.equal(inferLogLevel('{"status": "ok", "return_code": 0, "error": "", "warnings": 0}'), 'ok');
  assert.equal(inferLogLevel('38 passed, 0 failed'), 'ok');
  assert.equal(inferLogLevel('# fail 0'), 'info');
  assert.equal(inferLogLevel('0 errors, 0 warnings, retry=0'), 'info');
  assert.equal(inferLogLevel('Epoch 4/10 train_loss=0.21 test_error=0.05 error_rate=5.1%'), 'info');

  assert.equal(inferLogLevel('{"status": "failed", "return_code": 1, "error": "CUDA OOM"}'), 'error');
  assert.equal(inferLogLevel('Final status: {"return_code": 2}'), 'error');
  assert.equal(inferLogLevel('RuntimeError: Connection was lost.'), 'error');
  assert.equal(inferLogLevel('googleapi: Error 429: rateLimitExceeded'), 'error');
  assert.equal(inferLogLevel('[ERROR] boom'), 'error');
  assert.equal(inferLogLevel('ERROR: 0 bytes received from the device'), 'error');
  assert.equal(inferLogLevel('ERROR: null pointer dereference'), 'error');
  assert.equal(inferLogLevel('Validation error: unable to read split'), 'error');
  assert.equal(inferLogLevel('Validation error: 404 while opening dataset'), 'error');
  assert.equal(inferLogLevel('expected_exit_code=1 actual_exit_code=0'), 'info');
  assert.equal(inferLogLevel('status="error_budget_ok"'), 'info');
  assert.equal(inferLogLevel('status="error-budget-ok"'), 'info');
  assert.equal(inferLogLevel('status="completed_pending"'), 'info');
  assert.equal(inferLogLevel('[WARN] retrying upload'), 'warn');

  const task = makeTask();
  for (let i = 0; i < 510; i++) {
    pushLogLine(task, 'info', `line ${i}`, 1000 + i);
  }
  assert.equal(task.logs.length, 500);
  assert.equal(task.logs[0].seq, 11);
  assert.equal(task.logs[task.logs.length - 1].seq, 510);
  assert.equal(task.logSeq, 510);
});

test('uses tqdm-style EMA recent-speed estimation across fast setup, cold-start speedup, burst flushes, and sub-loops', () => {
  const parser = new LineTelemetryParser();
  const t0 = 1_000_000;
  const task = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [],
    progress: 0,
    eta: 0,
    stagePlan: 'declared',
  });

  // Scenario A: Fast Setup (91s) -> Long Stage 2 (40.5m elapsed at 37%) -> Pending Stage 3
  parser.parseLine(
    task,
    '@@RB {"stages":[{"name":"Setup","status":"running"},{"name":"logit_tr_cross","status":"pending"},{"name":"loo","status":"pending"}]}',
    t0,
  );
  const t1 = t0 + 91_000;
  parser.parseLine(task, '@@RB {"stage":{"index":0,"status":"done","dur":91}}', t1);
  parser.parseLine(task, '@@RB {"stage":{"index":1,"status":"running"}}', t1);

  const t2 = t1 + 2_430_000;
  parser.parseLine(
    task,
    '@@RB {"stage":{"index":1,"round":{"cur":3428,"total":9200,"unit":"Batch"},"progress":0.3726,"sub":{"label":"Holmes/wo_logit_tr_lr1e-3 s1","round":{"cur":668,"total":920,"unit":"Batch"},"progress":0.726,"eta":91}}}',
    t2,
  );
  assert.ok(task.stages[1].eta > 4000, `expected stage 2 eta > 4000s, got ${task.stages[1].eta}`);
  // Extrapolates Stage 2 remaining (~4092s) + Pending Stage 3 (~6522s) = ~10614s instead of polluted 50m (3000s)
  assert.ok(
    task.eta > task.stages[1].eta * 2,
    `expected task.eta (~10614s) > 2x stage 2 eta (${task.stages[1].eta}s), got ${task.eta}`,
  );

  // Explicit override takes precedence
  parser.parseLine(task, '@@RB {"eta":500}', t2 + 1000);
  assert.equal(task.eta, 500);

  // Transition Stage 2 done and final Stage 3 (loo) running: resets stage rate cleanly with zero pollution
  const t3 = t2 + 4_500_000;
  parser.parseLine(task, '@@RB {"stage":{"index":1,"status":"done"}}', t3);
  parser.parseLine(task, '@@RB {"stage":{"index":2,"status":"running"}}', t3);
  parser.parseLine(task, '@@RB {"stage":{"index":2,"progress":0.2}}', t3 + 600_000);
  assert.equal(task.stages[2].eta, 2400);
  assert.equal(task.eta, 2400);

  // Scenario B: Cold-start slow (0 -> 5% in 100s), then 5% every 5s => EMA converges toward recent speed (~83s vs global 292s)
  const emaTask = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [{ name: 'Train', status: 'running', startedAt: t0, progress: 0 }],
    stagePlan: 'declared',
  });
  parser.parseLine(emaTask, '@@RB {"stage":{"index":0,"progress":0.05}}', t0 + 100_000);
  assert.equal(emaTask.stages[0].eta, 1900);
  for (let i = 1; i <= 5; i++) {
    parser.parseLine(
      emaTask,
      `@@RB {"stage":{"index":0,"progress":${0.05 + i * 0.05}}}`,
      t0 + 100_000 + i * 5_000,
    );
  }
  assert.ok(
    emaTask.stages[0].eta >= 65 && emaTask.stages[0].eta < 110,
    `expected EMA ETA near recent pace (~83s), got ${emaTask.stages[0].eta}`,
  );

  // Scenario C: Bursty pipe flush (dt = 10ms < 500ms) must not corrupt EMA rate or spike ETA to 1s
  const burstTask = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [{ name: 'Train', status: 'running', startedAt: t0, progress: 0 }],
    stagePlan: 'declared',
  });
  parser.parseLine(burstTask, '@@RB {"stage":{"index":0,"progress":0.1}}', t0 + 10_000);
  assert.equal(burstTask.stages[0].eta, 90);
  parser.parseLine(burstTask, '@@RB {"stage":{"index":0,"progress":0.15}}', t0 + 10_010);
  assert.ok(
    burstTask.stages[0].eta >= 80 && burstTask.stages[0].eta <= 90,
    `expected burst flush to keep smooth EMA (~85s), got ${burstTask.stages[0].eta}`,
  );

  // Scenario D: Auto-estimated stage.eta is clamped to >= stage.sub.eta
  const subTask = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [{ name: 'Train', status: 'running', startedAt: t0, progress: 0 }],
    stagePlan: 'declared',
  });
  parser.parseLine(
    subTask,
    '@@RB {"stage":{"index":0,"progress":0.9,"sub":{"label":"Inner","progress":0.5,"eta":50}}}',
    t0 + 10_000,
  );
  assert.equal(subTask.stages[0].eta, 50);
  assert.equal(subTask.eta, 50);

  // Scenario E: Multi-stage transfer Pack -> Upload 0% -> rclone ETA 1m32s
  const xferTask = makeTask({
    source: 'transfer',
    createdAt: t0,
    startedAt: t0,
    stages: [],
    stagePlan: 'declared',
  });
  parser.parseLine(
    xferTask,
    '@@RB {"stages":[{"name":"Pack","status":"running"},{"name":"Upload","status":"pending"},{"name":"Verify","status":"pending"}]}',
    t0,
  );
  parser.parseLine(xferTask, '@@RB {"stage":{"index":0,"status":"done","dur":21}}', t0 + 21_000);
  parser.parseLine(xferTask, '@@RB {"stage":{"index":1,"status":"running","progress":0}}', t0 + 22_000);
  assert.equal(xferTask.eta, 0);

  parser.parseLine(
    xferTask,
    'Transferred: 8.20 GiB / 12.80 GiB, 64%, 52.4 MiB/s, ETA 1m32s',
    t0 + 30_000,
  );
  assert.equal(xferTask.stages[1].eta, 92);
  assert.ok(xferTask.eta > 92, `expected multi-stage xfer task.eta > 92s, got ${xferTask.eta}`);
});

test('folds undeclared inner named stages into active declared parent stage sub and children without duplicate running stages', () => {
  const parser = new LineTelemetryParser();
  const t0 = 1_000_000;
  const task = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [],
    stagePlan: 'declared',
  });

  parser.parseLine(
    task,
    '@@RB {"stages":[{"name":"Exp1","status":"done","dur":120},{"name":"Exp4_ARES_Swallow","status":"running"},{"name":"Exp5","status":"pending"}]}',
    t0,
  );

  // Inner script emits its own named stage while Exp4_ARES_Swallow is running
  parser.parseLine(
    task,
    '@@RB {"stage":{"name":"ARES/openworld","status":"running","round":{"cur":364,"total":1038,"unit":"Batch"},"progress":0.35,"metric":"D s0[day30] 364/1038B acc=89.4%"}}',
    t0 + 10_000,
  );
  assert.equal(task.stages.length, 3, 'must not append duplicate top-level stage');
  assert.equal(
    task.stages.filter((s) => s.status === 'running').length,
    1,
    'only one top-level stage should be running',
  );
  assert.equal(task.stages[1].sub?.label, 'ARES/openworld');
  assert.equal(task.stages[1].sub?.progress, 0.35);
  assert.equal(task.stages[1].sub?.round?.cur, 364);
  assert.equal(task.stages[1].metric, 'D s0[day30] 364/1038B acc=89.4%');
  assert.deepEqual(task.stages[1].children, [
    {
      label: 'ARES/openworld',
      status: 'running',
      meta: 'D s0[day30] 364/1038B acc=89.4%',
      progress: 0.35,
      startedAt: t0 + 10_000,
    },
  ]);

  // Inner child stage finishes -> child marked done, sub cleared, parent remains running
  parser.parseLine(
    task,
    '@@RB {"stage":{"name":"ARES/openworld","status":"done","metric":"OW_F1=72.47%"}}',
    t0 + 20_000,
  );
  assert.equal(task.stages.length, 3);
  assert.equal(task.stages[1].status, 'running');
  assert.equal(task.stages[1].sub, undefined);
  assert.equal(task.stages[1].children?.[0].status, 'done');
  assert.equal(task.stages[1].children?.[0].dur, 10);
  assert.equal(task.stages[1].children?.[0].meta, 'OW_F1=72.47%');

  // Finishing parent stage explicitly completes it
  parser.parseLine(task, '@@RB {"stage":{"index":1,"status":"done"}}', t0 + 25_000);
  assert.equal(task.stages[1].status, 'done');
});

test('auto-closes folded children at 100% progress and when parent sub switches to another task', () => {
  const parser = new LineTelemetryParser();
  const t0 = 1_000_000;
  const task = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [],
    stagePlan: 'declared',
  });

  parser.parseLine(
    task,
    '@@RB {"stages":[{"name":"Swallow_OW","status":"running"}]}',
    t0,
  );

  // Case 1: Folded child hits 100% (1038/1038) without explicit status:"done"
  parser.parseLine(
    task,
    '@@RB {"stage":{"name":"Swallow_OW-refs","status":"running","round":{"cur":500,"total":1038,"unit":"Batch"},"metric":"ref RhoSwitch 500/1038B"}}',
    t0 + 5_000,
  );
  assert.equal(task.stages[0].children?.[0].status, 'running');
  assert.ok(task.stages[0].children?.[0].progress > 0.4 && task.stages[0].children?.[0].progress < 0.6);

  parser.parseLine(
    task,
    '@@RB {"stage":{"name":"Swallow_OW-refs","status":"running","round":{"cur":1038,"total":1038,"unit":"Batch"},"metric":"ref RhoSwitch 1038/1038B acc=65.5%"}}',
    t0 + 10_000,
  );
  assert.equal(task.stages[0].children?.[0].status, 'done');
  assert.equal(task.stages[0].children?.[0].progress, null);
  assert.equal(task.stages[0].children?.[0].meta, 'ref RhoSwitch 1038/1038B acc=65.5%');
  assert.equal(task.stages[0].sub, undefined);

  // Case 2: Another folded child stays incomplete (<100%), then parent stage switches sub to A123_flat_gmm
  parser.parseLine(
    task,
    '@@RB {"stage":{"name":"Swallow_OW-warm","status":"running","round":{"cur":400,"total":1038,"unit":"Batch"}}}',
    t0 + 15_000,
  );
  assert.equal(task.stages[0].children?.[1].status, 'running');

  parser.parseLine(
    task,
    '@@RB {"stage":{"name":"Swallow_OW","round":{"cur":2980,"total":4152,"unit":"Batch"},"sub":{"label":"A123_flat_gmm","round":{"cur":904,"total":1038,"unit":"Batch"}}}}',
    t0 + 20_000,
  );
  assert.equal(task.stages[0].sub?.label, 'A123_flat_gmm');
  assert.equal(task.stages[0].children?.[1].status, 'done');
  assert.equal(task.stages[0].children?.[1].progress, null);
  assert.equal(task.stages[0].children?.[0].dur, 5);
  assert.equal(task.stages[0].children?.[1].dur, 5);
});

test('sliding-window ETA drops cold-start feature loading on second tick, tracks speed shifts, and preserves sub startedAt across dynamic counter labels', () => {
  const parser = new LineTelemetryParser();
  const t0 = 2_000_000;
  const task = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [{ name: 'Holmes_OW_s0', status: 'running', startedAt: t0, progress: 0 }],
    stagePlan: 'declared',
  });

  // 180s feature loading -> first batch update at t0+185s (5% done)
  parser.parseLine(task, '@@RB {"stage":{"index":0,"progress":0.05}}', t0 + 185_000);
  assert.ok(task.stages[0].eta > 3000, `initial fallback should reflect elapsed, got ${task.stages[0].eta}`);

  // Second batch 5s later (+1.5% -> true pace 0.003/s, remaining 0.935 / 0.003 = ~312s = 5.2 min)
  parser.parseLine(task, '@@RB {"stage":{"index":0,"progress":0.065}}', t0 + 190_000);
  assert.ok(
    task.stages[0].eta >= 305 && task.stages[0].eta <= 320,
    `sliding window must drop cold-start load immediately on 2nd tick (~312s), got ${task.stages[0].eta}`,
  );

  // Mid-run speed shift: run at 0.003/s up to t0+250s, then double to 0.006/s for >60s window
  let t = t0 + 190_000;
  let p = 0.065;
  for (let i = 0; i < 6; i++) {
    t += 10_000;
    p += 0.03;
    parser.parseLine(task, `@@RB {"stage":{"index":0,"progress":${p.toFixed(4)}}}`, t);
  }
  // Now shift speed to 0.006/s (0.06 per 10s) for 70s so the 60s window fully transitions
  for (let i = 0; i < 7; i++) {
    t += 10_000;
    p += 0.06;
    parser.parseLine(task, `@@RB {"stage":{"index":0,"progress":${p.toFixed(4)}}}`, t);
  }
  const expectedRem = Math.round((1 - p) / 0.006);
  assert.ok(
    Math.abs(task.stages[0].eta - expectedRem) <= 2,
    `60s sliding window should fully converge to new speed (~${expectedRem}s), got ${task.stages[0].eta}`,
  );

  // Dynamic counter inside sub.label must NOT reset sub.startedAt or window rate
  const subTask = makeTask({
    createdAt: t0,
    startedAt: t0,
    stages: [{ name: 'Swallow_OW', status: 'running', startedAt: t0, progress: 0 }],
    stagePlan: 'declared',
  });
  parser.parseLine(
    subTask,
    '@@RB {"stage":{"index":0,"progress":0.1,"sub":{"label":"A123_flat_gmm (100/1000 Batch)","progress":0.1}}}',
    t0 + 10_000,
  );
  const subStart = subTask.stages[0].sub?.startedAt;
  assert.equal(subStart, t0 + 10_000);

  parser.parseLine(
    subTask,
    '@@RB {"stage":{"index":0,"progress":0.2,"sub":{"label":"A123_flat_gmm (200/1000 Batch)","progress":0.2}}}',
    t0 + 15_000,
  );
  assert.equal(subTask.stages[0].sub?.startedAt, subStart, 'same base label must preserve sub.startedAt');
  assert.equal(subTask.stages[0].sub?.eta, 40, 'sub window rate should compute (0.8 / (0.1/5s)) = 40s');

  // Switching to a genuinely different sub-stage label resets startedAt cleanly
  parser.parseLine(
    subTask,
    '@@RB {"stage":{"index":0,"progress":0.25,"sub":{"label":"B456_other (50/1000 Batch)","progress":0.05}}}',
    t0 + 25_000,
  );
  assert.equal(subTask.stages[0].sub?.startedAt, t0 + 25_000);
});
