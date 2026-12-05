import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  parseSyncDSL,
  serializeActionsCompact,
  type BoardOp,
  type HostConnectionStatus,
  type ModelEffort,
  type ProviderConfig,
  type Rect,
  type UserActionEvent,
  type WsClientMessage,
  type WsServerMessage,
} from '@syncspace/protocol';
import {
  BoardEngine,
  BoardStore,
  analyzeFreehandStroke,
  getElementBounds,
} from '@syncspace/engine';
import {
  AgySessionManager,
  SteeringController,
  resolveLocalModelSelection,
  type HostTriggerRequest,
  type HostTriggerResult,
} from '@syncspace/ai-runtime';
import { getPluginInstallStatus, installLocalPlugins } from './install.js';
import {
  isBoilerplateWikiFile,
  isUnrecognizableVectorThumb,
  pickBestWikiMediaItem,
  type WikiMediaItem,
} from './image-resolver.js';
import { buildCorsHeaders, isAllowedOrigin } from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);
const MAX_REMOTE_IMAGE_BYTES = 8 * 1024 * 1024;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

export interface DaemonOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  webDistDir?: string;
  silent?: boolean;
}

interface WatchWaiter {
  resolve: (actions: UserActionEvent[]) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class SyncSpaceDaemon {
  readonly port: number;
  readonly host: string;
  readonly store: BoardStore;
  readonly webDistDir: string;

  private engine!: BoardEngine;
  private steering!: SteeringController;
  private agyManager!: AgySessionManager;
  private server!: http.Server;
  private wss!: WebSocketServer;
  private clients = new Set<WebSocket>();
  private uiClientMeta = new Map<
    WebSocket,
    { isMcpApp: boolean; canSendMessage: boolean; canUpdateModelContext: boolean }
  >();
  private mcpBridges = new Map<WebSocket, { clientName: string; supportsSampling: boolean }>();
  private lastMcpHello?: { clientName: string; supportsSampling: boolean };
  private pendingRoi = new Map<string, { resolve: (dataUrl?: string) => void; timer: ReturnType<typeof setTimeout> }>();
  private pendingSampling = new Map<
    string,
    { resolve: (res: { text?: string; model?: string; error?: string }) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private pendingHostDispatches = new Map<
    string,
    {
      remaining: number;
      resolve: (ack: { delivered: boolean; channel: string; clientLabel?: string; error?: string }) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private watchWaiters = new Set<WatchWaiter>();
  private watchQueue: UserActionEvent[] = [];

  constructor(opts: DaemonOptions = {}) {
    this.port = opts.port ?? 4321;
    this.host = opts.host ?? '127.0.0.1';
    this.store = new BoardStore(opts.dataDir);
    this.webDistDir =
      opts.webDistDir ?? path.resolve(__dirname, '../../web/dist');
  }

  async start(): Promise<{ url: string; port: number }> {
    await this.store.ensureInit();
    this.engine = await BoardEngine.loadOrCreate(this.store, 'default', '实时思考看板');

    const savedCfg = await this.store.loadConfig();
    const envGemini = process.env.GEMINI_API_KEY;
    const defaultProvider: ProviderConfig['provider'] =
      savedCfg.provider ?? (envGemini ? 'gemini' : 'host');

    // Migrate legacy demo model identifier
    const normalizedSavedModel =
      savedCfg.model === 'con-breath-demo' ? 'syncspace-demo' : savedCfg.model;

    const initialConfig: ProviderConfig = {
      provider: defaultProvider,
      model:
        normalizedSavedModel && normalizedSavedModel !== 'local-ai-client'
          ? normalizedSavedModel
          : defaultProvider === 'host'
          ? 'gemini-4-hydrogen'
          : defaultProvider === 'gemini'
          ? 'gemini-2.5-flash'
          : defaultProvider === 'openai'
          ? 'gpt-4o-mini'
          : defaultProvider === 'anthropic'
          ? 'claude-3-5-sonnet-latest'
          : defaultProvider === 'ollama'
          ? 'qwen2.5:14b'
          : 'syncspace-demo',
      effort: savedCfg.effort ?? 'medium',
      hostMessageTarget: savedCfg.hostMessageTarget ?? 'background',
      apiKey: savedCfg.apiKey,
      baseUrl: savedCfg.baseUrl,
      webSearch: savedCfg.webSearch ?? true,
      visualSelfCheck: savedCfg.visualSelfCheck ?? false,
      autoRespond: savedCfg.autoRespond ?? true,
      debounceMs: savedCfg.debounceMs ?? 520,
    };

    this.agyManager = new AgySessionManager({
      runtimeDir: path.join(this.store.rootDir, 'agent-runtime'),
      onStatusChange: () => {
        if (this.wss) this.broadcastHostStatus();
      },
    });

    this.steering = new SteeringController(this.engine, initialConfig, {
      onStatePatch: (ops, batchId, focusTargetId) => {
        this.broadcast({
          type: 'state_patch',
          state: this.engine.state,
          opsApplied: ops,
          batchId,
          focusTargetId,
        });
        this.hydrateRemoteImages(ops);
      },
      onCursor: (cursor) => this.broadcast({ type: 'ai_cursor', cursor }),
      onStatus: (phase, message) => this.broadcast({ type: 'ai_status', phase, message }),
      onStreamToken: (ev) => this.broadcast({ type: 'ai_stream_token', ...ev }),
      onHistoryUpdated: (history) => {
        this.broadcast({ type: 'history_updated', history });
        void this.broadcastBoardsList();
      },
      onTelemetry: (telemetry) => this.broadcast({ type: 'telemetry', telemetry }),
      onRequestRoi: (rect) => this.requestRoiFromClient(rect),
      onToast: (level, text) => this.broadcast({ type: 'toast', level, text }),
      onHostTrigger: (req) => this.dispatchToLocalHost(req),
      createLocalHostAdapter: (cfg, effort) => {
        if (!this.agyManager.isAvailable()) return null;
        return this.agyManager.createAdapter(cfg.model, effort);
      },
    });

    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });

    this.wss = new WebSocketServer({
      server: this.server,
      path: '/ws',
      verifyClient: (info: { origin: string }) => isAllowedOrigin(info.origin),
    });
    this.wss.on('connection', (ws, req) => {
      const reqUrl = new URL(req.url || '/ws', `http://${this.host}:${this.port}`);
      if (reqUrl.searchParams.get('role') === 'mcp-bridge') {
        this.handleMcpBridgeConnection(ws);
        return;
      }
      this.handleWsConnection(ws);
    });

    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => resolve());
    });

    // Discover real local Antigravity models & pre-warm persistent streaming worker asynchronously
    void this.agyManager
      .init(initialConfig.model, initialConfig.effort)
      .then((catalog) => {
        const cur = this.steering.getConfig();
        if (cur.provider === 'host' && catalog.available) {
          const resolved = resolveLocalModelSelection(catalog, cur.model, cur.effort);
          if (cur.model !== resolved.family.id || cur.effort !== resolved.effort) {
            const updated = this.steering.updateConfig({
              model: resolved.family.id,
              effort: resolved.effort,
            });
            void this.store.saveConfig(updated);
          }
        }
        this.broadcast({ type: 'models_updated', localModels: catalog });
        this.broadcastHostStatus();
      })
      .catch(() => {});

    return { url: `http://${this.host}:${this.port}`, port: this.port };
  }

  async stop(): Promise<void> {
    this.steering?.stop();
    this.agyManager?.dispose();
    await this.engine?.flushPersist();
    for (const c of this.clients) c.close();
    for (const b of this.mcpBridges.keys()) b.close();
    this.wss?.close();
    await new Promise<void>((resolve) => this.server?.close(() => resolve()) ?? resolve());
  }

  private getHostStatus(): HostConnectionStatus {
    const bridges = [...this.mcpBridges.values()];
    const activeBridge = bridges[bridges.length - 1];
    const mcpConnected = bridges.length > 0 || Boolean(this.lastMcpHello);
    const mcpClientName = activeBridge?.clientName ?? this.lastMcpHello?.clientName;
    const mcpSupportsSampling = bridges.some((b) => b.supportsSampling) || Boolean(this.lastMcpHello?.supportsSampling);
    const mcpAppBridgeConnected = [...this.uiClientMeta.values()].some((m) => m.canSendMessage);
    const antigravityApiAvailable = Boolean(
      process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN
    );

    return {
      mcpConnected,
      mcpClientName,
      mcpSupportsSampling,
      mcpAppBridgeConnected,
      activeWatchers: this.watchWaiters.size,
      antigravityApiAvailable,
      agyAvailable: this.agyManager?.isAvailable() ?? false,
      agyWarm: this.agyManager?.isWarm() ?? false,
      agyModelSlug: this.agyManager?.getActiveSlug(),
    };
  }

  private broadcastHostStatus(): void {
    this.broadcast({ type: 'host_status', hostStatus: this.getHostStatus() });
  }

  private notifyMcpBridgesBoardChanged(): void {
    const payload = JSON.stringify({ type: 'board_changed' });
    for (const ws of this.mcpBridges.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  private sanitizeConfig(cfg: ProviderConfig) {
    const hasEnvKey =
      (cfg.provider === 'gemini' && Boolean(process.env.GEMINI_API_KEY)) ||
      (cfg.provider === 'openai' && Boolean(process.env.OPENAI_API_KEY)) ||
      (cfg.provider === 'anthropic' && Boolean(process.env.ANTHROPIC_API_KEY));
    const { apiKey, ...rest } = cfg;
    const hostStatus = this.getHostStatus();
    return {
      ...rest,
      effort: cfg.effort ?? 'medium',
      hostMessageTarget: cfg.hostMessageTarget ?? 'background',
      webSearch: cfg.webSearch ?? true,
      hasApiKey: Boolean(
        apiKey ||
          hasEnvKey ||
          cfg.provider === 'demo' ||
          cfg.provider === 'ollama' ||
          (cfg.provider === 'host' &&
            (hostStatus.agyAvailable ||
              hostStatus.mcpConnected ||
              hostStatus.mcpAppBridgeConnected ||
              hostStatus.antigravityApiAvailable))
      ),
    };
  }

  private broadcast(msg: WsServerMessage): void {
    const raw = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(raw);
      }
    }
  }

  private async broadcastBoardsList(): Promise<void> {
    const boards = await this.store.listBoards();
    this.broadcast({ type: 'boards_updated', boards });
  }

  private async broadcastInit(): Promise<void> {
    const boards = await this.store.listBoards();
    const initBoardMsg = {
      type: 'init',
      state: this.engine.state,
      history: this.engine.history,
      boards,
      config: this.sanitizeConfig(this.steering.getConfig()),
      telemetry: this.steering.getTelemetry(),
      hostStatus: this.getHostStatus(),
      localModels: this.agyManager.getCatalog(),
    } satisfies WsServerMessage;
    this.broadcast(initBoardMsg);
  }

  private emitWatchActivity(action: UserActionEvent): void {
    this.notifyMcpBridgesBoardChanged();
    this.watchQueue.push(action);
    if (this.watchQueue.length > 30) this.watchQueue.shift();
    if (this.watchWaiters.size > 0) {
      const batch = [...this.watchQueue];
      this.watchQueue = [];
      for (const w of this.watchWaiters) {
        clearTimeout(w.timer);
        w.resolve(batch);
      }
      this.watchWaiters.clear();
      this.broadcastHostStatus();
    }
  }

  private handleMcpBridgeConnection(ws: WebSocket): void {
    this.mcpBridges.set(ws, { clientName: 'local-ai', supportsSampling: false });
    this.broadcastHostStatus();

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          clientName?: string;
          supportsSampling?: boolean;
          requestId?: string;
          text?: string;
          model?: string;
          error?: string;
        };
        if (msg.type === 'mcp_bridge_hello') {
          const info = {
            clientName: msg.clientName || 'local-ai',
            supportsSampling: Boolean(msg.supportsSampling),
          };
          this.mcpBridges.set(ws, info);
          this.lastMcpHello = info;
          this.broadcastHostStatus();
          return;
        }
        if (msg.type === 'sampling_response' && msg.requestId) {
          const pending = this.pendingSampling.get(msg.requestId);
          if (pending) {
            clearTimeout(pending.timer);
            this.pendingSampling.delete(msg.requestId);
            pending.resolve({ text: msg.text, model: msg.model, error: msg.error });
          }
        }
      } catch {
        // ignore invalid bridge JSON
      }
    });

    ws.on('close', () => {
      this.mcpBridges.delete(ws);
      this.broadcastHostStatus();
    });
  }

  private async dispatchToLocalHost(req: HostTriggerRequest): Promise<HostTriggerResult> {
    const hostStatus = this.getHostStatus();

    // 1. Active `board_watch` listener already received the event
    if (this.watchWaiters.size > 0) {
      return {
        handled: true,
        mode: 'watch',
        clientLabel: hostStatus.mcpClientName || '本地 AI (board_watch)',
      };
    }

    // 2. Standard MCP Sampling via connected MCP bridge
    const samplingEntry = [...this.mcpBridges.entries()].find(
      ([ws, meta]) => ws.readyState === WebSocket.OPEN && meta.supportsSampling
    );
    if (samplingEntry) {
      const [bridgeWs, meta] = samplingEntry;
      const requestId = `smp_${crypto.randomBytes(4).toString('hex')}`;
      const sampled = await new Promise<{ text?: string; model?: string; error?: string }>((resolve) => {
        const timer = setTimeout(() => {
          this.pendingSampling.delete(requestId);
          resolve({ error: 'MCP sampling timeout' });
        }, 35000);
        this.pendingSampling.set(requestId, { resolve, timer });
        bridgeWs.send(
          JSON.stringify({
            type: 'sampling_request',
            requestId,
            systemPrompt: req.systemPrompt,
            userPrompt: req.userPromptForSampling,
            effort: req.effort,
            roiImageBase64: req.roiImageBase64,
          })
        );
      });

      if (sampled.text && sampled.text.trim()) {
        const applied = this.steering.applySampledDsl(sampled.text, meta.clientName, sampled.model);
        if (applied > 0) {
          return {
            handled: true,
            mode: 'sampling',
            streamingOpsApplied: applied,
            clientLabel: sampled.model || meta.clientName,
          };
        }
      }
    }

    // 3. MCP App Native Host Conversation Bridge (e.g. Antigravity inline/side-pane iframe)
    // Target ONLY MCP App sockets that support sending host messages (never standalone SyncSpace.app/browser tabs!)
    const openClients = [...this.clients].filter((c) => c.readyState === WebSocket.OPEN);
    let targetClients = openClients.filter((c) => this.uiClientMeta.get(c)?.canSendMessage === true);
    if (targetClients.length === 0) {
      targetClients = openClients.filter((c) => this.uiClientMeta.get(c)?.isMcpApp === true);
    }

    if (targetClients.length > 0) {
      const dispatchId = `hd_${crypto.randomBytes(4).toString('hex')}`;
      const ackPromise = new Promise<{
        delivered: boolean;
        channel: string;
        clientLabel?: string;
        error?: string;
      }>((resolve) => {
        const timer = setTimeout(() => {
          this.pendingHostDispatches.delete(dispatchId);
          resolve({ delivered: false, channel: 'none' });
        }, 8000);
        this.pendingHostDispatches.set(dispatchId, {
          remaining: targetClients.length,
          resolve,
          timer,
        });
      });

      const targetMode = this.steering.getConfig().hostMessageTarget ?? 'background';
      const payload: WsServerMessage = {
        type: 'host_dispatch',
        dispatchId,
        prompt: req.prompt,
        effort: req.effort,
        compactContext: req.compactContext,
        urgent: req.urgent,
        target: targetMode,
      };
      const rawPayload = JSON.stringify(payload);
      for (const client of targetClients) {
        client.send(rawPayload);
      }

      const ack = await ackPromise;
      if (ack.delivered && ack.channel === 'mcp_app_message') {
        return {
          handled: true,
          mode: 'mcp_app',
          clientLabel: ack.clientLabel || hostStatus.mcpClientName || 'Antigravity',
        };
      }
    }

    // 4. Antigravity Local ConversationService fallback (when LS env vars are available)
    const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
    if (req.urgent && lsAddr && csrfToken) {
      try {
        const modelTier =
          req.effort === 'off' || req.effort === 'low'
            ? 'flash_lite'
            : req.effort === 'high'
            ? 'pro'
            : 'flash';
        const body: Record<string, unknown> = {
          title: `SyncSpace · ${this.engine.state.title}`,
          model: modelTier,
          tags: ['syncspace'],
          prompt: [{ text: req.prompt }],
        };
        if (process.env.ANTIGRAVITY_PROJECT_ID) {
          body.projectId = process.env.ANTIGRAVITY_PROJECT_ID;
        }
        const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/CreateConversation`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrfToken,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          return {
            handled: true,
            mode: 'antigravity_api',
            clientLabel: 'Antigravity',
          };
        }
      } catch {
        // fall through to graceful tip
      }
    }

    return {
      handled: false,
      error: hostStatus.mcpConnected
        ? '当前本地客户端未启用主动唤醒通道：请从 Antigravity 侧边栏打开 SyncSpace，或在对话里直接与 AI 协同（也可右上角切换 Gemini API）。'
        : '尚未检测到本地 AI 客户端连接：请从 Antigravity 侧边栏打开 SyncSpace 或在 Claude/Cursor 中启用插件，也可切换 Gemini / 离线体验模式。',
    };
  }

  private requestRoiFromClient(rect: Rect): Promise<string | undefined> {
    const activeClient = [...this.clients].find((c) => c.readyState === WebSocket.OPEN);
    if (!activeClient) return Promise.resolve(undefined);

    const requestId = `roi_${crypto.randomBytes(4).toString('hex')}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingRoi.delete(requestId);
        resolve(undefined);
      }, 2200);
      this.pendingRoi.set(requestId, { resolve, timer });
      activeClient.send(JSON.stringify({ type: 'request_roi', requestId, rect } satisfies WsServerMessage));
    });
  }

  private handleWsConnection(ws: WebSocket): void {
    this.clients.add(ws);
    void (async () => {
      const boards = await this.store.listBoards();
      const initMsg: WsServerMessage = {
        type: 'init',
        state: this.engine.state,
        history: this.engine.history,
        boards,
        config: this.sanitizeConfig(this.steering.getConfig()),
        telemetry: this.steering.getTelemetry(),
        hostStatus: this.getHostStatus(),
        localModels: this.agyManager.getCatalog(),
      };
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(initMsg));
      }
    })();

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as WsClientMessage;
        void this.handleClientMessage(msg, ws);
      } catch {
        // ignore invalid json
      }
    });

    ws.on('close', () => {
      const prevMeta = this.uiClientMeta.get(ws);
      this.clients.delete(ws);
      this.uiClientMeta.delete(ws);
      if (prevMeta?.canSendMessage) {
        this.broadcastHostStatus();
      }
    });
  }

  private async handleClientMessage(msg: WsClientMessage, ws?: WebSocket): Promise<void> {
    switch (msg.type) {
      case 'human_ops': {
        this.engine.applyOps(msg.ops, 'human');
        if (msg.action) {
          const ev = this.engine.recordUserAction(msg.action);
          this.emitWatchActivity(ev);
        }
        this.broadcast({ type: 'state_patch', state: this.engine.state });
        if (msg.triggerAi) this.steering.notifyHumanActivity();
        break;
      }

      case 'upsert_element': {
        const el = this.engine.upsertElement(msg.element);
        let action = msg.action;
        if (!action && el.type === 'path' && el.author === 'human') {
          action = analyzeFreehandStroke(el.points, el.x, el.y, this.engine.state, el.id);
        }
        if (action) {
          const ev = this.engine.recordUserAction(action);
          this.emitWatchActivity(ev);
        }
        this.broadcast({ type: 'state_patch', state: this.engine.state });
        if (msg.triggerAi) this.steering.notifyHumanActivity();
        break;
      }

      case 'delete_elements': {
        this.engine.deleteElements(msg.ids, 'human');
        const ev = this.engine.recordUserAction({
          kind: 'delete',
          summary: `用户删除了 [${msg.ids.join(', ')}]`,
          elementIds: msg.ids,
        });
        this.emitWatchActivity(ev);
        this.broadcast({ type: 'state_patch', state: this.engine.state });
        if (msg.triggerAi) this.steering.notifyHumanActivity();
        break;
      }

      case 'clear_board': {
        this.steering.stop();
        if (this.engine.clearBoard('human')) {
          this.agyManager.resetSession();
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          this.broadcast({ type: 'toast', level: 'info', text: '已清空画板（按 ⌘Z 可恢复）' });
          void this.broadcastBoardsList();
        }
        break;
      }

      case 'raster_stroke': {
        this.engine.addRasterStroke(msg.layerId, msg.rasterOp, 'human', msg.createIfMissing ?? true);
        const ev = this.engine.recordUserAction({
          kind: 'raster_paint',
          summary: `用户在位图层 ${msg.layerId} 上进行了笔刷绘制`,
          elementIds: [msg.layerId],
          bounds: msg.bounds,
          needsVisionRoi: true,
        });
        this.emitWatchActivity(ev);
        this.broadcast({ type: 'state_patch', state: this.engine.state });
        if (msg.triggerAi) this.steering.notifyHumanActivity();
        break;
      }

      case 'paste_image': {
        const imgEl = await this.engine.addPastedImage({
          dataUrl: msg.dataUrl,
          x: msg.x,
          y: msg.y,
          w: msg.w,
          h: msg.h,
          naturalW: msg.naturalW,
          naturalH: msg.naturalH,
          caption: msg.caption,
          author: 'human',
        });
        const ev = this.engine.recordUserAction({
          kind: 'image_paste',
          summary: `用户贴入了一张图片 (${imgEl.id}, ${Math.round(imgEl.w)}x${Math.round(imgEl.h)})`,
          elementIds: [imgEl.id],
          bounds: getElementBounds(imgEl, this.engine.state),
          needsVisionRoi: true,
        });
        this.emitWatchActivity(ev);
        this.broadcast({ type: 'state_patch', state: this.engine.state });
        if (msg.triggerAi) this.steering.notifyHumanActivity({ roiImageBase64: msg.dataUrl });
        break;
      }

      case 'quick_inject': {
        if (msg.effort) {
          const updated = this.steering.updateConfig({ effort: msg.effort });
          void this.store.saveConfig(updated);
        }
        const ev = this.engine.recordUserAction({
          kind: 'quick_inject',
          summary: `用户中途插话: "${msg.text}"`,
          elementIds: [],
          targetIds: msg.nearId ? [msg.nearId] : undefined,
          text: msg.text,
        });
        this.emitWatchActivity(ev);
        await this.steering.injectMidFlight(msg.text, msg.roiImageBase64, msg.effort);
        break;
      }

      case 'lock': {
        this.engine.lock(msg.ids, 'human');
        this.broadcast({ type: 'state_patch', state: this.engine.state });
        break;
      }

      case 'unlock': {
        this.engine.unlock(msg.ids);
        this.broadcast({ type: 'state_patch', state: this.engine.state });
        break;
      }

      case 'undo': {
        if (this.engine.undo()) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
        }
        break;
      }

      case 'redo': {
        if (this.engine.redo()) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
        }
        break;
      }

      case 'undo_ai_batch': {
        this.steering.stop();
        if (this.engine.undoLastAiBatch()) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          this.broadcast({ type: 'toast', level: 'info', text: '已撤销 AI 上一批画板修改' });
        }
        break;
      }

      case 'ai_stop': {
        this.steering.stop();
        break;
      }

      case 'ai_trigger': {
        if (msg.effort) {
          const updated = this.steering.updateConfig({ effort: msg.effort });
          void this.store.saveConfig(updated);
        }
        await this.steering.triggerRun({
          explicitPrompt: msg.prompt,
          roiImageBase64: msg.roiImageBase64,
          effort: msg.effort,
          urgent: true,
        });
        break;
      }

      case 'ui_hello': {
        if (ws) {
          this.uiClientMeta.set(ws, {
            isMcpApp: Boolean(msg.isMcpApp),
            canSendMessage: Boolean(msg.canSendMessage),
            canUpdateModelContext: Boolean(msg.canUpdateModelContext),
          });
          this.broadcastHostStatus();
        }
        break;
      }

      case 'host_bridge_ack': {
        const pending = this.pendingHostDispatches.get(msg.dispatchId);
        if (pending) {
          if (msg.delivered) {
            clearTimeout(pending.timer);
            this.pendingHostDispatches.delete(msg.dispatchId);
            pending.resolve({
              delivered: true,
              channel: msg.channel,
              clientLabel: msg.clientLabel,
              error: msg.error,
            });
          } else {
            pending.remaining -= 1;
            if (pending.remaining <= 0) {
              clearTimeout(pending.timer);
              this.pendingHostDispatches.delete(msg.dispatchId);
              pending.resolve({
                delivered: false,
                channel: msg.channel,
                clientLabel: msg.clientLabel,
                error: msg.error,
              });
            }
          }
        }
        break;
      }

      case 'history_snap': {
        const card = this.engine.createHistoryCard({
          kind: 'full_board',
          title: msg.title || '手动快照',
          summary: msg.summary || '用户手动保存的画板快照',
          tags: ['手动快照'],
          author: 'human',
          elements: this.engine.state.order
            .map((id) => this.engine.state.elements[id])
            .filter(Boolean),
          thumbnailDataUrl: msg.thumbnailDataUrl,
        });
        this.broadcast({ type: 'history_updated', history: this.engine.history });
        this.broadcast({ type: 'toast', level: 'success', text: `已保存历史快照「${card.title}」` });
        void this.broadcastBoardsList();
        break;
      }

      case 'history_restore': {
        const card = this.engine.restoreHistoryCard(msg.cardId);
        if (card) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          this.broadcast({ type: 'toast', level: 'success', text: `已恢复到历史状态「${card.title}」` });
        }
        break;
      }

      case 'history_pull': {
        const pulled = this.engine.pullHistorySnippet(msg.cardId, msg.offsetX ?? 48, msg.offsetY ?? 48);
        if (pulled.length > 0) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          this.broadcast({ type: 'toast', level: 'success', text: `已将 ${pulled.length} 个历史元素拖回当前画板` });
        }
        break;
      }

      case 'board_switch': {
        await this.engine.flushPersist();
        this.engine = await BoardEngine.loadOrCreate(this.store, msg.boardId);
        this.steering.setEngine(this.engine);
        this.agyManager.resetSession();
        await this.broadcastInit();
        break;
      }

      case 'board_create': {
        await this.engine.flushPersist();
        const newId = `b_${crypto.randomBytes(3).toString('hex')}`;
        this.engine = await BoardEngine.loadOrCreate(this.store, newId, msg.title || '未命名看板');
        this.steering.setEngine(this.engine);
        this.agyManager.resetSession();
        await this.broadcastInit();
        break;
      }

      case 'board_rename': {
        const cleanTitle = (msg.title || '').trim().slice(0, 80);
        if (!cleanTitle) {
          this.broadcast({ type: 'toast', level: 'warn', text: '看板名称不能为空' });
          break;
        }
        if (msg.boardId === this.engine.state.id) {
          this.engine.setTitle(cleanTitle);
          await this.engine.flushPersist();
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          await this.broadcastBoardsList();
          this.broadcast({ type: 'toast', level: 'success', text: `已重命名为「${cleanTitle}」` });
        } else {
          const ok = await this.store.renameBoard(msg.boardId, cleanTitle);
          if (ok) {
            await this.broadcastBoardsList();
            this.broadcast({ type: 'toast', level: 'success', text: `已重命名为「${cleanTitle}」` });
          } else {
            this.broadcast({ type: 'toast', level: 'warn', text: '未找到目标看板' });
          }
        }
        break;
      }

      case 'board_delete': {
        const isCurrent = msg.boardId === this.engine.state.id;
        let deletedTitle = isCurrent ? this.engine.state.title : '看板';
        if (!isCurrent) {
          const existing = (await this.store.listBoards()).find((b) => b.id === msg.boardId);
          if (existing) deletedTitle = existing.title;
        }

        if (isCurrent) {
          this.steering.stop();
          this.engine.cancelPendingPersist();
          const deleted = await this.store.deleteBoard(msg.boardId);
          if (!deleted) {
            this.broadcast({ type: 'toast', level: 'warn', text: '未找到目标看板' });
            break;
          }
          const remaining = await this.store.listBoards();
          this.engine =
            remaining.length > 0
              ? await BoardEngine.loadOrCreate(this.store, remaining[0].id)
              : await BoardEngine.loadOrCreate(this.store, 'default', '实时思考看板');
          this.steering.setEngine(this.engine);
          this.agyManager.resetSession();
          await this.broadcastInit();
          this.broadcast({ type: 'toast', level: 'success', text: `已删除看板「${deletedTitle}」` });
        } else {
          const deleted = await this.store.deleteBoard(msg.boardId);
          if (deleted) {
            await this.broadcastBoardsList();
            this.broadcast({ type: 'toast', level: 'success', text: `已删除看板「${deletedTitle}」` });
          } else {
            this.broadcast({ type: 'toast', level: 'warn', text: '未找到目标看板' });
          }
        }
        break;
      }

      case 'board_import': {
        const proj = msg.project;
        if (
          !proj ||
          !proj.board ||
          typeof proj.board.elements !== 'object' ||
          proj.board.elements === null ||
          Array.isArray(proj.board.elements) ||
          !Array.isArray(proj.board.order)
        ) {
          this.broadcast({ type: 'toast', level: 'error', text: '工程文件格式无效' });
          break;
        }
        this.steering.stop();
        await this.engine.flushPersist();
        this.engine = await BoardEngine.importFromProject(this.store, proj);
        this.steering.setEngine(this.engine);
        this.agyManager.resetSession();
        await this.broadcastInit();
        this.broadcast({ type: 'toast', level: 'success', text: `已导入看板「${this.engine.state.title}」` });
        break;
      }

      case 'roi_response': {
        const pending = this.pendingRoi.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingRoi.delete(msg.requestId);
          pending.resolve(msg.dataUrl);
        }
        break;
      }

      case 'retry_image': {
        this.retryRemoteImage(msg.id);
        break;
      }

      case 'tidy_layout': {
        if (this.engine.tidyLayout()) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          this.broadcast({ type: 'toast', level: 'success', text: '已自动整齐排布画板' });
        }
        break;
      }
    }
  }

  private async readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  }

  private sendJson(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    status: number,
    data: unknown
  ): void {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(req.headers.origin),
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.end(JSON.stringify(data));
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlObj = new URL(req.url || '/', `http://${this.host}:${this.port}`);
    const pathname = urlObj.pathname;
    const origin = req.headers.origin;

    if (origin !== undefined && !isAllowedOrigin(origin)) {
      res.writeHead(403, {
        'Content-Type': 'application/json; charset=utf-8',
        Vary: 'Origin',
      });
      res.end(JSON.stringify({ error: 'Origin not allowed' }));
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, buildCorsHeaders(origin));
      res.end();
      return;
    }

    // Health
    if (pathname === '/api/health') {
      this.sendJson(req, res, 200, { ok: true, boardId: this.engine.state.id, version: this.engine.state.version });
      return;
    }

    // Live Local AI Host Connection Status & MCP Hello
    if (pathname === '/api/host/status' && req.method === 'GET') {
      this.sendJson(req, res, 200, this.getHostStatus());
      return;
    }

    if (pathname === '/api/mcp/client-hello' && req.method === 'POST') {
      try {
        const body = (await this.readJsonBody(req)) as {
          clientName?: string;
          supportsSampling?: boolean;
        };
        this.lastMcpHello = {
          clientName: String(body.clientName || 'local-ai'),
          supportsSampling: Boolean(body.supportsSampling),
        };
        this.broadcastHostStatus();
        this.sendJson(req, res, 200, { ok: true, hostStatus: this.getHostStatus() });
      } catch (err) {
        this.sendJson(req, res, 400, { error: String(err) });
      }
      return;
    }

    // Local Plugin Status & One-Click Installer API
    if (pathname === '/api/plugin/status' && req.method === 'GET') {
      try {
        const status = await getPluginInstallStatus();
        this.sendJson(req, res, 200, status);
      } catch (err) {
        this.sendJson(req, res, 500, { error: String(err) });
      }
      return;
    }

    if (pathname === '/api/plugin/install' && req.method === 'POST') {
      try {
        const body = (await this.readJsonBody(req)) as {
          target?: 'antigravity' | 'claude' | 'cursor' | 'all';
        };
        const t = body.target ?? 'antigravity';
        const results = await installLocalPlugins({
          antigravity: t === 'antigravity',
          claude: t === 'claude',
          cursor: t === 'cursor',
          all: t === 'all',
        });
        const status = await getPluginInstallStatus();
        this.sendJson(req, res, 200, { ok: true, results, status });
      } catch (err) {
        this.sendJson(req, res, 400, { ok: false, error: String(err) });
      }
      return;
    }

    // Live Local Antigravity Model Catalog API
    if (pathname === '/api/models' && req.method === 'GET') {
      try {
        const refresh = urlObj.searchParams.get('refresh') === '1';
        const catalog = refresh
          ? await this.agyManager.refreshModels()
          : this.agyManager.getCatalog();
        if (refresh) {
          this.broadcast({ type: 'models_updated', localModels: catalog });
          this.broadcastHostStatus();
        }
        this.sendJson(req, res, 200, catalog);
      } catch (err) {
        this.sendJson(req, res, 500, { error: String(err) });
      }
      return;
    }

    // Provider Config API
    if (pathname === '/api/config' && req.method === 'GET') {
      this.sendJson(req, res, 200, this.sanitizeConfig(this.steering.getConfig()));
      return;
    }

    if (pathname === '/api/config' && req.method === 'POST') {
      try {
        const body = (await this.readJsonBody(req)) as Partial<ProviderConfig>;
        const current = this.steering.getConfig();
        const next: ProviderConfig = {
          ...current,
          ...body,
          webSearch: body.webSearch ?? current.webSearch ?? true,
          visualSelfCheck: body.visualSelfCheck ?? current.visualSelfCheck ?? false,
          // Keep previous API key if user didn't pass a new non-empty one
          apiKey: body.apiKey !== undefined && body.apiKey !== '' ? body.apiKey : current.apiKey,
        };
        this.steering.updateConfig(next);
        await this.store.saveConfig(next);
        if (next.provider === 'host' && this.agyManager.isAvailable()) {
          const resolved = resolveLocalModelSelection(
            this.agyManager.getCatalog(),
            next.model,
            next.effort
          );
          this.agyManager.warm(resolved.slug);
        }
        this.sendJson(req, res, 200, this.sanitizeConfig(next));
      } catch (err) {
        this.sendJson(req, res, 400, { error: String(err) });
      }
      return;
    }

    // Blobs
    if (pathname.startsWith('/api/blobs/')) {
      const parts = pathname.split('/').filter(Boolean); // ['api', 'blobs', boardId, blobName]
      if (parts.length === 4) {
        const blobPath = await this.store.getBlobPath(parts[2], parts[3]);
        if (blobPath) {
          const ext = path.extname(blobPath);
          const data = await fs.readFile(blobPath);
          res.writeHead(200, {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            ...buildCorsHeaders(origin),
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Cache-Control': 'public, max-age=31536000, immutable',
          });
          res.end(data);
          return;
        }
      }
      res.writeHead(404, buildCorsHeaders(origin));
      res.end('Not found');
      return;
    }

    // -------- MCP Bridge API (Channel B: External AI Agents) --------
    if (pathname === '/api/mcp/state' && req.method === 'GET') {
      this.sendJson(req, res, 200, { state: this.engine.state, history: this.engine.history });
      return;
    }

    if (pathname === '/api/mcp/ops' && req.method === 'POST') {
      try {
        const body = (await this.readJsonBody(req)) as { dsl?: string };
        const dsl = String(body.dsl ?? '');
        const ops = parseSyncDSL(dsl);
        const batchId = `mcp_${crypto.randomBytes(3).toString('hex')}`;
        const result = this.engine.applyOps(ops, 'ai', batchId);

        if (result.cursorTarget) {
          this.broadcast({
            type: 'ai_cursor',
            cursor: {
              visible: true,
              x: result.cursorTarget.x,
              y: result.cursorTarget.y,
              label: `MCP · ${result.cursorTarget.label || '同步绘制'}`,
              accent: result.cursorTarget.accent || 'indigo',
              phase: 'drawing',
            },
          });
          setTimeout(() => {
            this.broadcast({ type: 'ai_cursor', cursor: { visible: false, x: 0, y: 0, phase: 'idle' } });
          }, 1800);
        }

        if (result.historyAdded.length > 0) {
          this.broadcast({ type: 'history_updated', history: this.engine.history });
          void this.broadcastBoardsList();
        }
        this.broadcast({
          type: 'state_patch',
          state: this.engine.state,
          opsApplied: result.applied,
          batchId,
          focusTargetId: result.focusTargetId,
        });
        this.hydrateRemoteImages(result.applied);

        this.steering.notifyExternalOpsApplied(
          result.applied.length,
          Math.max(8, Math.round(dsl.length / 3.6)),
          this.getHostStatus().mcpClientName || '本地 AI'
        );

        this.sendJson(req, res, 200, {
          appliedCount: result.applied.length,
          createdIds: result.createdIds,
          skippedLockedIds: result.skippedLockedIds,
          historyAdded: result.historyAdded.map((h) => h.title),
          version: this.engine.state.version,
        });
      } catch (err) {
        this.sendJson(req, res, 400, { error: String(err) });
      }
      return;
    }

    if (pathname === '/api/mcp/peek' && req.method === 'POST') {
      const body = (await this.readJsonBody(req)) as {
        x?: number;
        y?: number;
        w?: number;
        h?: number;
        elementId?: string;
      };
      let rect: Rect = { x: body.x ?? 0, y: body.y ?? 0, w: body.w ?? 1440, h: body.h ?? 900 };
      if (body.elementId && this.engine.state.elements[body.elementId]) {
        const b = getElementBounds(this.engine.state.elements[body.elementId], this.engine.state);
        rect = { x: Math.max(0, b.x - 48), y: Math.max(0, b.y - 48), w: b.w + 96, h: b.h + 96 };
      }
      const dataUrl = await this.requestRoiFromClient(rect);
      this.sendJson(req, res, 200, dataUrl ? { dataUrl, rect } : { error: 'No active web canvas tab connected for visual peek.' });
      return;
    }

    if (pathname === '/api/mcp/history' && req.method === 'POST') {
      const body = (await this.readJsonBody(req)) as { action?: string; cardId?: string };
      if (body.action === 'restore' && body.cardId) {
        const card = this.engine.restoreHistoryCard(body.cardId);
        if (card) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          this.sendJson(req, res, 200, { ok: true, message: `Restored "${card.title}"` });
          return;
        }
      } else if (body.action === 'pull' && body.cardId) {
        const pulled = this.engine.pullHistorySnippet(body.cardId);
        if (pulled.length > 0) {
          this.broadcast({ type: 'state_patch', state: this.engine.state });
          this.sendJson(req, res, 200, { ok: true, message: `Pulled ${pulled.length} elements back to board.` });
          return;
        }
      }
      this.sendJson(req, res, 404, { ok: false, message: 'History card not found.' });
      return;
    }

    if (pathname === '/api/mcp/watch' && req.method === 'GET') {
      const timeoutMs = Math.min(60000, Math.max(1000, Number(urlObj.searchParams.get('timeout')) || 20000));
      if (this.watchQueue.length > 0) {
        const batch = [...this.watchQueue];
        this.watchQueue = [];
        this.sendJson(req, res, 200, { actions: batch, summary: serializeActionsCompact(batch) });
        return;
      }
      const actions = await new Promise<UserActionEvent[]>((resolve) => {
        const waiter: WatchWaiter = {
          resolve: (acts) => {
            this.broadcastHostStatus();
            resolve(acts);
          },
          timer: setTimeout(() => {
            this.watchWaiters.delete(waiter);
            this.broadcastHostStatus();
            resolve([]);
          }, timeoutMs),
        };
        this.watchWaiters.add(waiter);
        this.broadcastHostStatus();
      });
      this.sendJson(req, res, 200, { actions, summary: serializeActionsCompact(actions) });
      return;
    }

    // Static Web UI serving
    await this.serveStatic(pathname, res);
  }

  private isSafePublicHttpUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host === '[::1]' ||
        host.endsWith('.local') ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('169.254.') ||
        host.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private async fetchBytesWithFallback(
    url: string,
    accept: string
  ): Promise<{ buf: Buffer; contentType: string } | null> {
    if (!this.isSafePublicHttpUrl(url)) return null;
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'SyncSpace/0.1 (local spatial canvas; https://github.com/syncspace)',
          Accept: accept,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const lenHeader = Number(res.headers.get('content-length') || '0');
        if (lenHeader > MAX_REMOTE_IMAGE_BYTES) return null;
        const ab = await res.arrayBuffer();
        if (ab.byteLength > 0 && ab.byteLength <= MAX_REMOTE_IMAGE_BYTES) {
          return {
            buf: Buffer.from(ab),
            contentType: res.headers.get('content-type') || '',
          };
        }
      }
    } catch {
      // Fall through to curl (which honors macOS system proxies / HTTP(S)_PROXY reliably)
    }

    try {
      const { stdout } = await execFileAsync(
        'curl',
        ['-fsSL', '--max-time', '10', '-A', 'SyncSpace/0.1 (local spatial canvas; https://github.com/syncspace)', '-H', `Accept: ${accept}`, url],
        {
          encoding: 'buffer',
          maxBuffer: MAX_REMOTE_IMAGE_BYTES + 4096,
        }
      );
      if (stdout.length > 0 && stdout.length <= MAX_REMOTE_IMAGE_BYTES) {
        return { buf: stdout, contentType: '' };
      }
    } catch {
      // Ignore unfetchable remote URLs
    }
    return null;
  }

  private async fetchJsonWithFallback(url: string): Promise<Record<string, unknown> | null> {
    const res = await this.fetchBytesWithFallback(url, 'application/json');
    if (!res) return null;
    try {
      return JSON.parse(res.buf.toString('utf8')) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private async fetchWikiSummaryThumb(
    lang: 'en' | 'zh',
    title: string,
    queryHint?: string
  ): Promise<{ url: string; isVectorFallback: boolean } | null> {
    const slug = encodeURIComponent(title.replace(/\s+/g, '_'));
    const summary = await this.fetchJsonWithFallback(
      `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`
    );
    const thumb =
      (summary?.thumbnail as { source?: string } | undefined)?.source ||
      (summary?.originalimage as { source?: string } | undefined)?.source;
    const safeThumb = thumb && this.isSafePublicHttpUrl(thumb) ? thumb : null;

    if (safeThumb && !isUnrecognizableVectorThumb(safeThumb)) {
      return { url: safeThumb, isVectorFallback: false };
    }

    const canonical =
      (summary?.titles as { canonical?: string } | undefined)?.canonical ||
      title.replace(/\s+/g, '_');
    const mediaList = await this.fetchJsonWithFallback(
      `https://${lang}.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(canonical)}`
    );
    const items = (mediaList?.items as WikiMediaItem[] | undefined) ?? [];
    const rasterPick = pickBestWikiMediaItem(items, queryHint ?? title);
    if (rasterPick && this.isSafePublicHttpUrl(rasterPick)) {
      return { url: rasterPick, isVectorFallback: false };
    }

    return safeThumb ? { url: safeThumb, isVectorFallback: true } : null;
  }

  private async searchWikiSummaryThumb(
    lang: 'en' | 'zh',
    query: string
  ): Promise<{ url: string; isVectorFallback: boolean } | null> {
    const searchRes = await this.fetchJsonWithFallback(
      `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=2&format=json`
    );
    const hits = (searchRes?.query as { search?: Array<{ title?: string }> } | undefined)?.search;
    if (!hits) return null;
    let fallback: { url: string; isVectorFallback: boolean } | null = null;
    for (const hit of hits) {
      if (!hit.title) continue;
      const thumb = await this.fetchWikiSummaryThumb(lang, hit.title, query);
      if (!thumb) continue;
      if (!thumb.isVectorFallback) return thumb;
      if (!fallback) fallback = thumb;
    }
    return fallback;
  }

  private async resolveImageUrl(src: string): Promise<string | null> {
    const trimmed = src.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) {
      return this.isSafePublicHttpUrl(trimmed) ? trimmed : null;
    }

    const term = trimmed.replace(/^(?:wiki|search|photo):/i, '').trim();
    if (!term) return null;

    const isCjk = /[^\x00-\x7f]/.test(term);
    let vectorFallback: string | null = null;
    const consider = (res: { url: string; isVectorFallback: boolean } | null): string | null => {
      if (!res) return null;
      if (!res.isVectorFallback) return res.url;
      if (!vectorFallback) vectorFallback = res.url;
      return null;
    };

    const enExact = consider(await this.fetchWikiSummaryThumb('en', term, term));
    if (enExact) return enExact;

    if (isCjk) {
      const zhExact = consider(await this.fetchWikiSummaryThumb('zh', term, term));
      if (zhExact) return zhExact;

      const zhFuzzy = consider(await this.searchWikiSummaryThumb('zh', term));
      if (zhFuzzy) return zhFuzzy;
    }

    const enFuzzy = consider(await this.searchWikiSummaryThumb('en', term));
    if (enFuzzy) return enFuzzy;

    const commons = await this.fetchJsonWithFallback(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(term)}&gsrlimit=5&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&format=json`
    );
    const pages = (commons?.query as { pages?: Record<string, { title?: string; imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }> }> } | undefined)?.pages;
    if (pages) {
      for (const page of Object.values(pages)) {
        const title = page.title || '';
        if (title && (isBoilerplateWikiFile(title) || isUnrecognizableVectorThumb(title))) continue;
        const info = page.imageinfo?.[0];
        if (!info) continue;
        if (info.mime && !/^image\/(?:jpeg|png|webp)/i.test(info.mime)) continue;
        const candidate = info.thumburl || info.url;
        if (candidate && !isUnrecognizableVectorThumb(candidate) && this.isSafePublicHttpUrl(candidate)) {
          return candidate;
        }
      }
    }
    return vectorFallback;
  }

  private detectImageExt(buf: Buffer, contentType: string, url: string): string {
    const ct = contentType.toLowerCase();
    if (ct.includes('png')) return 'png';
    if (ct.includes('webp')) return 'webp';
    if (ct.includes('gif')) return 'gif';
    if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'gif';
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
    if (/\.png(?:\?|$)/i.test(url)) return 'png';
    if (/\.webp(?:\?|$)/i.test(url)) return 'webp';
    return 'jpg';
  }

  private retryRemoteImage(id: string): void {
    const el = this.engine.state.elements[id];
    if (!el || el.type !== 'image') return;
    const src = el.query || el.sourceUrl;
    if (!src) return;
    el.blobHash = undefined;
    el.loadStatus = 'loading';
    el.loadError = undefined;
    el.updatedAt = Date.now();
    this.engine.state.version += 1;
    this.engine.state.updatedAt = Date.now();
    this.broadcast({
      type: 'state_patch',
      state: this.engine.state,
    });
    this.hydrateRemoteImages([
      {
        op: 'image',
        id: el.id,
        src,
        pos: { kind: 'abs', x: el.x, y: el.y },
        w: el.w,
        h: el.h,
        caption: el.caption,
        color: el.color,
      },
    ]);
  }

  private hydrateRemoteImages(ops: BoardOp[]): void {
    const imgOps = ops.filter((op): op is Extract<BoardOp, { op: 'image' }> => op.op === 'image');
    if (imgOps.length === 0) return;

    const boardId = this.engine.state.id;
    const queue = [...imgOps];
    const concurrency = Math.min(3, queue.length);

    const markError = async (op: Extract<BoardOp, { op: 'image' }>) => {
      if (this.engine.state.id !== boardId) return;
      const target = this.engine.state.elements[op.id];
      if (!target || target.type !== 'image') return;
      target.loadStatus = 'error';
      target.loadError = '未找到匹配图片或网络超时';
      target.updatedAt = Date.now();
      this.engine.state.version += 1;
      this.engine.state.updatedAt = Date.now();
      await this.engine.flushPersist();
      this.broadcast({
        type: 'state_patch',
        state: this.engine.state,
        opsApplied: [op],
      });
    };

    const runWorker = async () => {
      while (queue.length > 0) {
        const op = queue.shift();
        if (!op) break;
        const existing = this.engine.state.elements[op.id];
        if (!existing || existing.type !== 'image' || existing.blobHash || existing.dataUrl) {
          continue;
        }
        try {
          const resolvedUrl = await this.resolveImageUrl(op.src);
          if (!resolvedUrl) {
            await markError(op);
            continue;
          }
          const downloaded = await this.fetchBytesWithFallback(
            resolvedUrl,
            'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8'
          );
          if (!downloaded) {
            await markError(op);
            continue;
          }

          const ext = this.detectImageExt(downloaded.buf, downloaded.contentType, resolvedUrl);
          const blobName = await this.store.putBlob(boardId, downloaded.buf, ext);
          if (this.engine.state.id !== boardId) continue;

          const target = this.engine.state.elements[op.id];
          if (!target || target.type !== 'image') continue;
          target.blobHash = blobName;
          target.sourceUrl = resolvedUrl;
          target.loadStatus = 'ready';
          target.loadError = undefined;
          target.updatedAt = Date.now();
          this.engine.state.version += 1;
          this.engine.state.updatedAt = Date.now();
          await this.engine.flushPersist();
          this.broadcast({
            type: 'state_patch',
            state: this.engine.state,
            opsApplied: [op],
          });
        } catch {
          await markError(op);
        }
      }
    };

    for (let i = 0; i < concurrency; i++) {
      void runWorker();
    }
  }

  private async serveStatic(pathname: string, res: http.ServerResponse): Promise<void> {
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidate = path.resolve(this.webDistDir, rel);
    if (!candidate.startsWith(this.webDistDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) {
        const ext = path.extname(candidate);
        const content = await fs.readFile(candidate);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(content);
        return;
      }
    } catch {
      // fallback to index.html for SPA
    }

    try {
      const indexHtml = await fs.readFile(path.join(this.webDistDir, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(indexHtml);
    } catch {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html><body style="font-family:-apple-system,system-ui;padding:48px;background:#fff;color:#1d1d1f"><h2>SyncSpace 本地服务运行中</h2></body></html>`
      );
    }
  }
}
