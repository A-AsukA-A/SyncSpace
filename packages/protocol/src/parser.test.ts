import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSyncDSL, StreamingDSLParser } from './parser.js';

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
});
