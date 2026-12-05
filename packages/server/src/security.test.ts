import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCorsHeaders, isAllowedOrigin } from './security.js';

describe('Local daemon origin allowlist & CORS', () => {
  it('allows missing origin, MCP sandbox null origin, loopback hosts, and desktop webviews', () => {
    assert.equal(isAllowedOrigin(undefined), true);
    assert.equal(isAllowedOrigin(''), true);
    assert.equal(isAllowedOrigin('null'), true);
    assert.equal(isAllowedOrigin('http://localhost:5173'), true);
    assert.equal(isAllowedOrigin('http://127.0.0.1:4321'), true);
    assert.equal(isAllowedOrigin('https://localhost:8443'), true);
    assert.equal(isAllowedOrigin('http://[::1]:4321'), true);
    assert.equal(isAllowedOrigin('vscode-webview://12345abc'), true);
    assert.equal(isAllowedOrigin('antigravity://workspace'), true);
    assert.equal(isAllowedOrigin('https://custom.local', ['https://custom.local']), true);
  });

  it('rejects external and spoofed origins', () => {
    assert.equal(isAllowedOrigin('https://evil.com'), false);
    assert.equal(isAllowedOrigin('http://localhost.evil.com'), false);
    assert.equal(isAllowedOrigin('http://127.0.0.1.evil.com:4321'), false);
    assert.equal(isAllowedOrigin('http://192.168.1.50:4321'), false);
    assert.equal(isAllowedOrigin('javascript:alert(1)'), false);
  });

  it('never emits wildcard Access-Control-Allow-Origin', () => {
    const allowedHeaders = buildCorsHeaders('http://127.0.0.1:4321');
    assert.equal(allowedHeaders['Access-Control-Allow-Origin'], 'http://127.0.0.1:4321');
    assert.equal(allowedHeaders.Vary, 'Origin');

    const sandboxHeaders = buildCorsHeaders('null');
    assert.equal(sandboxHeaders['Access-Control-Allow-Origin'], 'null');

    const blockedHeaders = buildCorsHeaders('https://evil.com');
    assert.equal(blockedHeaders['Access-Control-Allow-Origin'], undefined);
    assert.equal(blockedHeaders.Vary, 'Origin');

    const noOriginHeaders = buildCorsHeaders(undefined);
    assert.equal(noOriginHeaders['Access-Control-Allow-Origin'], undefined);
  });
});
