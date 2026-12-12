import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { REPO_ROOT, loadTsModule, makeTempDir } from './helper.mjs';

const { RunBoardStore } = loadTsModule('src/shared/store.ts');

test('rb.cjs run tracks multi-stage @@RB job end-to-end and preserves exit codes', () => {
  const dir = makeTempDir('rb-cli-e2e-');
  try {
    const script = [
      'console.log(\'@@RB {"title":"E2E 2-Model Job","source":"colab","stages":[{"name":"M1 Train","status":"running","round":{"cur":1,"total":2,"unit":"Epoch"}}]}\');',
      'console.log(\'@@RB {"stage":{"index":0,"status":"done","round":{"cur":2,"total":2,"unit":"Epoch"}},"highlight":{"tag":"BEST","text":"M1 done"}}\');',
      'console.log("Transferred: 1.50 GiB / 3.00 GiB, 50%, 40.0 MiB/s, ETA 38s");',
    ].join('');

    const runRes = spawnSync(
      'node',
      [path.join(REPO_ROOT, 'dist', 'rb.cjs'), 'run', '--id', 'e2e_ok', '--', 'node', '-e', script],
      {
        encoding: 'utf8',
        env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
      },
    );
    assert.equal(runRes.status, 0);

    const store = new RunBoardStore(dir);
    const task = store.getTask('e2e_ok');
    assert.ok(task);
    assert.equal(task.status, 'done');
    assert.equal(task.progress, 1);
    assert.equal(task.title, 'E2E 2-Model Job');
    assert.equal(task.highlights.some((h) => h.tag === 'BEST'), true);

    const failRes = spawnSync(
      'node',
      [path.join(REPO_ROOT, 'dist', 'rb.cjs'), 'run', '--id', 'e2e_fail', '--', 'node', '-e', 'process.exit(2)'],
      {
        encoding: 'utf8',
        env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
      },
    );
    assert.equal(failRes.status, 2);
    const failedTask = store.getTask('e2e_fail');
    assert.equal(failedTask.status, 'failed');
    assert.equal(failedTask.error.code, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hook.cjs + rb.cjs exec handles complex quoted command lines cleanly', () => {
  const dir = makeTempDir('rb-exec-e2e-');
  try {
    const hookRes = spawnSync('node', [path.join(REPO_ROOT, 'dist', 'hook.cjs')], {
      input: JSON.stringify({
        toolCall: {
          name: 'run_command',
          args: {
            CommandLine: 'python3 colab_exec_guarded.py --session exp_q',
            toolSummary: 'Run quoted test',
          },
        },
        cwd: REPO_ROOT,
      }),
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(hookRes.status, 0);
    const hookOut = JSON.parse(hookRes.stdout.trim());
    assert.ok(hookOut.overwrite?.CommandLine);

    // Replace inner command inside spec with an actual node -e command that prints quoted chars and exits 3
    const specs = fs.readdirSync(path.join(dir, 'specs'));
    assert.equal(specs.length, 1);
    const specFile = path.join(dir, 'specs', specs[0]);
    const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
    spec.commandLine = 'node -e "console.log(\'hello_ps\'); process.exit(3)"';
    fs.writeFileSync(specFile, JSON.stringify(spec), 'utf8');

    const execRes = spawnSync(
      'node',
      [path.join(REPO_ROOT, 'dist', 'rb.cjs'), 'exec', '--spec', specFile],
      {
        encoding: 'utf8',
        env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
      },
    );
    assert.equal(execRes.status, 3);
    assert.ok(execRes.stdout.includes('hello_ps'));
    assert.equal(fs.existsSync(specFile), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP server exposes valid tool metadata, CSP-safe UI HTML, and app-only state APIs', async () => {
  const dir = makeTempDir('rb-mcp-e2e-');
  const transport = new StdioClientTransport({
    command: 'node',
    args: [path.join(REPO_ROOT, 'dist', 'server.cjs'), '--data-dir', dir],
    env: { ...process.env, RUN_BOARD_PLUGIN_ROOT: dir },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'rb-test-client', version: '1.0.0' }, { capabilities: {} });

  try {
    await client.connect(transport);

    // 1. tools/list verification
    const { tools } = await client.listTools();
    const openTool = tools.find((t) => t.name === 'open_run_board');
    assert.ok(openTool);
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://run-board/app.html');
    const eps = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    assert.deepEqual(
      eps.map((e) => e.type),
      ['aux_pane', 'global'],
    );

    const appOnlyTools = tools.filter((t) => t.name !== 'open_run_board');
    assert.ok(appOnlyTools.length >= 6);
    for (const t of appOnlyTools) {
      assert.deepEqual(t._meta?.ui?.visibility, ['app'], `${t.name} must be app-only`);
    }

    // 2. resources/read verification
    const resRead = await client.readResource({ uri: 'ui://run-board/app.html' });
    assert.equal(resRead.contents.length, 1);
    const htmlItem = resRead.contents[0];
    assert.equal(htmlItem.mimeType, 'text/html;profile=mcp-app');
    assert.ok(htmlItem.text.length > 10_000);
    assert.equal(htmlItem.text.includes('PREVIEW_ONLY'), false);
    assert.equal(/<(script|link)[^>]+(https?:)?\/\//i.test(htmlItem.text), false);

    // 3. open_run_board with empty {} input
    const openRes = await client.callTool({ name: 'open_run_board', arguments: {} });
    assert.equal(openRes.structuredContent.view, 'board');

    // 4. Seed task and test app-only tools roundtrip
    const store = new RunBoardStore(dir);
    store.saveTask({
      id: 'mcp_task_1',
      title: 'MCP Seeded Task',
      source: 'colab',
      status: 'done',
      pinned: false,
      createdAt: Date.now() - 5000,
      updatedAt: Date.now(),
      elapsed: 5,
      eta: 0,
      progress: 1,
      session: 'session: s1',
      command: 'python run.py',
      stages: [],
      kpis: [],
      highlights: [],
      logs: [{ ts: Date.now(), level: 'info', text: 'hello log' }],
    });

    const stateRes = await client.callTool({ name: 'rb_get_state', arguments: {} });
    assert.equal(stateRes.structuredContent.tasks.length, 1);
    assert.equal(stateRes.structuredContent.tasks[0].logs.length, 0);
    assert.equal(stateRes.structuredContent.tasks[0].logCount, 1);

    const taskRes = await client.callTool({ name: 'rb_get_task', arguments: { id: 'mcp_task_1' } });
    assert.equal(taskRes.structuredContent.task.logs.length, 1);

    const pinRes = await client.callTool({ name: 'rb_toggle_pin', arguments: { id: 'mcp_task_1' } });
    assert.equal(pinRes.structuredContent.task.pinned, true);

    await client.callTool({ name: 'rb_toggle_pin', arguments: { id: 'mcp_task_1' } });
    const cleanRes = await client.callTool({ name: 'rb_clean_done', arguments: {} });
    assert.equal(cleanRes.structuredContent.deleted.length, 1);

    const restoreRes = await client.callTool({
      name: 'rb_restore_tasks',
      arguments: { tasks: cleanRes.structuredContent.deleted },
    });
    assert.equal(restoreRes.structuredContent.restored, 1);

    const settingsRes = await client.callTool({
      name: 'rb_update_settings',
      arguments: { retentionDays: 14, maxDone: 25 },
    });
    assert.equal(settingsRes.structuredContent.settings.retentionDays, 14);
    assert.equal(settingsRes.structuredContent.settings.maxDone, 25);

    const delRes = await client.callTool({ name: 'rb_delete_task', arguments: { id: 'mcp_task_1' } });
    assert.equal(delRes.structuredContent.deleted.id, 'mcp_task_1');
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('concurrent rb.cjs run calls sharing --group split into separate cards instead of overwriting', async () => {
  const dir = makeTempDir('rb-parallel-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  const stopFlag = path.join(dir, 'stop_w1.flag');
  let close1;
  try {
    const child1 = spawn(
      'node',
      [
        rbPath,
        'run',
        '--group',
        'shared-exp',
        '--title',
        'Parallel Worker 1',
        '--source',
        'script',
        '--',
        'node',
        '-e',
        'const fs=require("fs");const f=process.argv[1];const t=setInterval(()=>{if(fs.existsSync(f)){clearInterval(t);console.log("w1 done");}},30);setTimeout(()=>{clearInterval(t);},8000).unref();',
        stopFlag,
      ],
      { env: { ...process.env, RUN_BOARD_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    close1 = new Promise((resolve) => child1.on('close', (code) => resolve(code ?? 1)));

    // Wait until child1 writes groups.json so child2 deterministically hits the live-owner guard
    const groupsFile = path.join(dir, 'groups.json');
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(groupsFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.ok(fs.existsSync(groupsFile), 'expected child1 to persist groups.json');

    const child2 = spawn(
      'node',
      [
        rbPath,
        'run',
        '--group',
        'shared-exp',
        '--title',
        'Parallel Worker 2',
        '--source',
        'colab',
        '--',
        'node',
        '-e',
        'setTimeout(() => console.log("w2 done"), 120)',
      ],
      { env: { ...process.env, RUN_BOARD_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let stderr2 = '';
    child2.stderr.on('data', (d) => {
      stderr2 += d.toString('utf8');
    });

    const close2 = new Promise((resolve) => child2.on('close', (code) => resolve(code ?? 1)));
    const c2 = await close2;
    assert.equal(c2, 0);
    assert.ok(stderr2.includes('creating independent card'), `expected concurrency warning, got: ${stderr2}`);

    fs.writeFileSync(stopFlag, '1', 'utf8');
    const c1 = await close1;
    assert.equal(c1, 0);

    const store = new RunBoardStore(dir);
    const tasks = store.listTasks();
    assert.equal(tasks.length, 2);
    const titles = tasks.map((t) => t.title).sort();
    assert.deepEqual(titles, ['Parallel Worker 1', 'Parallel Worker 2']);
  } finally {
    if (!fs.existsSync(stopFlag) && fs.existsSync(dir)) {
      fs.writeFileSync(stopFlag, '1', 'utf8');
    }
    if (close1) await close1;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sequential rb.cjs run calls sharing --merge-key merge into one card and normalize --source local', () => {
  const dir = makeTempDir('rb-seq-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  try {
    const r1 = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--merge-key',
        'seq-exp',
        '--title',
        'Sequential Pipeline',
        '--source',
        'local',
        '--stage',
        'Step 1',
        '--',
        'node',
        '-e',
        'console.log("step 1 ok")',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(r1.status, 0);

    const r2 = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--merge-key',
        'seq-exp',
        '--source',
        'local',
        '--stage',
        'Step 2',
        '--',
        'node',
        '-e',
        'console.log("step 2 ok")',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(r2.status, 0);

    const store = new RunBoardStore(dir);
    const tasks = store.listTasks();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].source, 'script');
    assert.equal(tasks[0].stages.length, 2);
    assert.deepEqual(
      tasks[0].stages.map((s) => s.name),
      ['Step 1', 'Step 2'],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rb.cjs init allocates unique ID and run/emit update that single card cleanly', () => {
  const dir = makeTempDir('rb-init-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  try {
    const initRes = spawnSync(
      'node',
      [rbPath, 'init', '--title', 'Plugin Assigned Pipeline', '--source', 'ssh', '--stage', 'Sync'],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(initRes.status, 0);
    const taskId = initRes.stdout.trim();
    assert.ok(taskId.startsWith('ssh_'), `unexpected taskId: ${taskId}`);

    const runRes = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--id',
        taskId,
        '--stage',
        'Sync',
        '--',
        'node',
        '-e',
        'console.log("synced")',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(runRes.status, 0);

    const emitRes = spawnSync(
      'node',
      [rbPath, 'emit', '--id', taskId, '--json', '{"kpi":{"key":"acc","label":"acc","value":"94.1%"}}'],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(emitRes.status, 0);

    const store = new RunBoardStore(dir);
    const tasks = store.listTasks();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].id, taskId);
    assert.equal(tasks[0].stages.length, 1);
    assert.equal(tasks[0].stages[0].status, 'done');
    assert.equal(tasks[0].kpis[0].value, '94.1%');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rb.cjs init --stages declares plan without duplicating stages on run --stage', () => {
  const dir = makeTempDir('rb-declared-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  try {
    const initRes = spawnSync(
      'node',
      [rbPath, 'init', '--title', 'Declared Pipeline', '--source', 'colab', '--stages', 'Sync,Train,Eval'],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(initRes.status, 0);
    const taskId = initRes.stdout.trim();

    const store = new RunBoardStore(dir);
    let task = store.getTask(taskId);
    assert.equal(task.stagePlan, 'declared');
    assert.deepEqual(
      task.stages.map((s) => [s.name, s.status]),
      [
        ['Sync', 'pending'],
        ['Train', 'pending'],
        ['Eval', 'pending'],
      ],
    );

    // Execute stage 1 via rb.cjs run --id <taskId> --stage Sync
    const rSync = spawnSync(
      'node',
      [rbPath, 'run', '--id', taskId, '--stage', 'Sync', '--', 'node', '-e', 'console.log("sync ok")'],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(rSync.status, 0);

    task = store.getTask(taskId);
    assert.equal(task.stages.length, 3);
    assert.equal(task.status, 'queued');
    assert.equal(task.stages[0].status, 'done');
    assert.equal(task.stages[1].status, 'pending');
    assert.equal(task.stages[2].status, 'pending');
    assert.ok(task.progress > 0.3 && task.progress < 0.36, `expected ~1/3 progress, got ${task.progress}`);

    // Execute stage 2 (Train) -> still queued waiting for Eval
    const rTrain = spawnSync(
      'node',
      [rbPath, 'run', '--id', taskId, '--stage', 'Train', '--', 'node', '-e', 'console.log("train ok")'],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(rTrain.status, 0);
    task = store.getTask(taskId);
    assert.equal(task.status, 'queued');
    assert.equal(task.stages[1].status, 'done');
    assert.equal(task.stages[2].status, 'pending');

    // Execute final stage 3 (Eval) -> task transitions to done (100%)
    const rEval = spawnSync(
      'node',
      [rbPath, 'run', '--id', taskId, '--stage', 'Eval', '--', 'node', '-e', 'console.log("eval ok")'],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(rEval.status, 0);
    task = store.getTask(taskId);
    assert.equal(task.status, 'done');
    assert.equal(task.progress, 1);
    assert.equal(task.stages[2].status, 'done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rb.cjs exec completes colab new cleanly without zombie running state or conversationId merging', () => {
  const dir = makeTempDir('rb-colab-exit-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  try {
    const spec1 = path.join(dir, 'spec1.json');
    const spec2 = path.join(dir, 'spec2.json');
    // Both specs run in the same conversationId without --session / --id / --merge-key
    fs.writeFileSync(
      spec1,
      JSON.stringify({
        commandLine: 'node -e "console.log(\'colab new done\')"',
        conversationId: 'conv_shared_1',
        toolSummary: 'Check colab new',
      }),
      'utf8',
    );
    fs.writeFileSync(
      spec2,
      JSON.stringify({
        commandLine: 'node -e "console.log(\'colab exec done\')"',
        conversationId: 'conv_shared_1',
        toolSummary: 'Check colab exec',
      }),
      'utf8',
    );

    const r1 = spawnSync('node', [rbPath, 'exec', '--spec', spec1], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(r1.status, 0);

    const r2 = spawnSync('node', [rbPath, 'exec', '--spec', spec2], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(r2.status, 0);

    const store = new RunBoardStore(dir);
    const tasks = store.listTasks();
    assert.equal(tasks.length, 2, 'unrelated colab commands sharing conversationId must stay separate cards');
    for (const t of tasks) {
      assert.equal(t.status, 'done');
      assert.equal(t.progress, 1);
      assert.equal(t.ownerPid, undefined);
      assert.equal(t.pid, undefined);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('preserves external pinned toggle on running task and scopes colab usage CU probe to colab tasks only', async () => {
  const dir = makeTempDir('rb-pin-cu-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  const stopFlag = path.join(dir, 'stop_gpu.flag');
  let closePromise;
  try {
    const child = spawn(
      'node',
      [
        rbPath,
        'run',
        '--title',
        'Local GPU Run',
        '--source',
        'script',
        '--',
        'node',
        '-e',
        'const fs=require("fs");const f=process.argv[1];console.log("@@RB "+JSON.stringify({resources:{kind:"gpu",model:"A800",short:"A800",util:80,vramUsed:10,vramTotal:80}}));const t=setInterval(()=>{if(fs.existsSync(f)){clearInterval(t);console.log("done");}},30);setTimeout(()=>{clearInterval(t);},8000).unref();',
        stopFlag,
      ],
      { env: { ...process.env, RUN_BOARD_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    closePromise = new Promise((resolve) => child.on('close', (c) => resolve(c ?? 1)));

    const store = new RunBoardStore(dir);
    let taskId = '';
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const list = store.listTasks();
      if (list.length === 1 && list[0].resources?.kind === 'gpu') {
        taskId = list[0].id;
        // Externally toggle pin=true (simulating UI rb_toggle_pin while running)
        list[0].pinned = true;
        store.saveTask(list[0]);
        break;
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.ok(taskId, 'expected running local GPU task to appear');

    // Run a simulated colab usage probe while local GPU task is running
    const usageSpec = path.join(dir, 'usage_spec.json');
    fs.writeFileSync(
      usageSpec,
      JSON.stringify({
        commandLine: 'node -e "console.log(\'colab usage Compute units balance: 888.5\')"',
      }),
      'utf8',
    );
    const uRes = spawnSync('node', [rbPath, 'exec', '--spec', usageSpec], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(uRes.status, 0);

    fs.writeFileSync(stopFlag, '1', 'utf8');
    const exitCode = await closePromise;
    assert.equal(exitCode, 0);

    const finalTask = store.getTask(taskId);
    assert.equal(finalTask.pinned, true, 'external pin must not be overwritten by rb.cjs flush');
    assert.equal(finalTask.resources.cu, undefined, 'colab usage must not inject CU onto local script GPU task');
  } finally {
    if (!fs.existsSync(stopFlag) && fs.existsSync(dir)) {
      fs.writeFileSync(stopFlag, '1', 'utf8');
    }
    if (closePromise) await closePromise;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('deferMs suppresses fast commands with zero disk clutter while materializing telemetry or >=deferMs runs', () => {
  const dir = makeTempDir('rb-defer-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  const store = new RunBoardStore(dir);
  try {
    // 1. Fast plain command finishing well under deferMs -> 0 tasks created
    const fastSpec = path.join(dir, 'fast_spec.json');
    fs.writeFileSync(
      fastSpec,
      JSON.stringify({
        commandLine: 'node -e "console.log(\'fast_ok\')"',
        deferMs: 2500,
      }),
      'utf8',
    );
    const rFast = spawnSync('node', [rbPath, 'exec', '--spec', fastSpec], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(rFast.status, 0);
    assert.equal(store.listTasks().length, 0, 'fast deferred command must leave 0 tasks');

    // 2. Fast command that emits @@RB telemetry -> materializes immediately
    const rbSpec = path.join(dir, 'rb_spec.json');
    fs.writeFileSync(
      rbSpec,
      JSON.stringify({
        commandLine:
          'node -e "console.log(\'@@RB \' + JSON.stringify({stages:[{name:\'Bench\',status:\'running\'}]}))"',
        deferMs: 5000,
      }),
      'utf8',
    );
    const rRb = spawnSync('node', [rbPath, 'exec', '--spec', rbSpec], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(rRb.status, 0);
    let tasks = store.listTasks();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].status, 'done');
    assert.equal(tasks[0].stages[0].name, 'Bench');

    // 3. Plain script exceeding deferMs -> materializes with line-1 logs preserved
    const slowSpec = path.join(dir, 'slow_spec.json');
    fs.writeFileSync(
      slowSpec,
      JSON.stringify({
        commandLine: 'node -e "console.log(\'line_one_preserved\'); setTimeout(() => console.log(\'line_two\'), 450)"',
        deferMs: 120,
      }),
      'utf8',
    );
    const rSlow = spawnSync('node', [rbPath, 'exec', '--spec', slowSpec], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir },
    });
    assert.equal(rSlow.status, 0);
    tasks = store.listTasks();
    assert.equal(tasks.length, 2);
    const slowTask = tasks.find((t) => t.logs.some((l) => l.text.includes('line_one_preserved')));
    assert.ok(slowTask, 'slow deferred task must materialize with line-1 stdout log preserved');
    assert.equal(slowTask.status, 'done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rb.cjs injects PYTHONUNBUFFERED/RUN_BOARD env vars and emits 1-line hint only on silent observed runs', () => {
  const dir = makeTempDir('rb-env-hint-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  const store = new RunBoardStore(dir);
  try {
    // 1. Declared run verifies injected env vars and emits NO silent-mode hint
    const rDeclared = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--title',
        'Env Check Declared',
        '--source',
        'script',
        '--stages',
        'Check',
        '--',
        'node',
        '-e',
        'console.log(JSON.stringify({py:process.env.PYTHONUNBUFFERED,rb:process.env.RUN_BOARD,rbp:process.env.RB_PROGRESS,id:process.env.RUN_BOARD_TASK_ID,plan:process.env.RB_STAGE_PLAN,rl:process.env.RCLONE_STATS_LOG_LEVEL,rs:process.env.RCLONE_STATS,ro:process.env.RCLONE_STATS_ONE_LINE}))',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, RUN_BOARD_DATA_DIR: dir, RUN_BOARD_HINT_SEC: '0' },
      },
    );
    assert.equal(rDeclared.status, 0);
    assert.ok(!rDeclared.stderr.includes('[run-board] Hint:'), 'declared plan must not emit silent hint');
    const envOut = JSON.parse(rDeclared.stdout.trim());
    assert.equal(envOut.py, '1');
    assert.equal(envOut.rb, '1');
    assert.equal(envOut.rbp, '1');
    assert.equal(envOut.plan, 'declared');
    assert.equal(envOut.rl, 'NOTICE');
    assert.equal(envOut.rs, '2s');
    assert.equal(envOut.ro, 'true');
    assert.ok(envOut.id && store.getTask(envOut.id), 'RUN_BOARD_TASK_ID must match stored task');

    // 2. Silent observed exec with RUN_BOARD_HINT_SEC=0 emits 1-line feedback hint and RB_STAGE_PLAN=observed
    const silentSpec = path.join(dir, 'silent_spec.json');
    fs.writeFileSync(
      silentSpec,
      JSON.stringify({
        commandLine: 'node -e "console.log(\'PLAN=\' + process.env.RB_STAGE_PLAN)"',
        deferMs: 0,
      }),
      'utf8',
    );
    const rSilent = spawnSync('node', [rbPath, 'exec', '--spec', silentSpec], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir, RUN_BOARD_HINT_SEC: '0' },
    });
    assert.equal(rSilent.status, 0);
    assert.ok(rSilent.stdout.includes('PLAN=observed'));
    assert.ok(
      rSilent.stderr.includes('[run-board] Hint:') && rSilent.stderr.includes('0 progress events'),
      `expected silent-mode hint in stderr, got: ${rSilent.stderr}`,
    );

    // 3. Observed exec that prints compact @@RB progress emits NO hint
    const compactSpec = path.join(dir, 'compact_spec.json');
    fs.writeFileSync(
      compactSpec,
      JSON.stringify({
        commandLine: 'node -e "console.log(\'@@RB stage 1/2 StepA 50%\')"',
        deferMs: 0,
      }),
      'utf8',
    );
    const rCompact = spawnSync('node', [rbPath, 'exec', '--spec', compactSpec], {
      encoding: 'utf8',
      env: { ...process.env, RUN_BOARD_DATA_DIR: dir, RUN_BOARD_HINT_SEC: '0' },
    });
    assert.equal(rCompact.status, 0);
    assert.ok(!rCompact.stderr.includes('[run-board] Hint:'), 'task with @@RB progress must not emit hint');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rb.cjs supports --watch-log/--watch-unit across run and init and emits silent-gap hint when triggered', () => {
  const dir = makeTempDir('rb-watch-e2e-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  const store = new RunBoardStore(dir);
  try {
    // 1. Direct run with --watch-log + --watch-unit + --stages
    const rDirect = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--title',
        'Watch Log Direct',
        '--source',
        'script',
        '--stages',
        'S1,S2',
        '--watch-log',
        'block=(\\d+)/(\\d+)',
        '--watch-unit',
        'Block',
        '--watch-target',
        'sub',
        '--',
        'node',
        '-e',
        'console.log("@@RB stage 1/2 S1 50%"); console.log("block=3/5");',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(rDirect.status, 0);
    const directTasks = store.listTasks().filter((t) => t.title === 'Watch Log Direct');
    assert.equal(directTasks.length, 1);
    assert.equal(directTasks[0].watchRules?.[0]?.regex, 'block=(\\d+)/(\\d+)');
    assert.equal(directTasks[0].watchRules?.[0]?.unit, 'Block');
    assert.ok(directTasks[0].logs.some((l) => l.text.includes('block=3/5')));

    // Check mid-run capture of stage.sub by verifying an incomplete stage before exit
    const rPartial = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--title',
        'Watch Sub Live',
        '--source',
        'script',
        '--stages',
        'StageA,StageB',
        '--stage',
        'StageA',
        '--watch-log',
        'block=(\\d+)/(\\d+)::Block::sub',
        '--',
        'node',
        '-e',
        'console.log("block=3/5"); process.exit(1);',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(rPartial.status, 1);
    const partialTask = store.listTasks().find((t) => t.title === 'Watch Sub Live');
    assert.ok(partialTask);
    assert.equal(partialTask.stages[0].sub?.round?.unit, 'Block');
    assert.equal(partialTask.stages[0].sub?.round?.cur, 3);
    assert.equal(partialTask.stages[0].sub?.round?.total, 5);
    assert.equal(partialTask.stages[0].sub?.progress, 0.6);

    // 2. init --watch-log persists onto subsequent run --id
    const initRes = spawnSync(
      'node',
      [
        rbPath,
        'init',
        '--title',
        'Init Watch Job',
        '--source',
        'script',
        '--stages',
        'Step1,Step2',
        '--watch-log',
        'iter=(\\d+)/(\\d+)',
        '--watch-unit',
        'Iter',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(initRes.status, 0);
    const taskId = initRes.stdout.trim();
    const rFollow = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--id',
        taskId,
        '--stage',
        'Step1',
        '--',
        'node',
        '-e',
        'console.log("iter=4/8"); process.exit(1);',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(rFollow.status, 1);
    const followTask = store.getTask(taskId);
    assert.ok(followTask);
    assert.equal(followTask.stages[0].round?.unit, 'Iter');
    assert.equal(followTask.stages[0].round?.cur, 4);
    assert.equal(followTask.stages[0].round?.total, 8);

    // 3. Declared silent-gap hint triggers when RUN_BOARD_SILENT_GAP_SEC=0
    const rGap = spawnSync(
      'node',
      [rbPath, 'run', '--title', 'Gap Check', '--source', 'script', '--stages', 'LongStage', '--', 'node', '-e', 'setTimeout(()=>{}, 30)'],
      {
        encoding: 'utf8',
        env: { ...process.env, RUN_BOARD_DATA_DIR: dir, RUN_BOARD_SILENT_GAP_SEC: '0' },
      },
    );
    assert.equal(rGap.status, 0);
    assert.ok(rGap.stderr.includes('[run-board] Hint:') && rGap.stderr.includes('--watch-log'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('explicit card identity: reusing colab --session creates separate cards and done tasks do not refresh groups.json', () => {
  const dir = makeTempDir('rb-explicit-id-');
  const rbPath = path.join(REPO_ROOT, 'dist', 'rb.cjs');
  const store = new RunBoardStore(dir);
  try {
    // 1. Two separate runs sharing --session vega_w1_c1 without --id/--merge-key must NOT merge into one card
    const r1 = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--title',
        'Vega Run 1',
        '--source',
        'colab',
        '--stages',
        'Holmes,Stepwise',
        '--',
        'node',
        '-e',
        'console.log("exp1")',
        'colab_exec_guarded.py',
        '--session',
        'vega_w1_c1',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(r1.status, 0);

    const r2 = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--title',
        'Vega Run 2',
        '--source',
        'colab',
        '--stages',
        'Exp6_r3',
        '--',
        'node',
        '-e',
        'console.log("exp2")',
        'colab_exec_guarded.py',
        '--session',
        'vega_w1_c1',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(r2.status, 0);

    const tasks = store.listTasks();
    assert.equal(tasks.length, 2, 'reused colab --session must create independent cards');
    const card1 = tasks.find((t) => t.title === 'Vega Run 1');
    const card2 = tasks.find((t) => t.title === 'Vega Run 2');
    assert.ok(card1 && card2);
    assert.ok(card1.session.includes('vega_w1_c1') && card2.session.includes('vega_w1_c1'));
    assert.deepEqual(card1.stages.map((s) => s.name), ['Holmes', 'Stepwise']);
    assert.deepEqual(card2.stages.map((s) => s.name), ['Exp6_r3']);

    // 2. Explicit --merge-key on a terminal (done) card + fresh --stages (no --stage) starts a fresh card
    const m1 = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--merge-key',
        'explicit-k',
        '--title',
        'Explicit Old',
        '--source',
        'script',
        '--stages',
        'OldA,OldB',
        '--',
        'node',
        '-e',
        'console.log("old ok")',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(m1.status, 0);

    const m2 = spawnSync(
      'node',
      [
        rbPath,
        'run',
        '--merge-key',
        'explicit-k',
        '--title',
        'Explicit New',
        '--source',
        'script',
        '--stages',
        'FreshA,FreshB',
        '--',
        'node',
        '-e',
        'console.log("fresh ok")',
      ],
      { encoding: 'utf8', env: { ...process.env, RUN_BOARD_DATA_DIR: dir } },
    );
    assert.equal(m2.status, 0);
    const mergedCards = store.listTasks().filter((t) => t.title.startsWith('Explicit '));
    assert.equal(mergedCards.length, 2, 'done merge-key card with new --stages must start a fresh card');
    const freshCard = mergedCards.find((t) => t.title === 'Explicit New');
    assert.deepEqual(freshCard?.stages.map((s) => s.name), ['FreshA', 'FreshB']);

    // 3. saveTask on a done card with groupKey must NOT refresh groups.json updatedAt
    const seeded = store.listTasks()[0];
    seeded.groupKey = 'done-no-refresh';
    seeded.status = 'done';
    store.setGroupTask('done-no-refresh', seeded);
    const oldGroups = store.getGroups();
    oldGroups['done-no-refresh'].updatedAt = 123456;
    fs.writeFileSync(store.groupsFile, JSON.stringify(oldGroups, null, 2), 'utf8');

    seeded.pinned = true;
    store.saveTask(seeded);
    assert.equal(store.getGroups()['done-no-refresh'].updatedAt, 123456);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
