import React from 'react';
import ReactDOM from 'react-dom/client';
import {
  App as McpApp,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
  type McpUiStyles,
} from '@modelcontextprotocol/ext-apps/app-with-deps';
import './styles/theme.css';
import { App } from './App';
import { AppErrorBoundary } from './components/ErrorBoundary';

interface SyncSpaceMcpBridge {
  app: McpApp;
  connected: boolean;
  daemonUrl: string;
  lastToolInput: Record<string, unknown> | null;
  lastToolResult: unknown;
  getHostContext: () => McpUiHostContext | undefined;
  getHostCapabilities: () => ReturnType<McpApp['getHostCapabilities']>;
  canSendMessage: () => boolean;
  canUpdateModelContext: () => boolean;
  fetchStateOverMcp: () => Promise<unknown | null>;
  applyDslOverMcp: (dsl: string) => Promise<unknown | null>;
  sendMessageToHost: (text: string, target?: 'background' | 'current') => Promise<boolean>;
  updateModelContext: (text: string) => Promise<boolean>;
  updateModelContextWithResource: (text: string) => Promise<boolean>;
  openExternalLink: (url: string) => Promise<boolean>;
}

declare global {
  interface Window {
    __SYNCSPACE_MCP__?: boolean;
    __SYNCSPACE_DAEMON_URL__?: string;
    __SYNCSPACE_MCP_BRIDGE__?: SyncSpaceMcpBridge;
  }
}

const DEFAULT_DAEMON_URL = 'http://127.0.0.1:4321';

function normalizeDaemonUrl(candidate?: unknown): string {
  if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
    return candidate.trim().replace(/\/+$/, '');
  }
  return DEFAULT_DAEMON_URL;
}

// Establish daemon origin BEFORE mounting React so WebSocket + /api calls connect cleanly
// even inside an isolated MCP App iframe origin.
window.__SYNCSPACE_MCP__ = true;
window.__SYNCSPACE_DAEMON_URL__ = normalizeDaemonUrl(window.__SYNCSPACE_DAEMON_URL__);

/**
 * In MCP App sandboxes, window.location is a unique isolated or opaque origin.
 * Transparently route relative `/api/...` fetches to the local SyncSpace daemon.
 */
function installRelativeApiFetchShim(): void {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const base = normalizeDaemonUrl(window.__SYNCSPACE_DAEMON_URL__);
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return nativeFetch(`${base}${input}`, init);
    }
    if (input instanceof URL && input.origin === window.location.origin && input.pathname.startsWith('/api/')) {
      return nativeFetch(`${base}${input.pathname}${input.search}`, init);
    }
    return nativeFetch(input, init);
  };
}

/**
 * Gently adopt host typography & subtle accent variables while strictly preserving
 * SyncSpace's luminous pure-white (#FFFFFF) canvas aesthetic.
 */
function applyGentleHostTheme(ctx: McpUiHostContext | undefined, mcpApp: McpApp): void {
  if (!ctx) return;

  if (ctx.theme) {
    document.documentElement.dataset.mcpHostTheme = ctx.theme;
  }

  if (ctx.styles?.css?.fonts) {
    try {
      applyHostFonts(ctx.styles.css.fonts);
    } catch {
      // ignore invalid font CSS
    }
  }

  if (ctx.styles?.variables) {
    // Only forward typography and subtle ring/border tokens — never let a dark host
    // invert our pure-white spatial canvas into murky dark gray.
    const gentleVars: Record<string, string | undefined> = {};
    const allowKeys = [
      '--color-ring-primary',
      '--border-radius-md',
      '--border-radius-lg',
    ] as const;
    const vars = ctx.styles.variables as Record<string, string | undefined>;
    for (const key of allowKeys) {
      if (vars[key]) {
        gentleVars[key] = vars[key];
      }
    }
    if (Object.keys(gentleVars).length > 0) {
      applyHostStyleVariables(gentleVars as McpUiStyles);
    }
  }

  // Keep pure white whiteboard surface intact
  document.documentElement.style.backgroundColor = '#FFFFFF';
  document.body.style.backgroundColor = '#FFFFFF';

  // In inline conversation mode, containerDimensions.maxHeight is set (up to 800px).
  // Request a generous interactive canvas height instead of the 150px inline default.
  const dims = ctx.containerDimensions as { maxHeight?: number; height?: number } | undefined;
  const maxInlineHeight = dims?.maxHeight;
  if (typeof maxInlineHeight === 'number' && maxInlineHeight > 0 && !dims?.height) {
    const targetHeight = Math.min(680, Math.max(460, Math.floor(maxInlineHeight)));
    const rootEl = document.getElementById('root');
    if (rootEl) {
      rootEl.style.minHeight = `${targetHeight}px`;
      rootEl.style.height = `${targetHeight}px`;
    }
    void mcpApp
      .sendSizeChanged({
        width: Math.max(320, Math.ceil(window.innerWidth || 960)),
        height: targetHeight,
      })
      .catch(() => {
        // host may ignore size changes on aux_pane / global surfaces
      });
  }
}

