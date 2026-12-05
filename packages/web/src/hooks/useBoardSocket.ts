import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AICursorState,
  AIStatusPhase,
  BoardState,
  BoardSummary,
  HistoryCard,
  HostConnectionStatus,
  LocalModelCatalog,
  ProviderConfig,
  TokenTelemetry,
  WsClientMessage,
  WsServerMessage,
} from '@syncspace/protocol';
import { captureBoardRoiHighFidelity } from '../utils/export-board';

export interface ToastItem {
  id: string;
  level: 'info' | 'success' | 'warn' | 'error';
  text: string;
}

export type SanitizedConfig = Omit<ProviderConfig, 'apiKey'> & { hasApiKey: boolean };

export interface McpHostCapabilitiesState {
  connected: boolean;
  canSendMessage: boolean;
  canUpdateModelContext: boolean;
}

interface GlobalMcpBridgeLike {
  connected?: boolean;
  canSendMessage?: () => boolean;
  canUpdateModelContext?: () => boolean;
  sendMessageToHost?: (text: string, target?: 'background' | 'current') => Promise<boolean>;
  updateModelContextWithResource?: (text: string) => Promise<boolean>;
  updateModelContext?: (text: string) => Promise<boolean>;
}

const DEFAULT_DAEMON_HTTP = 'http://127.0.0.1:4321';
const DEFAULT_DAEMON_WS = 'ws://127.0.0.1:4321/ws';

declare global {
  interface Window {
    __SYNCSPACE_DAEMON_URL__?: string;
    __SYNCSPACE_MCP__?: boolean;
  }
}

function getMcpBridge(): GlobalMcpBridgeLike | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { __SYNCSPACE_MCP_BRIDGE__?: GlobalMcpBridgeLike }).__SYNCSPACE_MCP_BRIDGE__;
}

export interface DaemonEndpoints {
  httpBase: string;
  wsUrl: string;
  isFallbackDaemon: boolean;
}

/**
 * Resolves the daemon HTTP + WebSocket endpoints.
 * Works seamlessly in:
 * - Standard local browser (`http://127.0.0.1:4321` or Vite dev proxy on `:5173`)
 * - MCP App iframes setting `window.__SYNCSPACE_DAEMON_URL__` / `window.__SYNCSPACE_MCP__`
 * - Embedded `?embed=1` views & isolated sandbox origins (`about:srcdoc`, `null` origin)
 * - Explicit `?server=http://...` override
 */
export function resolveDaemonEndpoints(embedded?: boolean): DaemonEndpoints {
  if (typeof window === 'undefined') {
    return { httpBase: DEFAULT_DAEMON_HTTP, wsUrl: DEFAULT_DAEMON_WS, isFallbackDaemon: true };
  }

  // Highest priority: explicit MCP App host-injected daemon URL
  const injectedDaemon = window.__SYNCSPACE_DAEMON_URL__;
  if (typeof injectedDaemon === 'string' && injectedDaemon.trim()) {
    const clean = injectedDaemon.trim().replace(/\/+$/, '');
    const ws = `${clean.replace(/^http/i, 'ws')}/ws`;
    return { httpBase: clean, wsUrl: ws, isFallbackDaemon: false };
  }

  let explicitServer: string | null = null;
  let embedQuery = false;
  try {
    const params = new URLSearchParams(window.location.search);
    explicitServer = params.get('server') || params.get('daemon');
    embedQuery = params.get('embed') === '1';
  } catch {
    // Sandboxed iframe without readable search params
  }

  if (explicitServer) {
    const clean = explicitServer.replace(/\/+$/, '');
    const ws = `${clean.replace(/^http/i, 'ws')}/ws`;
    return { httpBase: clean, wsUrl: ws, isFallbackDaemon: false };
  }

  const { protocol, host, hostname, port } = window.location;
  const isOpaqueOrSandboxed =
    !host ||
    hostname === '' ||
    window.origin === 'null' ||
    protocol === 'about:' ||
    protocol === 'blob:' ||
    protocol === 'data:' ||
    protocol === 'file:';

  const isLocalDaemonOrDev =
    (hostname === '127.0.0.1' || hostname === 'localhost') &&
    (port === '4321' || port === '5173' || port === '4173');

  const isMcpOrEmbedded = Boolean(embedded || embedQuery || window.__SYNCSPACE_MCP__);

  if (isOpaqueOrSandboxed || (isMcpOrEmbedded && !isLocalDaemonOrDev)) {
    return {
      httpBase: DEFAULT_DAEMON_HTTP,
      wsUrl: DEFAULT_DAEMON_WS,
      isFallbackDaemon: true,
    };
  }

  const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    httpBase: '',
    wsUrl: `${wsProto}//${host}/ws`,
    isFallbackDaemon: false,
  };
}

