import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BoardState, HistoryCard } from '@syncspace/protocol';
import {
  exportBoardToMarkdown,
  exportBoardToProjectJson,
  exportBoardToSvg,
  parseSyncSpaceProjectFile,
} from './export-board.js';

function createSampleBoard(): BoardState {
  return {
    id: 'board-export-test',
    title: '导出测试看板 <Alpha & Beta>',
    version: 7,
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    stageRect: { x: 0, y: 0, w: 1440, h: 900 },
    elements: {
      t1: {
        id: 't1',
        type: 'text',
        text: '导出测试看板 <Alpha & Beta>',
        size: 'l',
        variant: 'plain',
        x: 64,
        y: 40,
        w: 420,
        h: 44,
        z: 1,
        color: 'ink',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      c1: {
        id: 'c1',
        type: 'card',
        title: '核心推导 & "引号"',
        body: '第1行\n第2行 <tag>',
        x: 64,
        y: 112,
        w: 280,
        h: 120,
        z: 2,
        color: 'blue',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      f1: {
        id: 'f1',
        type: 'formula',
        tex: '\\nabla J(\\theta) = \\frac{1}{m} X^T(X\\theta - y)',
        caption: '梯度公式',
        display: 'block',
        x: 380,
        y: 112,
        w: 360,
        h: 88,
        z: 3,
        color: 'ink',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      s1: {
        id: 's1',
        type: 'step',
        indexLabel: '01',
        title: '初始化参数',
        body: '设定学习率 eta=0.1',
        x: 64,
        y: 260,
        w: 280,
        h: 110,
        z: 4,
        color: 'emerald',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      conn1: {
        id: 'conn1',
        type: 'connector',
        fromId: 'c1',
        toId: 'f1',
        label: '推导',
        lineStyle: 'solid',
        bidirectional: false,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        z: 5,
        color: 'slate',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      w_plot: {
        id: 'w_plot',
        type: 'widget',
        title: '衰减曲线',
        widgetKind: 'plot',
        spec: {
          kind: 'plot',
          xRange: [2, 2],
          params: [{ name: 'a', label: '振幅', min: 0.5, max: 3, defaultValue: 1 }],
          curves: [{ label: 'f(x)', expr: 'a * sin(x)' }],
          caption: '单点退化区间保护',
        },
        state: { params: { a: 2.5 } },
        x: 64,
        y: 400,
        w: 480,
        h: 320,
        z: 6,
        color: 'blue',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      w_tbl: {
        id: 'w_tbl',
        type: 'widget',
        title: '模型对比',
        widgetKind: 'table',
        spec: {
          kind: 'table',
          searchable: true,
          columns: [
            { key: 'name', label: '模型' },
            { key: 'ms', label: '延迟', numeric: true },
          ],
          rows: [
            { name: 'Flash', ms: 18 },
            { name: 'Pro', ms: 42 },
            { name: 'Lite', ms: 9 },
          ],
        },
        state: { filterQuery: 'l', sortKey: 'ms', sortDir: 'asc' },
        x: 576,
        y: 400,
        w: 440,
        h: 280,
        z: 7,
        color: 'indigo',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      w_step: {
        id: 'w_step',
        type: 'widget',
        title: '梯度下降推演',
        widgetKind: 'stepper',
        spec: {
          kind: 'stepper',
          steps: [
            { label: '01', title: '前向计算', body: '计算损失函数' },
            { label: '02', title: '反向传播', body: '更新参数', formula: 'w := w - lr * g' },
          ],
        },
        state: { stepIndex: 1 },
        x: 64,
        y: 748,
        w: 480,
        h: 240,
        z: 8,
        color: 'amber',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
      d1: {
        id: 'd1',
        type: 'frame',
        kind: 'doc',
        title: '补充讲义',
        markdown: '这里是 **Markdown** 讲义内容。',
        x: 1050,
        y: 40,
        w: 360,
        h: 420,
        z: 9,
        color: 'slate',
        opacity: 1,
        author: 'ai',
        createdAt: 0,
        updatedAt: 0,
      },
    },
    order: ['t1', 'c1', 'f1', 's1', 'conn1', 'w_plot', 'w_tbl', 'w_step', 'd1'],
    pointers: [],
    locks: {},
    lastBatchIds: [],
  };
}

describe('export-board pure utilities', () => {
  it('exports Markdown lecture notes with formulas, widgets, filtered/sorted tables, and active stepper state', () => {
    const state = createSampleBoard();
    const md = exportBoardToMarkdown(state);

    assert.match(md, /^# 导出测试看板 <Alpha & Beta>/);
    assert.match(md, /### 核心推导 & "引号"/);
    assert.match(md, /\$\$\n\\nabla J\(\\theta\)/);
    assert.match(md, /### 01 · 初始化参数/);
    assert.match(md, /### 衰减曲线[\s\S]*振幅=2\.5/);
    // Filter 'l' matches Lite (9) and Flash (18), sorted asc by ms
    assert.match(md, /\| Lite \| 9 \|[\s\S]*\| Flash \| 18 \|/);
    assert.doesNotMatch(md, /\| Pro \| 42 \|/);
    // Stepper active index = 1 -> second step marked **[当前]**
    assert.match(md, /2\. \*\*\[当前\]\*\* `02` \*\*反向传播\*\*/);
    assert.match(md, /## 补充讲义[\s\S]*\*\*Markdown\*\* 讲义内容/);
  });

  it('exports valid XML-escaped SVG including degenerate plot xRange without NaN', async () => {
    const state = createSampleBoard();
    const svg = await exportBoardToSvg(state);

    assert.ok(svg.startsWith('<svg '));
    assert.ok(svg.endsWith('</svg>'));
    assert.doesNotMatch(svg, /\bNaN\b/);
    assert.match(svg, /&lt;Alpha &amp; Beta&gt;/);
    assert.match(svg, /&quot;引号&quot;/);
    assert.match(svg, /衰减曲线/);
    assert.match(svg, /模型对比/);
    assert.match(svg, /梯度下降推演/);
  });

  it('round-trips .syncspace.json project files and rejects malformed payloads', async () => {
    const state = createSampleBoard();
    const history: HistoryCard[] = [
      {
        id: 'h1',
        boardId: state.id,
        kind: 'full_board',
        title: '里程碑 1',
        summary: '包含交互微组件',
        tags: ['widget'],
        author: 'ai',
        createdAt: 1700000002000,
        elementCount: state.order.length,
        elements: state.order.map((id) => state.elements[id]),
      },
    ];

    const project = await exportBoardToProjectJson(state, history);
    const parsed = parseSyncSpaceProjectFile(JSON.stringify(project));
    assert.ok(parsed);
    assert.equal(parsed.format, 'syncspace-board');
    assert.equal(parsed.board.title, state.title);
    assert.deepEqual(parsed.board.order, state.order);
    assert.equal((parsed.board.elements.w_plot as { state: { params?: Record<string, number> } }).state.params?.a, 2.5);
    assert.equal(parsed.history?.length, 1);

    assert.equal(parseSyncSpaceProjectFile('{bad json'), null);
    assert.equal(parseSyncSpaceProjectFile('{"format":"other","schemaVersion":2}'), null);
    assert.equal(parseSyncSpaceProjectFile('{"format":"syncspace-board","schemaVersion":1,"board":{"order":[]}}'), null);
  });
});