async function bootstrapMcpApp(): Promise<void> {
  installRelativeApiFetchShim();

  const mcpApp = new McpApp(
    { name: 'syncspace', version: '0.1.0' },
    {},
    { autoResize: true }
  );

  const bridge: SyncSpaceMcpBridge = {
    app: mcpApp,
    connected: false,
    daemonUrl: window.__SYNCSPACE_DAEMON_URL__ || DEFAULT_DAEMON_URL,
    lastToolInput: null,
    lastToolResult: null,
    getHostContext: () => mcpApp.getHostContext(),
    getHostCapabilities: () => mcpApp.getHostCapabilities(),
    canSendMessage: () => Boolean(bridge.connected && mcpApp.getHostCapabilities()?.message),
    canUpdateModelContext: () => Boolean(bridge.connected && mcpApp.getHostCapabilities()?.updateModelContext),
    fetchStateOverMcp: async () => {
      if (!bridge.connected || !mcpApp.getHostCapabilities()?.serverTools) return null;
      try {
        const res = await mcpApp.callServerTool({ name: 'app_board_state', arguments: {} });
        return res.structuredContent ?? res;
      } catch {
        return null;
      }
    },
    applyDslOverMcp: async (dsl: string) => {
      if (!bridge.connected || !mcpApp.getHostCapabilities()?.serverTools) return null;
      try {
        const res = await mcpApp.callServerTool({ name: 'app_apply_dsl', arguments: { dsl } });
        return res.structuredContent ?? res;
      } catch {
        return null;
      }
    },
    sendMessageToHost: async (text: string, target: 'background' | 'current' = 'background') => {
      if (!bridge.connected || !mcpApp.getHostCapabilities()?.message) return false;
      const baseMsg = {
        role: 'user' as const,
        content: [{ type: 'text' as const, text }],
      };
      if (target === 'background') {
        const bgPayload = {
          ...baseMsg,
          _meta: { 'com.google.antigravity/message': { target: 'new' } },
        };
        try {
          const res = await mcpApp.sendMessage(
            bgPayload as Parameters<McpApp['sendMessage']>[0]
          );
          return !res.isError;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/schema|_meta|validation/i.test(msg)) {
            return false;
          }
          return false;
        }
      }
      try {
        const res = await mcpApp.sendMessage(baseMsg);
        return !res.isError;
      } catch {
        return false;
      }
    },
    updateModelContext: async (text: string) => {
      if (!bridge.connected || !mcpApp.getHostCapabilities()?.updateModelContext) return false;
      try {
        await mcpApp.updateModelContext({
          content: text ? [{ type: 'text', text }] : [],
        });
        return true;
      } catch {
        return false;
      }
    },
    updateModelContextWithResource: async (text: string) => {
      if (!bridge.connected || !mcpApp.getHostCapabilities()?.updateModelContext) return false;
      try {
        await mcpApp.updateModelContext({
          content: text
            ? [
                { type: 'text', text },
                {
                  type: 'resource_link',
                  uri: 'board://active/summary',
                  name: 'SyncSpace 实时画板',
                  mimeType: 'text/plain',
                },
              ]
            : [],
        });
        return true;
      } catch {
        return false;
      }
    },
    openExternalLink: async (url: string) => {
      if (!bridge.connected || !mcpApp.getHostCapabilities()?.openLinks) return false;
      try {
        const res = await mcpApp.openLink({ url });
        return !res.isError;
      } catch {
        return false;
      }
    },
  };

  window.__SYNCSPACE_MCP_BRIDGE__ = bridge;

  // Register ALL handlers BEFORE connect() so no host notification is ever missed.
  mcpApp.ontoolinput = (params) => {
    bridge.lastToolInput = (params.arguments ?? null) as Record<string, unknown> | null;
    window.dispatchEvent(new CustomEvent('syncspace:mcp-tool-input', { detail: params }));
  };

  mcpApp.ontoolresult = (result) => {
    bridge.lastToolResult = result;
    const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
    if (sc && typeof sc.daemonUrl === 'string') {
      const nextUrl = normalizeDaemonUrl(sc.daemonUrl);
      window.__SYNCSPACE_DAEMON_URL__ = nextUrl;
      bridge.daemonUrl = nextUrl;
    }
    window.dispatchEvent(new CustomEvent('syncspace:mcp-tool-result', { detail: result }));
  };

  mcpApp.ontoolcancelled = (params) => {
    window.dispatchEvent(new CustomEvent('syncspace:mcp-tool-cancelled', { detail: params }));
  };

  mcpApp.onhostcontextchanged = (ctx) => {
    applyGentleHostTheme(ctx, mcpApp);
    window.dispatchEvent(new CustomEvent('syncspace:mcp-host-context', { detail: ctx }));
  };

  // Connect to MCP App host when embedded in an iframe; fall back gracefully if opened standalone.
  const isIframe = window.parent !== window;
  if (isIframe) {
    try {
      await Promise.race([
        mcpApp.connect().then(() => {
          bridge.connected = true;
          applyGentleHostTheme(mcpApp.getHostContext(), mcpApp);
          window.dispatchEvent(
            new CustomEvent('syncspace:mcp-connected', {
              detail: {
                connected: true,
                canSendMessage: bridge.canSendMessage(),
                canUpdateModelContext: bridge.canUpdateModelContext(),
              },
            })
          );
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch (err) {
      console.warn('[SyncSpace] MCP App host handshake unavailable, falling back to live daemon:', err);
    }
  }

  const rootEl = document.getElementById('root');
  if (rootEl) {
    ReactDOM.createRoot(rootEl).render(
      <React.StrictMode>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </React.StrictMode>
    );
  }
}

void bootstrapMcpApp();
