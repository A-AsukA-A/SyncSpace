import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BoardEngine, BoardStore } from '@syncspace/engine';
import {
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCE_URI,
  createSyncSpaceMcpServer,
} from './index.js';

function firstText(res: unknown): string {
  const obj = res as { content?: unknown };
  const arr = Array.isArray(obj?.content) ? obj.content : [];
  const first = arr[0] as { text?: string } | undefined;
  return first?.text ?? '';
}

describe('SyncSpace MCP Server', () => {
  const tempDirs: string[] = [];

  after(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function setupServerAndClient() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'syncspace-mcp-test-'));
    tempDirs.push(tmpDir);
    const store = new BoardStore(tmpDir);
    const localEngine = await BoardEngine.loadOrCreate(store, 'mcp-test-board', 'MCP 测试看板');
    const server = createSyncSpaceMcpServer({ localEngine });
    const client = new Client({ name: 'syncspace-test-client', version: '0.1.0' });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    return { server, client, localEngine };
  }

  it('exposes all SyncSpace tools, applies DSL including widgets, and reads compact semantic state', async () => {
    const { server, client, localEngine } = await setupServerAndClient();
    try {
      const toolsRes = await client.listTools();
      const toolNames = toolsRes.tools.map((t) => t.name);
      for (const expected of [
        'open_board',
        'board_ops',
        'board_read',
        'board_peek',
        'board_history',
        'board_watch',
        'app_board_state',
        'app_apply_dsl',
      ]) {
        assert.ok(toolNames.includes(expected), `Missing MCP tool: ${expected}`);
      }

      const openRes = await client.callTool({ name: 'open_board', arguments: {} });
      const openText = firstText(openRes);
      assert.match(openText, /MCP 测试看板/);

      const dsl = [
        'card c1 "核心结论" "先用低维可视化建立直觉" @64,80 w=280 h=120 #blue',
        'formula f1 "L(\\\\theta) = \\\\frac{1}{2}(y - \\\\hat{y})^2" @64,230 #ink "均方误差"',
        'widget w1 plot "正弦调参" @380,80 w=480 h=340 #blue <<<',
        '{"kind":"plot","xRange":[-3.14,3.14],"params":[{"name":"a","label":"振幅","min":0.5,"max":3,"defaultValue":1.5}],"curves":[{"label":"y","expr":"a*sin(x)"}]}',
        '>>>',
      ].join('\n');

      const opsRes = await client.callTool({
        name: 'board_ops',
        arguments: { dsl },
      });
      const opsText = firstText(opsRes);
      assert.match(opsText, /Applied 3 ops/);
      const structured = opsRes.structuredContent as {
        createdIds: string[];
        version: number;
      };
      assert.deepEqual(structured.createdIds, ['c1', 'f1', 'w1']);
      assert.ok(structured.version > 0);
      assert.equal(localEngine.state.elements.w1?.type, 'widget');

      const readRes = await client.callTool({
        name: 'board_read',
        arguments: { detailIds: ['c1'] },
      });
      const readText = firstText(readRes);
      assert.match(readText, /card c1 "核心结论"/);
      assert.match(readText, /widget w1 plot "正弦调参"/);
      assert.match(readText, /formula f1/);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('supports archiving and restoring semantic history cards and reading the MCP App resource', async () => {
    const { server, client, localEngine } = await setupServerAndClient();
    try {
      await client.callTool({
        name: 'board_ops',
        arguments: {
          dsl: [
            'box b1 "阶段一草稿" @80,80 w=180 h=60 #slate',
            'arch b1 "归档草稿" "保留方案一结构" clear',
          ].join('\n'),
        },
      });

      assert.equal(localEngine.state.order.length, 0);
      assert.equal(localEngine.history.length, 1);
      const cardId = localEngine.history[0].id;

      const listRes = await client.callTool({
        name: 'board_history',
        arguments: { action: 'list' },
      });
      const listText = firstText(listRes);
      assert.match(listText, /归档草稿/);

      const restoreRes = await client.callTool({
        name: 'board_history',
        arguments: { action: 'restore', cardId },
      });
      const restoreText = firstText(restoreRes);
      assert.match(restoreText, /Restored "归档草稿"/);
      assert.equal(localEngine.state.elements.b1?.type, 'box');

      const resourceRes = await client.readResource({ uri: MCP_APP_RESOURCE_URI });
      assert.equal(resourceRes.contents.length, 1);
      const content = resourceRes.contents[0] as { mimeType?: string; text?: string };
      assert.equal(content.mimeType, MCP_APP_MIME_TYPE);
      assert.ok(
        content.text &&
          (content.text.includes('window.__SYNCSPACE_MCP__=true') ||
            content.text.includes('SyncSpace MCP App'))
      );
    } finally {
      await client.close();
      await server.close();
    }
  });
});
