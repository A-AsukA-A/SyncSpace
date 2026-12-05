import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  SYNC_DSL_SYSTEM_PROMPT,
  parseSyncDSL,
  serializeBoardCompact,
  serializeHistoryCompact,
  type BoardState,
  type HistoryCard,
  type ModelEffort,
  type UserActionEvent,
} from '@syncspace/protocol';
import { BoardEngine, BoardStore } from '@syncspace/engine';

interface BridgeWebSocketLike {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: ((err: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

type BridgeWebSocketCtor = new (url: string) => BridgeWebSocketLike;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const MCP_APP_RESOURCE_URI = 'ui://syncspace/app.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';
const MAX_MCP_APP_HTML_BYTES = 10 * 1024 * 1024; // 10 MiB MCP Apps limit

export interface McpBridgeTarget {
  daemonUrl?: string; // e.g. http://127.0.0.1:4321
  localEngine?: BoardEngine;
  appHtmlPath?: string; // optional override for packages/web/dist-mcp/mcp-app.html
}

async function daemonFetch<T>(daemonUrl: string, pathname: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${daemonUrl}${pathname}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    throw new Error(`SyncSpace daemon error (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as T;
}

function buildAppResourceMeta(daemonUrl?: string): Record<string, unknown> {
  const connectDomains = new Set<string>([
    'http://127.0.0.1:4321',
    'ws://127.0.0.1:4321',
    'http://localhost:4321',
    'ws://localhost:4321',
  ]);
  const resourceDomains = new Set<string>([
    'http://127.0.0.1:4321',
    'http://localhost:4321',
  ]);

  if (daemonUrl) {
    try {
      const parsed = new URL(daemonUrl);
      const httpOrigin = `${parsed.protocol}//${parsed.host}`;
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsOrigin = `${wsProto}//${parsed.host}`;
      connectDomains.add(httpOrigin);
      connectDomains.add(wsOrigin);
      resourceDomains.add(httpOrigin);
    } catch {
      // ignore invalid daemonUrl
    }
  }

  return {
    ui: {
      prefersBorder: false,
      csp: {
        connectDomains: [...connectDomains],
        resourceDomains: [...resourceDomains],
      },
    },
  };
}

function buildFallbackAppHtml(daemonUrl: string): string {
  const safeUrl = daemonUrl.replace(/[<>"'&]/g, '');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SyncSpace MCP App</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%;
      background: #FFFFFF; color: #1D1D1F;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif;
      display: flex; align-items: center; justify-content: center;
    }
    .card {
      max-width: 440px; padding: 28px 30px; border-radius: 16px;
      border: 1px solid rgba(0, 0, 0, 0.085);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.055);
      background: #FFFFFF;
    }
    .dot {
      width: 9px; height: 9px; border-radius: 999px; display: inline-block; margin-right: 8px;
      background: #0071E3;
    }
    h1 { font-size: 17px; margin: 0 0 8px; display: flex; align-items: center; letter-spacing: -0.02em; }
    p { font-size: 13.5px; line-height: 1.55; color: #424245; margin: 0 0 14px; }
    code {
      display: block; padding: 10px 12px; border-radius: 8px;
      background: #F5F5F7; font-family: "SF Mono", ui-monospace, monospace;
      font-size: 12px; color: #1D1D1F;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>SyncSpace MCP App</h1>
    <p>Single-file MCP App bundle has not been built yet. Run the build command below and reopen the pane:</p>
    <code>npm run build:mcp-app</code>
    <p style="margin-top:12px;margin-bottom:0;font-size:12px;color:#86868B;">Live daemon endpoint: ${safeUrl}</p>
  </div>
</body>
</html>`;
}

function injectDaemonOrigin(html: string, daemonUrl: string): string {
  const bootstrapScript = `<script>window.__SYNCSPACE_MCP__=true;window.__SYNCSPACE_DAEMON_URL__=${JSON.stringify(daemonUrl)};</script>`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${bootstrapScript}`);
  }
  return `${bootstrapScript}${html}`;
}

async function loadMcpAppHtml(daemonUrl: string, customPath?: string): Promise<string> {
  const candidatePath =
    customPath ||
    process.env.SYNCSPACE_APP_HTML ||
    process.env.CON_BOARD_APP_HTML ||
    path.resolve(__dirname, '../../web/dist-mcp/mcp-app.html');

  try {
    const raw = await fs.readFile(candidatePath, 'utf8');
    if (raw.trim().length > 0 && Buffer.byteLength(raw, 'utf8') < MAX_MCP_APP_HTML_BYTES) {
      return injectDaemonOrigin(raw, daemonUrl);
    }
  } catch {
    // fall through to clean fallback HTML
  }
  return buildFallbackAppHtml(daemonUrl);
}

/**
 * Creates a universal MCP Server + native MCP App (SEP-1865) that connects any AI client
 * (Antigravity, Claude Desktop, Cursor, Gemini CLI, Windsurf, etc.) to the exact same live
 * SyncSpace spatial canvas!
 *
 * Exposes:
 * - open_board: MCP App entrypoint (aux_pane + global) to open/focus the live interactive canvas
 * - board_ops: ultra-compact batched SyncDSL drawing/text/raster/archive ops (linked to MCP App UI)
 * - board_read: compact semantic state (ultra-low token) or full element inspection
 * - board_peek: visual ROI capture from the live canvas
 * - board_history: list/restore/pull AI-curated semantic history cards
 * - board_watch: long-poll wait for user annotations, circles, or mid-flight notes
 * - app_board_state / app_apply_dsl: app-only tools (visibility: ["app"]) for offline CSP fallback
 * - Resources: ui://syncspace/app.html (text/html;profile=mcp-app), board://active/summary, board://protocol/guide
 */
export function createSyncSpaceMcpServer(target: McpBridgeTarget): McpServer {
  const server = new McpServer(
    {
      name: 'syncspace',
      version: '0.1.0',
    },
    {
      capabilities: {
        resources: { subscribe: true },
      },
    }
  );

  const daemonUrl = target.daemonUrl;
  const effectiveDaemonUrl = daemonUrl || 'http://127.0.0.1:4321';
  const appResourceMeta = buildAppResourceMeta(effectiveDaemonUrl);

  const getBoardState = async (): Promise<{ state: BoardState; history: HistoryCard[] }> => {
    if (daemonUrl) {
      return daemonFetch(daemonUrl, '/api/mcp/state');
    }
    if (!target.localEngine) {
      const store = new BoardStore();
      target.localEngine = await BoardEngine.loadOrCreate(store);
    }
    return { state: target.localEngine.state, history: target.localEngine.history };
  };

  const applyDsl = async (dsl: string): Promise<{
    appliedCount: number;
    createdIds: string[];
    skippedLockedIds: string[];
    historyAdded: string[];
    version: number;
  }> => {
    if (daemonUrl) {
      return daemonFetch(daemonUrl, '/api/mcp/ops', {
        method: 'POST',
        body: JSON.stringify({ dsl }),
      });
    }
    await getBoardState();
    const ops = parseSyncDSL(dsl);
    const result = target.localEngine!.applyOps(ops, 'ai', `mcp_${Date.now()}`);
    return {
      appliedCount: result.applied.length,
      createdIds: result.createdIds,
      skippedLockedIds: result.skippedLockedIds,
      historyAdded: result.historyAdded.map((h) => h.title),
      version: target.localEngine!.state.version,
    };
  };

  // ---------- 1. Primary MCP App Entrypoint Tool: open_board ----------
  server.registerTool(
    'open_board',
    {
      title: 'SyncSpace',
      description:
        'Open or focus the live interactive SyncSpace spatial canvas in the side pane or full-page workspace. All arguments are optional so entrypoint launch works with {}. Optionally pass initial SyncDSL (`dsl`), a `topic`, or `focusElementId`.',
      inputSchema: {
        boardId: z.string().optional().describe('Optional board ID context'),
        topic: z.string().optional().describe('Optional topic or goal to display/collaborate on'),
        dsl: z.string().optional().describe('Optional initial SyncDSL operations to apply when opening'),
        focusElementId: z.string().optional().describe('Optional element ID to focus the camera on'),
      },
      _meta: {
        ui: {
          resourceUri: MCP_APP_RESOURCE_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'global', title: 'SyncSpace' },
            { type: 'aux_pane', title: 'SyncSpace' },
          ],
        },
      },
    },
    async (args) => {
      const { boardId, topic, dsl, focusElementId } = args ?? {};
      let appliedResult:
        | {
            appliedCount: number;
            createdIds: string[];
            skippedLockedIds: string[];
            historyAdded: string[];
            version: number;
          }
        | undefined;

      if (dsl && dsl.trim()) {
        appliedResult = await applyDsl(dsl);
      }

      const { state } = await getBoardState();
      const summary = serializeBoardCompact(state);
      const elementCount = state.order.length;

      const textLines = [
        `SyncSpace live canvas ready (${effectiveDaemonUrl}) — board "${state.title}" (${state.id}, v${state.version}, ${elementCount} elements).`,
      ];
      if (appliedResult) {
        textLines.push(
          `Applied ${appliedResult.appliedCount} initial ops. Created: [${appliedResult.createdIds.join(', ')}]`
        );
      }
      if (topic) {
        textLines.push(`Requested topic: ${topic}`);
      }
      if (elementCount > 0) {
        textLines.push('', summary);
      } else {
        textLines.push('Board is currently empty. Use `board_ops` with compact SyncDSL to draw diagrams, annotations, or Markdown explanation frames.');
      }

      return {
        content: [{ type: 'text', text: textLines.join('\n') }],
        structuredContent: {
          daemonUrl: effectiveDaemonUrl,
          boardId: boardId || state.id,
          title: state.title,
          version: state.version,
          elementCount,
          topic: topic ?? null,
          focusElementId: focusElementId ?? null,
          appliedCount: appliedResult?.appliedCount ?? 0,
        },
      };
    }
  );

