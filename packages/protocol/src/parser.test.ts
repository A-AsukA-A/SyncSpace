import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMathExpr } from './math-eval.js';
import { parseSyncDSL, StreamingDSLParser } from './parser.js';
import { serializeBoardCompact } from './serializer.js';
import type { BoardState } from './types.js';

describe('SyncDSL Streaming Parser', () => {
  it('parses core vector, text, annotation, raster, and history ops', () => {
    const dsl = `
      // comment ignored
      box b1 "Gateway" @120,180 w=180 h=64 #blue fill=soft
      box b2 "Redis Cache" @right:b1+60 #emerald
      -> b1 b2 "hit 92%" #emerald
      cir b2 #red "热点 Key"
      rlayer r1 @100,140 w=500 h=300 z=below
      brush r1 watercolor #violet w=28 a=0.35 "20,40 120,60 220,55"
      heat r1 "260,150,90,0.9 140,120,60,0.5" a=0.5
      snap "初版缓存架构" "加入 Redis 缓解读压力"
      arch b1,b2 "旧版草图" "已定稿" clear
    `;
    const ops = parseSyncDSL(dsl);
    assert.equal(ops.length, 9);
    assert.equal(ops[0].op, 'box');
    assert.equal(ops[1].op, 'box');
    if (ops[1].op === 'box') {
      assert.equal(ops[1].pos.kind, 'rel');
      assert.equal(ops[1].pos.dir, 'right');
      assert.equal(ops[1].pos.refId, 'b1');
      assert.equal(ops[1].pos.gap, 60);
    }
    assert.equal(ops[2].op, 'connect');
    assert.equal(ops[3].op, 'annotate');
    assert.equal(ops[4].op, 'rlayer');
    assert.equal(ops[5].op, 'raster_op');
    assert.equal(ops[6].op, 'raster_op');
    assert.equal(ops[7].op, 'snap');
    assert.equal(ops[8].op, 'archive');
  });

  it('streams multi-line doc blocks line by line across arbitrary token chunks', () => {
    const parser = new StreamingDSLParser();
    const emitted: ReturnType<StreamingDSLParser['feed']> = [];
    const raw = `frame f1 "深度解释" @720,120 w=460 h=340 kind=doc\ndoc f1 <<<\n## 核心原理\n- 第一点\n- 第二点\n>>>\nptr f1 "看右侧解释区" ttl=3s\n`;

    for (let i = 0; i < raw.length; i += 7) {
      emitted.push(...parser.feed(raw.slice(i, i + 7)));
    }
    emitted.push(...parser.flush());

    assert.equal(emitted[0].op, 'frame');
    const docOps = emitted.filter((o) => o.op === 'doc');
    assert.ok(docOps.length >= 4);
    const fullMarkdown = docOps.map((o) => (o.op === 'doc' ? o.markdown : '')).join('');
    assert.match(fullMarkdown, /## 核心原理/);
    assert.match(fullMarkdown, /- 第二点/);
    assert.equal(emitted[emitted.length - 1].op, 'pointer');
  });

  it('forgives LLM formatting variants like infix arrows, @(x, y), and bullet prefixes', () => {
    const dsl = `
      - box client "前端请求" @ (100, 200) #blue
      - box api "核心网关" @(360, 200) #indigo
      client -> api "HTTPS" #blue
      api <-> client "双向流" style=dash #violet
    `;
    const ops = parseSyncDSL(dsl);
    assert.equal(ops.length, 4);
    assert.equal(ops[0].op, 'box');
    if (ops[0].op === 'box') {
      assert.equal(ops[0].pos.kind, 'abs');
      assert.equal(ops[0].pos.x, 100);
      assert.equal(ops[0].pos.y, 200);
    }
    assert.equal(ops[2].op, 'connect');
    if (ops[2].op === 'connect') {
      assert.equal(ops[2].fromId, 'client');
      assert.equal(ops[2].toId, 'api');
      assert.equal(ops[2].label, 'HTTPS');
      assert.equal(ops[2].bidirectional, false);
    }
    assert.equal(ops[3].op, 'connect');
    if (ops[3].op === 'connect') {
      assert.equal(ops[3].bidirectional, true);
      assert.equal(ops[3].lineStyle, 'dash');
    }
  });

  it('parses teaching primitives (formula, step, margin text, multi-line svg) and streams sub-line doc tokens', () => {
    const parser = new StreamingDSLParser();
    const ops: ReturnType<StreamingDSLParser['feed']> = [];
    const chunks = [
      't m1 "注意步长过大" @64,48 #amber v=margin\n',
      'formula eq1 "\\\\theta_{t+1} = \\\\theta_t - \\\\eta \\\\nabla J" @64,120 #ink "梯度更新"\n',
      'step s1 "01" "山谷直觉" "沿着斜率向下走" @552,144 w=312 #blue\n',
      'svg fig1 "Loss Curve" @64,220 w=460 h=240 #slate <<<\n',
      '<svg viewBox="0 0 460 240">\n',
      '<path d="M 40 40 Q 230 220 420 40" stroke="#1D1D1F" fill="none"/>\n',
      '</svg>\n',
      '>>>\n',
      'doc f_doc <<<\n',
      '### 核心',
      '结论\n',
      '>',
      '>>\n',
    ];

    for (const c of chunks) {
      ops.push(...parser.feed(c));
    }
    ops.push(...parser.flush());

    const marginOp = ops.find((o) => o.op === 'text');
    assert.equal(marginOp?.op, 'text');
    if (marginOp?.op === 'text') assert.equal(marginOp.variant, 'margin');

    const eqOp = ops.find((o) => o.op === 'formula');
    assert.equal(eqOp?.op, 'formula');
    if (eqOp?.op === 'formula') assert.equal(eqOp.caption, '梯度更新');

    const stepOp = ops.find((o) => o.op === 'step');
    assert.equal(stepOp?.op, 'step');
    if (stepOp?.op === 'step') {
      assert.equal(stepOp.indexLabel, '01');
      assert.equal(stepOp.title, '山谷直觉');
    }

    const svgOps = ops.filter((o) => o.op === 'svg');
    assert.equal(svgOps.length, 3);
    assert.equal(svgOps[0].op === 'svg' && svgOps[0].append, false);
    assert.equal(svgOps[1].op === 'svg' && svgOps[1].append, true);

    const docOps = ops.filter((o) => o.op === 'doc');
    // Should emit initial empty doc, mid-line '### 核心', and line completion '结论\n' without leaking '>>>'
    assert.ok(docOps.length >= 3);
    const joined = docOps.map((d) => (d.op === 'doc' ? d.markdown : '')).join('');
    assert.equal(joined, '### 核心结论\n');
  });

  it('preserves single- and double-escaped LaTeX commands while still interpreting \\n card newlines', () => {
    const dsl = [
      String.raw`formula eq1 "\theta_{t+1} = \theta_t - \eta \nabla J(\theta_t)" @64,120 #ink`,
      String.raw`formula eq2 "\\frac{QK^T}{\\sqrt{d_k}}" @64,220 #ink`,
      String.raw`card c1 "标题" "第一行\n第二行" @64,320`,
      String.raw`step s1 "01" "梯度" "计算 $\nabla J(\theta) \times \tau$" @64,460 #blue`,
    ].join('\n');

    const ops = parseSyncDSL(dsl);
    assert.equal(ops.length, 4);

    assert.equal(ops[0].op, 'formula');
    if (ops[0].op === 'formula') {
      assert.equal(ops[0].tex, String.raw`\theta_{t+1} = \theta_t - \eta \nabla J(\theta_t)`);
    }

    assert.equal(ops[1].op, 'formula');
    if (ops[1].op === 'formula') {
      assert.equal(ops[1].tex, String.raw`\frac{QK^T}{\sqrt{d_k}}`);
    }

    assert.equal(ops[2].op, 'card');
    if (ops[2].op === 'card') {
      assert.equal(ops[2].body, '第一行\n第二行');
    }

    assert.equal(ops[3].op, 'step');
    if (ops[3].op === 'step') {
      assert.equal(ops[3].body, String.raw`计算 $\nabla J(\theta) \times \tau$`);
    }
  });

  it('parses online image primitives with wiki queries and direct https URLs', () => {
    const dsl = [
      'img p1 "wiki:Elon Musk" @64,136 w=160 h=180 "1. Elon Musk"',
      'img p2 "https://example.com/a.jpg" @right:p1+16',
    ].join('\n');

    const ops = parseSyncDSL(dsl);
    assert.equal(ops.length, 2);
    assert.equal(ops[0].op, 'image');
    if (ops[0].op === 'image') {
      assert.equal(ops[0].id, 'p1');
      assert.equal(ops[0].src, 'wiki:Elon Musk');
      assert.equal(ops[0].w, 160);
      assert.equal(ops[0].h, 180);
      assert.equal(ops[0].caption, '1. Elon Musk');
      assert.equal(ops[0].pos.kind, 'abs');
      assert.equal(ops[0].pos.x, 64);
      assert.equal(ops[0].pos.y, 136);
    }

    assert.equal(ops[1].op, 'image');
    if (ops[1].op === 'image') {
      assert.equal(ops[1].id, 'p2');
      assert.equal(ops[1].src, 'https://example.com/a.jpg');
      assert.equal(ops[1].pos.kind, 'rel');
      assert.equal(ops[1].pos.dir, 'right');
      assert.equal(ops[1].pos.refId, 'p1');
      assert.equal(ops[1].pos.gap, 16);
    }
  });

  it('parses streaming, omitted-id, titled, append, and inline reply blocks', () => {
    const parser = new StreamingDSLParser();
    const streamed: ReturnType<StreamingDSLParser['feed']> = [];
    const raw = [
      'reply r1 <<<',
      '普通文字直接回复，',
      '不需要强行画图。',
      '>>>',
      'reply <<<',
      '自动生成 ID 的第二条回复。',
      '>>>',
      'reply r2 "摘要" @100,80 w=680 <<<',
      '带标题的回复。',
      '>>>',
      'reply r1 +<<<',
      '追加内容。',
      '>>>',
      'reply r3 "直接回复"',
      '',
    ].join('\n');

    for (let i = 0; i < raw.length; i += 5) {
      streamed.push(...parser.feed(raw.slice(i, i + 5)));
    }
    streamed.push(...parser.flush());

    const frames = streamed.filter((o): o is Extract<typeof o, { op: 'frame' }> => o.op === 'frame');
    assert.equal(frames.length, 4);
    assert.equal(frames[0].id, 'r1');
    assert.equal(frames[0].kind, 'reply');
    assert.equal(frames[0].title, '');

    assert.equal(frames[1].id, 'reply_1');
    assert.equal(frames[1].kind, 'reply');

    assert.equal(frames[2].id, 'r2');
    assert.equal(frames[2].kind, 'reply');
    assert.equal(frames[2].title, '摘要');
    assert.equal(frames[2].w, 680);
    assert.deepEqual(frames[2].pos, { kind: 'abs', x: 100, y: 80 });

    assert.equal(frames[3].id, 'r3');
    assert.equal(frames[3].kind, 'reply');

    const r1Docs = streamed
      .filter((o): o is Extract<typeof o, { op: 'doc' }> => o.op === 'doc' && o.frameId === 'r1')
      .map((d) => d.markdown)
      .join('');
    assert.match(r1Docs, /普通文字直接回复，/);
    assert.match(r1Docs, /追加内容。/);

    const r3Doc = streamed.find(
      (o): o is Extract<typeof o, { op: 'doc' }> => o.op === 'doc' && o.frameId === 'r3'
    );
    assert.equal(r3Doc?.markdown, '直接回复');
  });

  it('evaluates safe math expressions without eval and rejects invalid syntax cleanly', () => {
    assert.equal(evaluateMathExpr('2 + 3 * 4 ^ 2', {}), 50);
    assert.equal(evaluateMathExpr('2^3^2', {}), 512);
    assert.ok(Math.abs(evaluateMathExpr('a * sin(pi / 2) + b', { a: 2.5, b: 1 }) - 3.5) < 1e-9);
    assert.ok(Math.abs(evaluateMathExpr('sigmoid(0)', {}) - 0.5) < 1e-9);
    assert.equal(evaluateMathExpr('relu(-3) + clamp(15, 0, 10)', {}), 10);
    assert.ok(Number.isNaN(evaluateMathExpr('process.exit(1)', {})));
    assert.ok(Number.isNaN(evaluateMathExpr('unknownVar + 1', { x: 2 })));
    assert.ok(Number.isNaN(evaluateMathExpr('1 / 0', {})));
    assert.ok(Number.isNaN(evaluateMathExpr('(1 + 2', {})));
    assert.ok(Number.isNaN(evaluateMathExpr('constructor(1)', {})));
    assert.ok(Number.isNaN(evaluateMathExpr('toString(1)', {})));
  });

  it('parses streaming widget blocks (plot, table, stepper), ignores malformed JSON, and serializes interactive state', () => {
    const parser = new StreamingDSLParser();
    const raw = [
      'widget w_plot plot "正弦调参" @64,120 w=520 h=384 #blue <<<',
      '{"kind":"plot","xRange":[-6.28,6.28],"params":[{"name":"a","label":"振幅","min":0.5,"max":3,"defaultValue":1.5}],"curves":[{"label":"y","expr":"a*sin(x)"}]}',
      '>>>',
      'widget w_tbl table "引擎对比" @620,120 <<<',
      '{"kind":"table","columns":[{"key":"name","label":"引擎"},{"key":"ms","label":"延迟","numeric":true}],"rows":[{"name":"A","ms":12},{"name":"B","ms":8}],"defaultSortKey":"ms"}',
      '>>>',
      'widget w_step stepper "梯度下降" @64,540 <<<',
      '{"kind":"stepper","steps":[{"label":"01","title":"求导","body":"计算梯度","formula":"g = 2x","highlights":[{"key":"x","value":"3"}]}]}',
      '>>>',
      'widget w_bad plot "坏JSON" <<<',
      '{not valid json',
      '>>>',
      '',
    ].join('\n');

    const ops: ReturnType<StreamingDSLParser['feed']> = [];
    for (let i = 0; i < raw.length; i += 11) {
      ops.push(...parser.feed(raw.slice(i, i + 11)));
    }
    ops.push(...parser.flush());

    assert.equal(ops.length, 3);
    assert.equal(ops[0].op, 'widget');
    if (ops[0].op === 'widget') {
      assert.equal(ops[0].widgetKind, 'plot');
      assert.equal(ops[0].title, '正弦调参');
      assert.equal(ops[0].spec.kind, 'plot');
    }
    assert.equal(ops[1].op, 'widget');
    if (ops[1].op === 'widget') {
      assert.equal(ops[1].widgetKind, 'table');
      assert.equal(ops[1].spec.kind, 'table');
    }
    assert.equal(ops[2].op, 'widget');
    if (ops[2].op === 'widget') {
      assert.equal(ops[2].widgetKind, 'stepper');
      assert.equal(ops[2].spec.kind, 'stepper');
    }

    if (ops[0].op === 'widget') {
      const state: BoardState = {
        id: 'b1',
        title: 'Test',
        version: 1,
        createdAt: 0,
        updatedAt: 0,
        stageRect: { x: 0, y: 0, w: 1440, h: 900 },
        elements: {
          w_plot: {
            id: 'w_plot',
            type: 'widget',
            title: '正弦调参',
            widgetKind: 'plot',
            spec: ops[0].spec,
            state: { params: { a: 2.2 } },
            x: 64,
            y: 120,
            w: 520,
            h: 384,
            z: 13,
            color: 'blue',
            opacity: 1,
            author: 'ai',
            createdAt: 0,
            updatedAt: 0,
          },
        },
        order: ['w_plot'],
        pointers: [],
        locks: {},
        lastBatchIds: [],
      };
      const compact = serializeBoardCompact(state);
      assert.match(compact, /widget w_plot plot "正弦调参".*params=\{a=2\.2\}/);
    }
  });
});