export interface UseBoardSocketOptions {
  embedded?: boolean;
}

export function useBoardSocket(options: UseBoardSocketOptions = {}) {
  const initialEndpoints = resolveDaemonEndpoints(options.embedded);

  const [connected, setConnected] = useState(false);
  const [apiBase, setApiBase] = useState<string>(initialEndpoints.httpBase);
  const [state, setState] = useState<BoardState | null>(null);
  const [history, setHistory] = useState<HistoryCard[]>([]);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [config, setConfig] = useState<SanitizedConfig>({
    provider: 'host',
    model: 'gemini-4-hydrogen',
    effort: 'medium',
    hostMessageTarget: 'background',
    visualSelfCheck: false,
    autoRespond: true,
    debounceMs: 520,
    hasApiKey: true,
  });
  const [localModels, setLocalModels] = useState<LocalModelCatalog | null>(null);
  const [hostStatus, setHostStatus] = useState<HostConnectionStatus>({
    mcpConnected: false,
    mcpSupportsSampling: false,
    activeWatchers: 0,
    antigravityApiAvailable: false,
    agyAvailable: false,
    agyWarm: false,
  });
  const [mcpCapabilities, setMcpCapabilities] = useState<McpHostCapabilitiesState>(() => {
    const b = getMcpBridge();
    return {
      connected: Boolean(b?.connected),
      canSendMessage: Boolean(b?.canSendMessage?.()),
      canUpdateModelContext: Boolean(b?.canUpdateModelContext?.()),
    };
  });
  const [telemetry, setTelemetry] = useState<TokenTelemetry>({
    lastInputTokens: 0,
    lastOutputTokens: 0,
    lastOpsCount: 0,
    lastTtftMs: 0,
    sessionTotalTokens: 0,
    sessionTotalOps: 0,
    provider: 'demo',
    model: 'syncspace-demo',
  });
  const [aiStatus, setAiStatus] = useState<{ phase: AIStatusPhase; message?: string }>({
    phase: 'idle',
  });
  const [aiCursor, setAiCursor] = useState<AICursorState>({
    visible: false,
    x: 400,
    y: 300,
    phase: 'idle',
  });
  const [streamToken, setStreamToken] = useState<{
    active: boolean;
    targetId?: string;
    kind?: 'thinking' | 'doc' | 'svg' | 'formula' | 'step' | 'text' | 'diagram';
    previewText?: string;
    tokenCount: number;
  }>({ active: false, tokenCount: 0 });
  const [freshAiIds, setFreshAiIds] = useState<Set<string>>(new Set());
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const stateRef = useRef<BoardState | null>(null);
  const apiBaseRef = useRef<string>(initialEndpoints.httpBase);
  stateRef.current = state;
  apiBaseRef.current = apiBase;

  const pushToast = useCallback((level: ToastItem['level'], text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, level, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const send = useCallback((msg: WsClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const refreshStateFromHttp = useCallback(async () => {
    try {
      const res = await fetch(`${apiBaseRef.current}/api/mcp/state`);
      if (res.ok) {
        const data = (await res.json()) as { state?: BoardState; history?: HistoryCard[] };
        if (data.history) setHistory(data.history);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  const refreshLocalModels = useCallback(async (forceRefresh = false) => {
    try {
      const res = await fetch(`${apiBaseRef.current}/api/models${forceRefresh ? '?refresh=1' : ''}`);
      if (res.ok) {
        const data = (await res.json()) as LocalModelCatalog;
        setLocalModels(data);
        return data;
      }
    } catch {
      // ignore transient errors
    }
    return null;
  }, []);

  const saveConfig = useCallback(
    async (partial: Partial<ProviderConfig>, options?: { silent?: boolean }) => {
      try {
        const res = await fetch(`${apiBaseRef.current}/api/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(partial),
        });
        if (res.ok) {
          const updated = (await res.json()) as SanitizedConfig;
          setConfig(updated);
          if (!options?.silent) {
            const label =
              updated.provider === 'host'
                ? updated.model
                : `${updated.provider} · ${updated.model}`;
            pushToast('success', `已切换至 ${label}`);
          }
        } else if (!options?.silent) {
          pushToast('error', '保存模型设置失败');
        }
      } catch {
        if (!options?.silent) {
          pushToast('error', '无法连接本地 SyncSpace 服务');
        }
      }
    },
    [pushToast]
  );

  const syncHostModelContext = useCallback((summaryText: string) => {
    const bridge = getMcpBridge();
    if (!bridge?.connected || !bridge.canUpdateModelContext?.()) return;
    if (bridge.updateModelContextWithResource) {
      void bridge.updateModelContextWithResource(summaryText);
    } else if (bridge.updateModelContext) {
      void bridge.updateModelContext(summaryText);
    }
  }, []);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let forceDefaultFallback = false;
    let openedOnce = false;

    const connect = () => {
      const resolved = resolveDaemonEndpoints(options.embedded);
      const targetWsUrl = forceDefaultFallback ? DEFAULT_DAEMON_WS : resolved.wsUrl;
      const targetHttpBase = forceDefaultFallback ? DEFAULT_DAEMON_HTTP : resolved.httpBase;
      setApiBase(targetHttpBase);
      apiBaseRef.current = targetHttpBase;

      let ws: WebSocket;
      try {
        ws = new WebSocket(targetWsUrl);
      } catch {
        if (!forceDefaultFallback && targetWsUrl !== DEFAULT_DAEMON_WS) {
          forceDefaultFallback = true;
          reconnectTimer = setTimeout(connect, 250);
          return;
        }
        reconnectTimer = setTimeout(connect, 1400);
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        openedOnce = true;
        setConnected(true);
        const b = getMcpBridge();
        ws.send(
          JSON.stringify({
            type: 'ui_hello',
            isMcpApp: Boolean(window.__SYNCSPACE_MCP__ || options.embedded),
            canSendMessage: Boolean(b?.canSendMessage?.()),
            canUpdateModelContext: Boolean(b?.canUpdateModelContext?.()),
          } satisfies WsClientMessage)
        );
      };

      ws.onclose = () => {
        setConnected(false);
        if (closed) return;
        // If same-origin WS never connected (e.g. MCP App served from host proxy), fall back to local daemon
        if (!openedOnce && !forceDefaultFallback && targetWsUrl !== DEFAULT_DAEMON_WS) {
          forceDefaultFallback = true;
          reconnectTimer = setTimeout(connect, 220);
          return;
        }
        reconnectTimer = setTimeout(connect, 1200);
      };

      ws.onerror = () => {
        // Let onclose drive reconnect / fallback cleanly
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as WsServerMessage;
          switch (msg.type) {
            case 'init':
              setState(msg.state);
              setHistory(msg.history);
              setBoards(msg.boards);
              setConfig(msg.config);
              setTelemetry(msg.telemetry);
              if (msg.hostStatus) setHostStatus(msg.hostStatus);
              if (msg.localModels) setLocalModels(msg.localModels);
              break;
            case 'state_patch': {
              const prevIds = new Set(stateRef.current?.order ?? []);
              setState(msg.state);
              if (msg.batchId) {
                const newIds = msg.state.order.filter((id) => !prevIds.has(id));
                if (newIds.length > 0) {
                  setFreshAiIds((prev) => new Set([...prev, ...newIds]));
                  setTimeout(() => {
                    setFreshAiIds((prev) => {
                      const next = new Set(prev);
                      newIds.forEach((id) => next.delete(id));
                      return next;
                    });
                  }, 1500);
                }
              }
              if (msg.focusTargetId) {
                setFocusTargetId(msg.focusTargetId);
                setTimeout(() => setFocusTargetId(null), 600);
              }
              break;
            }
            case 'ai_cursor':
              setAiCursor(msg.cursor);
              break;
            case 'ai_status':
              setAiStatus({ phase: msg.phase, message: msg.message });
              if (msg.phase === 'idle' || msg.phase === 'error') {
                setStreamToken((prev) => (prev.active ? { active: false, tokenCount: prev.tokenCount } : prev));
              }
              break;
            case 'ai_stream_token':
              setStreamToken({
                active: msg.active,
                targetId: msg.targetId,
                kind: msg.kind,
                previewText: msg.previewText,
                tokenCount: msg.tokenCount,
              });
              break;
            case 'history_updated':
              setHistory(msg.history);
              break;
            case 'boards_updated':
              setBoards(msg.boards);
              break;
            case 'telemetry':
              setTelemetry(msg.telemetry);
              break;
            case 'host_status':
              setHostStatus(msg.hostStatus);
              break;
            case 'models_updated':
              setLocalModels(msg.localModels);
              break;
            case 'host_dispatch': {
              void (async () => {
                const bridge = getMcpBridge();
                let delivered = false;
                let channel: 'mcp_app_message' | 'mcp_app_context' | 'none' = 'none';
                let error: string | undefined;

                try {
                  if (msg.urgent && bridge?.connected && bridge.canSendMessage?.() && bridge.sendMessageToHost) {
                    delivered = await bridge.sendMessageToHost(msg.prompt, msg.target ?? 'background');
                    channel = delivered ? 'mcp_app_message' : 'none';
                  } else if (bridge?.connected && bridge.canUpdateModelContext?.()) {
                    const ok = bridge.updateModelContextWithResource
                      ? await bridge.updateModelContextWithResource(msg.compactContext)
                      : bridge.updateModelContext
                      ? await bridge.updateModelContext(msg.compactContext)
                      : false;
                    channel = ok ? 'mcp_app_context' : 'none';
                  }
                } catch (err) {
                  error = err instanceof Error ? err.message : String(err);
                }

                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(
                    JSON.stringify({
                      type: 'host_bridge_ack',
                      dispatchId: msg.dispatchId,
                      delivered,
                      channel,
                      clientLabel: delivered ? 'Antigravity' : undefined,
                      error,
                    } satisfies WsClientMessage)
                  );
                }
              })();
              break;
            }
            case 'toast':
              pushToast(msg.level, msg.text);
              break;
            case 'request_roi': {
              const curr = stateRef.current;
              if (curr) {
                void captureBoardRoiHighFidelity(curr, msg.rect, apiBaseRef.current).then((dataUrl) => {
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(
                      JSON.stringify({
                        type: 'roi_response',
                        requestId: msg.requestId,
                        dataUrl,
                      } satisfies WsClientMessage)
                    );
                  }
                });
              }
              break;
            }
          }
        } catch {
          // ignore malformed messages
        }
      };
    };

    connect();

    // If MCP App tool result provides a custom daemonUrl after mount, reconnect to it cleanly
    const onMcpToolResult = () => {
      const injected = window.__SYNCSPACE_DAEMON_URL__?.trim().replace(/\/+$/, '');
      if (injected && injected !== apiBaseRef.current) {
        wsRef.current?.close();
      }
    };
    const onMcpConnected = () => {
      const b = getMcpBridge();
      const canSend = Boolean(b?.canSendMessage?.());
      const canCtx = Boolean(b?.canUpdateModelContext?.());
      setMcpCapabilities({
        connected: Boolean(b?.connected),
        canSendMessage: canSend,
        canUpdateModelContext: canCtx,
      });
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'ui_hello',
            isMcpApp: Boolean(window.__SYNCSPACE_MCP__ || options.embedded),
            canSendMessage: canSend,
            canUpdateModelContext: canCtx,
          } satisfies WsClientMessage)
        );
      }
    };
    window.addEventListener('syncspace:mcp-connected', onMcpConnected);
    window.addEventListener('syncspace:mcp-tool-result', onMcpToolResult);

    return () => {
      closed = true;
      clearTimeout(reconnectTimer);
      window.removeEventListener('syncspace:mcp-connected', onMcpConnected);
      window.removeEventListener('syncspace:mcp-tool-result', onMcpToolResult);
      wsRef.current?.close();
    };
  }, [options.embedded, pushToast]);

  return {
    connected,
    apiBase,
    state,
    history,
    boards,
    config,
    localModels,
    hostStatus,
    mcpCapabilities,
    telemetry,
    aiStatus,
    aiCursor,
    streamToken,
    freshAiIds,
    focusTargetId,
    toasts,
    send,
    saveConfig,
    refreshLocalModels,
    syncHostModelContext,
    pushToast,
    refreshStateFromHttp,
  };
}