  // ---------- 2. Core SyncDSL Drawing Tool: board_ops (linked to MCP App UI) ----------
  server.registerTool(
    'board_ops',
    {
      title: 'Update SyncSpace canvas',
      description: `Apply ultra-compact line-oriented SyncDSL operations to the live SyncSpace canvas (direct Markdown replies, bespoke SVG illustrations, LaTeX formulas, open-paper numbered lecture steps, vectors, scrollable Markdown Doc Frames, circling/pointing, and AI history snap/arch). Match the medium to the content: use \`reply r1 <<< ... >>>\` for straightforward answers, recommendations, prose, or code without forcing diagrams; use \`svg\` / \`box\` / \`step\` / \`card\` only when visual layout or diagrams genuinely help.\n\nQuick syntax:\n- reply r1 ["Optional Title"] [w=720] <<<\n  Natural Markdown answer, lists, code, or $math$...\n  >>>\n- svg fig1 "Loss Curve" @64,144 w=460 h=264 #slate <<<\n  <svg viewBox="0 0 460 264">...</svg>\n  >>>\n- formula eq1 "\\\\theta_{t+1} = \\\\theta_t - \\\\eta \\\\nabla J(\\\\theta_t)" @64,432 #ink "gradient step"\n- step s1 "01" "Intuition" "Explain with $math$ directly on paper" @552,144 w=312 #blue\n- t note1 "Margin caveat" @64,540 #amber v=margin\n- box b1 "Gateway" @64,160 w=184 h=56 #ink | box b2 "Cache" @right:b1+72 #blue\n- layout b1,b2 row gap=72 | -> b1 b2 "read-through" #slate | cir b2 #blue "focus"\n- frame f_doc "详细讲义" @912,48 w=464 h=680 kind=doc #slate\n  doc f_doc <<<\n  Markdown with $inline$ and $$display$$ math...\n  >>>\n- snap "里程碑标题" "摘要" | arch b1,b2 "旧草图" "摘要" clear`,
      inputSchema: {
        dsl: z.string().describe('One or more lines of SyncDSL operations'),
      },
      _meta: {
        ui: {
          resourceUri: MCP_APP_RESOURCE_URI,
        },
      },
    },
    async ({ dsl }) => {
      const res = await applyDsl(dsl);
      return {
        content: [
          {
            type: 'text',
            text: `Applied ${res.appliedCount} ops (board v${res.version}). Created: [${res.createdIds.join(', ')}]${
              res.skippedLockedIds.length ? ` Skipped human-locked: [${res.skippedLockedIds.join(', ')}]` : ''
            }${res.historyAdded.length ? ` Archived: [${res.historyAdded.join(', ')}]` : ''}`,
          },
        ],
        structuredContent: {
          daemonUrl: effectiveDaemonUrl,
          ...res,
        },
      };
    }
  );

