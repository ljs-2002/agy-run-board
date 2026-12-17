#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  RunBoardStore,
  resolveDataDir,
  resolvePluginRoot,
  writeDataDirPointer,
} from '../shared/store.js';
import { RunBoardSettings, STORE_VERSION, TaskRecord } from '../shared/types.js';

const APP_URI = 'ui://run-board/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

function parseCliDataDir(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith('--data-dir=')) return argv[i].slice('--data-dir='.length);
  }
  return undefined;
}

function readUiHtml(pluginRoot: string): string {
  const override = process.env.RUN_BOARD_APP_HTML;
  const candidates = [
    override,
    path.join(__dirname, 'ui.html'),
    path.join(pluginRoot, 'dist', 'ui.html'),
  ].filter((x): x is string => Boolean(x));

  for (const fp of candidates) {
    if (fs.existsSync(fp)) {
      return fs.readFileSync(fp, 'utf8');
    }
  }
  return '<!DOCTYPE html><html><body><p>run-board UI bundle not found.</p></body></html>';
}

function summarizeTaskForList(task: TaskRecord, includeLogs: boolean): TaskRecord {
  if (includeLogs) return task;
  const logCount = task.logs?.length || 0;
  const logBytes = task.logs?.reduce((acc, l) => acc + Buffer.byteLength(l.text || '', 'utf8') + 12, 0) || 0;
  return {
    ...task,
    logs: [],
    logCount,
    logKB: Math.round((logBytes / 1024) * 10) / 10,
  };
}

export function createRunBoardServer(store: RunBoardStore, pluginRoot: string): McpServer {
  const server = new McpServer({
    name: 'run-board',
    version: '0.1.15',
  });

  // 1. UI HTML resource
  server.registerResource(
    'run-board-ui',
    APP_URI,
    {
      description: 'Run Board interactive monitor UI',
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME,
          text: readUiHtml(pluginRoot),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    }),
  );

  // 2. Single model-visible tool & UI entrypoint
  server.registerTool(
    'open_run_board',
    {
      title: 'Run Board',
      description:
        'Open the Run Board sidebar or full-page monitor to inspect background tasks, progress, GPU/transfer metrics, and live output.',
      inputSchema: {
        task_id: z.string().optional().describe('Optional task ID to focus on opening'),
        filter: z
          .enum(['all', 'running', 'done', 'failed'])
          .optional()
          .describe('Optional initial status filter'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Run Board' },
            { type: 'global', title: 'Run Board' },
          ],
        },
      },
    },
    async (args) => {
      const tasks = store.reconcileStaleTasks();
      const activeCount = tasks.filter(
        (t) => t.status === 'running' || t.status === 'reconnecting',
      ).length;
      return {
        content: [
          {
            type: 'text',
            text: `Run Board opened (${tasks.length} tasks, ${activeCount} active).`,
          },
        ],
        structuredContent: {
          view: 'board',
          task_id: args?.task_id ?? null,
          filter: args?.filter ?? 'all',
          total_tasks: tasks.length,
          active_tasks: activeCount,
        },
      };
    },
  );

  // 3. App-only tools (hidden from model)
  const APP_ONLY_META = {
    ui: {
      visibility: ['app'],
    },
  };

  server.registerTool(
    'rb_get_state',
    {
      title: 'Get Run Board State',
      description: 'Fetch tasks, settings, and storage statistics for the Run Board UI.',
      inputSchema: {
        selectedTaskId: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const now = Date.now();
      store.reconcileStaleTasks(now);
      const settings = store.getSettings();
      store.pruneTasks(settings, now);
      const allTasks = store.listTasks();
      const storage = store.computeStorageStats(allTasks);
      const selectedId = args?.selectedTaskId;
      const payloadTasks = allTasks.map((t) =>
        summarizeTaskForList(t, Boolean(selectedId && t.id === selectedId)),
      );
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          version: STORE_VERSION,
          tasks: payloadTasks,
          settings,
          storage,
        },
      };
    },
  );

  server.registerTool(
    'rb_get_task',
    {
      title: 'Get Task Detail',
      description: 'Fetch a single task record including bounded logs.',
      inputSchema: {
        id: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const task = store.getTask(args.id);
      return {
        content: [{ type: 'text', text: task ? 'ok' : 'not_found' }],
        structuredContent: { task },
      };
    },
  );

  server.registerTool(
    'rb_toggle_pin',
    {
      title: 'Toggle Task Pin',
      description: 'Toggle pinned state of a task.',
      inputSchema: {
        id: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const task = store.getTask(args.id);
      if (!task) {
        return {
          content: [{ type: 'text', text: 'not_found' }],
          structuredContent: { task: null },
        };
      }
      task.pinned = !task.pinned;
      store.saveTask(task);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { task: summarizeTaskForList(task, false) },
      };
    },
  );

  server.registerTool(
    'rb_delete_task',
    {
      title: 'Delete Task',
      description: 'Delete a task record by ID and return the deleted record for undo.',
      inputSchema: {
        id: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const deleted = store.deleteTask(args.id);
      return {
        content: [{ type: 'text', text: deleted ? 'ok' : 'not_found' }],
        structuredContent: { deleted },
      };
    },
  );

  server.registerTool(
    'rb_restore_tasks',
    {
      title: 'Restore Deleted Tasks',
      description: 'Restore previously deleted task records (for undo).',
      inputSchema: {
        tasks: z.array(z.record(z.unknown())),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const restored = store.restoreTasks(args.tasks as unknown as TaskRecord[]);
      return {
        content: [{ type: 'text', text: `restored ${restored}` }],
        structuredContent: { restored },
      };
    },
  );

  server.registerTool(
    'rb_clean_done',
    {
      title: 'Clean Completed Tasks',
      description: 'Delete all unpinned finished (completed and failed) tasks and return them for undo.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      const deleted = store.cleanDone();
      return {
        content: [{ type: 'text', text: `cleaned ${deleted.length}` }],
        structuredContent: { deleted },
      };
    },
  );

  server.registerTool(
    'rb_update_settings',
    {
      title: 'Update Run Board Settings',
      description: 'Persist auto-cleanup and auto-capture settings.',
      inputSchema: {
        retentionDays: z.number().optional(),
        maxDone: z.number().optional(),
        longCmdThreshold: z.number().optional(),
        autoAppearSec: z.number().optional(),
        capture: z
          .object({
            colab: z.boolean().optional(),
            rclone: z.boolean().optional(),
            longCmd: z.boolean().optional(),
          })
          .optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const next = store.saveSettings(args as Partial<RunBoardSettings>);
      const { removedIds } = store.pruneTasks(next);
      const storage = store.computeStorageStats();
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { settings: next, removedIds, storage },
      };
    },
  );

  return server;
}

async function main(): Promise<void> {
  const pluginRoot = resolvePluginRoot(__dirname);
  const cliDataDir = parseCliDataDir(process.argv.slice(2));
  const dataDir = resolveDataDir(cliDataDir, pluginRoot);
  writeDataDirPointer(pluginRoot, dataDir);

  const store = new RunBoardStore(dataDir);
  const server = createRunBoardServer(store, pluginRoot);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(
      `[run-board-server] fatal: ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
