const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DESKTOP_WEBVIEW_SCHEMES = new Set(['vscode-webview:', 'antigravity:', 'app:', 'file:']);

/**
 * Checks whether an HTTP or WebSocket Origin is safe to access the local SyncSpace daemon.
 * Allows missing Origin (same-origin / CLI / Node / MCP), 'null' (MCP App sandboxed iframes),
 * desktop webview schemes, loopback HTTP(S) hosts, and explicit SYNCSPACE_ALLOWED_ORIGINS entries.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  extraAllowedOrigins?: string[]
): boolean {
  if (!origin) return true;
  const trimmed = origin.trim();
  if (!trimmed) return true;
  if (trimmed === 'null') return true;

  const envExtras = (process.env.SYNCSPACE_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (envExtras.includes(trimmed) || extraAllowedOrigins?.includes(trimmed)) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (DESKTOP_WEBVIEW_SCHEMES.has(parsed.protocol)) {
      return true;
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Builds strict CORS response headers echoing an allowlisted Origin (never '*').
 */
export function buildCorsHeaders(
  origin: string | undefined,
  extraAllowedOrigins?: string[]
): Record<string, string> {
  if (origin && isAllowedOrigin(origin, extraAllowedOrigins)) {
    return {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Private-Network': 'true',
    };
  }
  return { Vary: 'Origin' };
}