  // ---------- 3. Compact Semantic Read: board_read ----------
  server.registerTool(
    'board_read',
    {
      title: 'Read SyncSpace state',
      description:
        'Read the current live SyncSpace state in ultra-compact semantic format (~50-250 tokens). Optionally pass element IDs to inspect full text/markdown details.',
      inputSchema: {
        detailIds: z
          .array(z.string())
          .optional()
          .describe('Optional element/frame IDs whose full text/markdown should be expanded'),
      },
    },
    async ({ detailIds }) => {
      const { state, history } = await getBoardState();
      const text = [
        serializeBoardCompact(state, detailIds ? new Set(detailIds) : undefined),
        '',
        'HISTORY:',
        serializeHistoryCompact(history),
      ].join('\n');
      return { content: [{ type: 'text', text }] };
    }
  );

  // ---------- 4. Multimodal Visual ROI Capture: board_peek ----------
  server.registerTool(
    'board_peek',
    {
      title: 'Peek visual ROI on canvas',
      description:
        'Capture a cropped visual screenshot (ROI) of a region or element on the live canvas so multimodal AIs can inspect pasted images, native bitmap drawings, or freehand sketches.',
      inputSchema: {
        x: z.number().optional().describe('Left X coordinate'),
        y: z.number().optional().describe('Top Y coordinate'),
        w: z.number().optional().describe('Width'),
        h: z.number().optional().describe('Height'),
        elementId: z.string().optional().describe('Optional element ID to focus ROI around'),
      },
    },
    async ({ x, y, w, h, elementId }) => {
      if (!daemonUrl) {
        return {
          content: [{ type: 'text', text: 'Visual peek requires a connected live SyncSpace web canvas.' }],
        };
      }
      const res = await daemonFetch<{ dataUrl?: string; error?: string }>(
        daemonUrl,
        '/api/mcp/peek',
        {
          method: 'POST',
          body: JSON.stringify({ x, y, w, h, elementId }),
        }
      );
      if (!res.dataUrl) {
        return {
          content: [{ type: 'text', text: res.error || 'No live web canvas tab currently open to capture ROI.' }],
        };
      }
      const match = res.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) {
        return { content: [{ type: 'text', text: 'Captured ROI was not valid base64 image.' }] };
      }
      return {
        content: [
          {
            type: 'image',
            mimeType: match[1],
            data: match[2],
          },
        ],
      };
    }
  );

  // ---------- 5. Semantic History Cards: board_history ----------
  server.registerTool(
    'board_history',
    {
      title: 'Manage SyncSpace history',
      description:
        'List AI-curated semantic history cards, restore a snapshot, or pull an archived snippet back onto the active board.',
      inputSchema: {
        action: z.enum(['list', 'restore', 'pull']).default('list'),
        cardId: z.string().optional().describe('History card ID for restore/pull'),
      },
    },
    async ({ action, cardId }) => {
      if (action === 'list' || !cardId) {
        const { history } = await getBoardState();
        return { content: [{ type: 'text', text: serializeHistoryCompact(history) }] };
      }
      if (daemonUrl) {
        const res = await daemonFetch<{ ok: boolean; message: string }>(
          daemonUrl,
          '/api/mcp/history',
          {
            method: 'POST',
            body: JSON.stringify({ action, cardId }),
          }
        );
        return { content: [{ type: 'text', text: res.message }] };
      }
      await getBoardState();
      if (action === 'restore') {
        const card = target.localEngine!.restoreHistoryCard(cardId);
        return { content: [{ type: 'text', text: card ? `Restored "${card.title}"` : 'History card not found' }] };
      }
      const pulled = target.localEngine!.pullHistorySnippet(cardId);
      return { content: [{ type: 'text', text: `Pulled ${pulled.length} elements back onto the board.` }] };
    }
  );

  // ---------- 6. Live Human Activity Watch: board_watch ----------
  server.registerTool(
    'board_watch',
    {
      title: 'Watch user canvas activity',
      description:
        'Wait (long-poll) for the human user to circle something, type a note, or inject a mid-flight thought on the live canvas, returning only the ultra-compact semantic diff.',
      inputSchema: {
        timeoutSec: z.number().min(1).max(60).default(25).describe('Max seconds to wait for user canvas activity'),
      },
    },
    async ({ timeoutSec }) => {
      if (!daemonUrl) {
        return { content: [{ type: 'text', text: 'board_watch requires the running SyncSpace daemon.' }] };
      }
      const res = await daemonFetch<{ actions: UserActionEvent[]; summary: string }>(
        daemonUrl,
        `/api/mcp/watch?timeout=${Math.round(timeoutSec * 1000)}`
      );
      return {
        content: [
          {
            type: 'text',
            text:
              res.actions.length > 0
                ? `User activity detected:\n${res.summary}`
                : 'No new user activity within timeout.',
          },
        ],
      };
    }
  );

  // ---------- 7. App-Only Helper Tools (visibility: ["app"]) ----------
  server.registerTool(
    'app_board_state',
    {
      title: 'Fetch live board state (app-only)',
      description:
        'App-only helper allowing the MCP App UI to read live board state and history over MCP callServerTool even under strict offline CSP.',
      inputSchema: {
        includeHistory: z.boolean().optional().describe('Include semantic history cards (default true)'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const includeHistory = args?.includeHistory ?? true;
      const { state, history } = await getBoardState();
      return {
        content: [{ type: 'text', text: serializeBoardCompact(state) }],
        structuredContent: {
          daemonUrl: effectiveDaemonUrl,
          state,
          history: includeHistory ? history : [],
        },
      };
    }
  );

  server.registerTool(
    'app_apply_dsl',
    {
      title: 'Apply SyncDSL from MCP App (app-only)',
      description:
        'App-only helper allowing the MCP App UI to submit SyncDSL edits via MCP callServerTool when WebSocket access is unavailable.',
      inputSchema: {
        dsl: z.string().describe('SyncDSL operations to apply'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ dsl }) => {
      const res = await applyDsl(dsl);
      return {
        content: [{ type: 'text', text: `Applied ${res.appliedCount} ops (v${res.version})` }],
        structuredContent: {
          daemonUrl: effectiveDaemonUrl,
          ...res,
        },
      };
    }
  );

  // ---------- Resources ----------
  server.registerResource(
    'board-summary',
    'board://active/summary',
    {
      description: 'Compact semantic summary of the active SyncSpace canvas',
      mimeType: 'text/plain',
    },
    async (uri) => {
      const { state } = await getBoardState();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/plain',
            text: serializeBoardCompact(state),
          },
        ],
      };
    }
  );

  server.registerResource(
    'board-guide',
    'board://protocol/guide',
    {
      description: 'SyncDSL ultra-low-token protocol guide for AI collaborators',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: SYNC_DSL_SYSTEM_PROMPT,
        },
      ],
    })
  );

  // True single-file MCP App resource (SEP-1865: text/html;profile=mcp-app)
  server.registerResource(
    'syncspace-app',
    MCP_APP_RESOURCE_URI,
    {
      description: 'Live interactive SyncSpace spatial canvas MCP App',
      mimeType: MCP_APP_MIME_TYPE,
      _meta: appResourceMeta,
    },
    async (uri) => {
      const html = await loadMcpAppHtml(effectiveDaemonUrl, target.appHtmlPath);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: MCP_APP_MIME_TYPE,
            text: html,
            _meta: appResourceMeta,
          },
        ],
      };
    }
  );

  // ---------- Host Client Detection, Sampling Bridge & Live Resource Notifications ----------
  if (daemonUrl) {
    let bridgeWs: BridgeWebSocketLike | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const extractSamplingText = (resContent: unknown): string => {
      if (!resContent) return '';
      if (Array.isArray(resContent)) {
        return resContent
          .map((item) => {
            if (item && typeof item === 'object' && 'type' in item && item.type === 'text' && 'text' in item) {
              return String(item.text ?? '');
            }
            return '';
          })
          .filter(Boolean)
          .join('\n');
      }
      if (typeof resContent === 'object' && 'type' in resContent && resContent.type === 'text' && 'text' in resContent) {
        return String((resContent as { text?: unknown }).text ?? '');
      }
      return '';
    };

    const parseRoiDataUrl = (dataUrl: string): { mimeType: string; data: string } | null => {
      const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!m) return null;
      return { mimeType: m[1], data: m[2] };
    };

    const connectBridgeWs = (clientName: string, supportsSampling: boolean) => {
      if (stopped) return;
      const WsCtor = (globalThis as unknown as { WebSocket?: BridgeWebSocketCtor }).WebSocket;
      if (!WsCtor) return;

      const wsBase = daemonUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
      try {
        const ws = new WsCtor(`${wsBase}/ws?role=mcp-bridge`);
        bridgeWs = ws;

        ws.onopen = () => {
          try {
            ws.send(
              JSON.stringify({
                type: 'mcp_bridge_hello',
                clientName,
                supportsSampling,
              })
            );
          } catch {
            // ignore
          }
        };

        ws.onmessage = (ev) => {
          void (async () => {
            try {
              const raw = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
              const msg = JSON.parse(raw) as {
                type?: string;
                requestId?: string;
                systemPrompt?: string;
                userPrompt?: string;
                effort?: ModelEffort;
                roiImageBase64?: string;
              };

              if (msg.type === 'board_changed') {
                void server.server.sendResourceUpdated({ uri: 'board://active/summary' }).catch(() => {});
                return;
              }

              if (msg.type === 'sampling_request' && msg.requestId) {
                const requestId = msg.requestId;
                if (!supportsSampling) {
                  ws.send(
                    JSON.stringify({
                      type: 'sampling_response',
                      requestId,
                      error: 'Connected MCP client does not advertise sampling capability',
                    })
                  );
                  return;
                }

                const effort: ModelEffort = msg.effort ?? 'medium';
                const modelPreferences =
                  effort === 'off' || effort === 'low'
                    ? { speedPriority: 0.92, costPriority: 0.8, intelligencePriority: 0.3 }
                    : effort === 'high' || effort === 'xhigh'
                    ? { speedPriority: 0.15, costPriority: 0.2, intelligencePriority: 0.98 }
                    : { speedPriority: 0.5, costPriority: 0.5, intelligencePriority: 0.68 };

                const imgPart = msg.roiImageBase64 ? parseRoiDataUrl(msg.roiImageBase64) : null;
                const messageContent = imgPart
                  ? [
                      { type: 'text' as const, text: msg.userPrompt || '' },
                      { type: 'image' as const, data: imgPart.data, mimeType: imgPart.mimeType },
                    ]
                  : { type: 'text' as const, text: msg.userPrompt || '' };

                try {
                  const res = await server.server.createMessage({
                    systemPrompt: msg.systemPrompt || SYNC_DSL_SYSTEM_PROMPT,
                    messages: [
                      {
                        role: 'user',
                        content: messageContent,
                      },
                    ],
                    maxTokens: effort === 'high' || effort === 'xhigh' ? 4096 : 2048,
                    modelPreferences,
                  });
                  const text = extractSamplingText(res.content);
                  ws.send(
                    JSON.stringify({
                      type: 'sampling_response',
                      requestId,
                      text,
                      model: res.model,
                    })
                  );
                } catch (err) {
                  ws.send(
                    JSON.stringify({
                      type: 'sampling_response',
                      requestId,
                      error: err instanceof Error ? err.message : String(err),
                    })
                  );
                }
              }
            } catch {
              // ignore invalid bridge message
            }
          })();
        };

        ws.onclose = () => {
          if (bridgeWs === ws) bridgeWs = null;
          if (!stopped) {
            reconnectTimer = setTimeout(() => connectBridgeWs(clientName, supportsSampling), 1500);
          }
        };

        ws.onerror = () => {
          // handled by onclose
        };
      } catch {
        if (!stopped) {
          reconnectTimer = setTimeout(() => connectBridgeWs(clientName, supportsSampling), 2000);
        }
      }
    };

    server.server.oninitialized = () => {
      const clientName = server.server.getClientVersion()?.name || 'local-ai';
      const supportsSampling = Boolean(server.server.getClientCapabilities()?.sampling);

      void fetch(`${daemonUrl}/api/mcp/client-hello`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientName, supportsSampling }),
      }).catch(() => {});

      connectBridgeWs(clientName, supportsSampling);
    };

    const prevClose = server.close.bind(server);
    server.close = async () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        bridgeWs?.close();
      } catch {
        // ignore
      }
      await prevClose();
    };
  }

  return server;
}

export async function runStdioMcpServer(target: McpBridgeTarget): Promise<void> {
  const server = createSyncSpaceMcpServer(target);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
