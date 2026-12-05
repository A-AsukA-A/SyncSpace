import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseSyncDSL, StreamingDSLParser } from '@syncspace/protocol';
import { BoardEngine } from './board-engine.js';
import { analyzeFreehandStroke } from './perception.js';
import { BoardStore } from './storage.js';

describe('BoardEngine core semantics', () => {
  it('enforces human-first soft lock and supports batch undo + semantic history archive', () => {
    const engine = new BoardEngine();
    const initOps = parseSyncDSL(`
      box b1 "输入层" @120,180 w=160 h=64 #blue
      box b2 "推理内核" @right:b1+60 #indigo
      -> b1 b2 "增量事件"
    `);
    engine.applyOps(initOps, 'ai', 'batch_1');
    assert.equal(Object.keys(engine.state.elements).length, 3);
    assert.ok(engine.state.elements.b2.x > engine.state.elements.b1.x + 150);

    // Human locks b2 while editing -> AI cannot overwrite b2
    engine.lock(['b2'], 'human');
    const blockedRes = engine.applyOps(
      parseSyncDSL(`txt b2 "AI 试图强改"\nt n1 "安全追加" @below:b2 #emerald`),
      'ai',
      'batch_2'
    );
    assert.deepEqual(blockedRes.skippedLockedIds, ['b2']);
    assert.equal(engine.state.elements.b2.type === 'box' && engine.state.elements.b2.label, '推理内核');
    assert.ok(engine.state.elements.n1);

    // Undo AI batch_2 reverts n1 cleanly
    assert.equal(engine.undoLastAiBatch(), true);
    assert.equal(engine.state.elements.n1, undefined);

    // Unlock and let AI archive b1,b2 with clear
    engine.unlock(['b2']);
    const archRes = engine.applyOps(
      parseSyncDSL(`arch b1,b2 "初版数据流" "已定稿，腾出主舞台" clear`),
      'ai',
      'batch_3'
    );
    assert.equal(archRes.historyAdded.length, 1);
    assert.equal(engine.history.length, 1);
    assert.equal(engine.state.order.length, 0);

    // Pull snippet back onto board!
    const pulled = engine.pullHistorySnippet(archRes.historyAdded[0].id, 40, 40);
    assert.equal(pulled.length, 3);
    assert.equal(engine.state.order.length, 3);
  });

  it('maps user freehand circle stroke to enclosed element IDs locally without vision tokens', () => {
    const engine = new BoardEngine();
    engine.applyOps(parseSyncDSL(`box b1 "数据库" @200,200 w=160 h=64 #blue`), 'ai', 'b0');
    const circlePts = [
      { x: 0, y: 40 },
      { x: 40, y: 0 },
      { x: 140, y: 0 },
      { x: 200, y: 40 },
      { x: 180, y: 100 },
      { x: 80, y: 110 },
      { x: 10, y: 80 },
      { x: 4, y: 44 },
    ];
    const event = analyzeFreehandStroke(circlePts, 180, 180, engine.state, 'stroke_1');
    assert.equal(event.kind, 'circle');
    assert.deepEqual(event.targetIds, ['b1']);
    assert.equal(event.needsVisionRoi, false);
  });

  it('prevents AI spatial overlap with 20px breathing margin and shifts doc frames to open right gutter', () => {
    const engine = new BoardEngine();
    engine.applyOps(
      parseSyncDSL(`
        box a1 "Gateway" @120,160 w=180 h=56 #ink
        box a2 "Auth" @120,160 w=180 h=56 #blue
        box wide "Wide Stage Node" @700,160 w=260 h=56 #slate
        frame f_doc "Notes" @896,56 w=480 h=680 kind=doc #slate
      `),
      'ai',
      'b1'
    );

    const a1 = engine.state.elements.a1;
    const a2 = engine.state.elements.a2;
    const wide = engine.state.elements.wide;
    const doc = engine.state.elements.f_doc;

    // a2 should separate from a1 with at least 20px margin
    const sepX = Math.max(a2.x - (a1.x + a1.w), a1.x - (a2.x + a2.w));
    const sepY = Math.max(a2.y - (a1.y + a1.h), a1.y - (a2.y + a2.h));
    assert.ok(Math.max(sepX, sepY) >= 20, `expected >= 20px separation, got (${sepX}, ${sepY})`);

    // doc frame should shift right of `wide` with >= 24px gutter so there is zero overlap
    assert.ok(doc.x >= wide.x + wide.w + 24, `expected doc.x (${doc.x}) >= ${wide.x + wide.w + 24}`);
  });

  it('lays out tree hierarchy symmetrically and aligns 4 cards into a 2x2 grid', () => {
    const engine = new BoardEngine();
    engine.applyOps(
      parseSyncDSL(`
        box root "Root" @400,80 w=160 h=56 #blue
        box c1 "Child A" @100,100 w=152 h=56 #ink
        box c2 "Child B" @100,100 w=152 h=56 #ink
        -> root c1
        -> root c2
        layout root,c1,c2 tree gap=40
      `),
      'ai',
      'b_tree'
    );

    const root = engine.state.elements.root;
    const c1 = engine.state.elements.c1;
    const c2 = engine.state.elements.c2;
    assert.ok(c1.y > root.y + root.h, 'children must sit below root');
    assert.equal(c1.y, c2.y, 'siblings must share y');
    assert.ok(c2.x >= c1.x + c1.w + 40, 'siblings must respect gap');
    const childrenMid = (c1.x + c2.x + c2.w) / 2;
    const rootMid = root.x + root.w / 2;
    assert.ok(Math.abs(childrenMid - rootMid) <= 8, 'children should center under root');

    engine.applyOps(
      parseSyncDSL(`
        card k1 "Card 1" "Body 1" @80,400 w=240 #slate
        card k2 "Card 2" "Body 2" @80,400 w=240 #slate
        card k3 "Card 3" "Body 3" @80,400 w=240 #slate
        card k4 "Card 4" "Body 4" @80,400 w=240 #slate
        layout k1,k2,k3,k4 grid gap=24
      `),
      'ai',
      'b_grid'
    );

    const k1 = engine.state.elements.k1;
    const k2 = engine.state.elements.k2;
    const k3 = engine.state.elements.k3;
    const k4 = engine.state.elements.k4;
    assert.equal(k1.y, k2.y);
    assert.equal(k3.y, k4.y);
    assert.equal(k1.x, k3.x);
    assert.equal(k2.x, k4.x);
    assert.ok(k2.x >= k1.x + k1.w + 24);
    assert.ok(k3.y >= k1.y + k1.h + 24);
  });

  it('applies formula, incrementally streamed svg, and step teaching elements without overlap', () => {
    const engine = new BoardEngine();
    engine.applyOps(
      parseSyncDSL(`
        svg fig1 "Loss Curve" @64,144 w=460 h=264 #slate <<<
        <svg viewBox="0 0 460 264">
        <path d="M 40 40 Q 230 220 420 40" stroke="#1D1D1F" fill="none"/>
        </svg>
        >>>
        formula eq1 "\\\\theta_{t+1} = \\\\theta_t - \\\\eta \\\\nabla J(\\\\theta_t)" @64,440 #ink "梯度更新律"
        step s1 "01" "山谷直觉" "沿最陡峭的下坡方向前进" @560,144 w=312 #blue
      `),
      'ai',
      'b_teach'
    );

    const fig = engine.state.elements.fig1;
    const eq = engine.state.elements.eq1;
    const st = engine.state.elements.s1;
    assert.equal(fig?.type, 'svg');
    assert.equal(eq?.type, 'formula');
    assert.equal(st?.type, 'step');
    if (fig?.type === 'svg') {
      assert.match(fig.markup, /<path d="M 40 40/);
      assert.match(fig.markup, /<\/svg>/);
    }
    assert.ok(eq.y >= fig.y + fig.h + 20, 'formula sits cleanly below svg');
    assert.ok(st.x >= fig.x + fig.w + 20, 'step sits cleanly right of svg');
  });

  it('preserves row alignment on collision, centers trees symmetrically, sizes tall formulas, and protects doc gutter on layout', () => {
    const engine = new BoardEngine();

    // 1. Two boxes placed in a row where box 1 auto-expands should slide box 2 right on the SAME y
    engine.applyOps(
      parseSyncDSL(`
        box r1 "非常长的网关路由器名称" @100,200 w=140 h=56 #ink
        box r2 "下游服务" @256,200 w=140 h=56 #blue
      `),
      'ai',
      'b_row_slide'
    );
    const r1 = engine.state.elements.r1;
    const r2 = engine.state.elements.r2;
    assert.equal(r2.y, r1.y, 'horizontal neighbor should slide right on same row');
    assert.ok(r2.x >= r1.x + r1.w + 20, 'horizontal slide preserves 20px margin');

    // 2. Tree layout centers root symmetrically over wider 3-child row
    const treeEngine = new BoardEngine();
    treeEngine.applyOps(
      parseSyncDSL(`
        box root "Root" @64,80 w=152 h=56 #blue
        box n1 "Child 1" @64,200 w=160 h=56 #ink
        box n2 "Child 2" @260,200 w=160 h=56 #ink
        box n3 "Child 3" @460,200 w=160 h=56 #ink
        -> root n1
        -> root n2
        -> root n3
        layout root,n1,n2,n3 tree gap=40
      `),
      'ai',
      'b_sym_tree'
    );
    const tRoot = treeEngine.state.elements.root;
    const t1 = treeEngine.state.elements.n1;
    const t3 = treeEngine.state.elements.n3;
    const childSpanMid = (t1.x + t3.x + t3.w) / 2;
    const rootMid = tRoot.x + tRoot.w / 2;
    assert.ok(Math.abs(childSpanMid - rootMid) <= 8, `root (${rootMid}) should center over children (${childSpanMid})`);

    // 3. Layout row pushing nodes rightward automatically shifts right-gutter doc frame
    const gutterEngine = new BoardEngine();
    gutterEngine.applyOps(
      parseSyncDSL(`
        frame f_doc "课堂讲义" @640,56 w=464 h=680 kind=doc #slate
        box b1 "Step 1" @64,160 w=200 h=56 #ink
        box b2 "Step 2" @64,160 w=200 h=56 #ink
        box b3 "Step 3" @64,160 w=200 h=56 #blue
        layout b1,b2,b3 row gap=48
      `),
      'ai',
      'b_doc_gutter'
    );
    const b3 = gutterEngine.state.elements.b3;
    const fDoc = gutterEngine.state.elements.f_doc;
    assert.ok(fDoc.x >= b3.x + b3.w + 24, `doc frame (${fDoc.x}) must clear wide row (${b3.x + b3.w})`);

    // 4. Tall \frac formula sizes taller and @below stacks cleanly underneath
    const eqEngine = new BoardEngine();
    eqEngine.applyOps(
      parseSyncDSL(`
        formula eq1 "\\frac{QK^T}{\\sqrt{d_k}}" @80,120 #ink "Scaled Dot-Product"
        t note1 "归一化" @below:eq1+20 #slate v=margin
      `),
      'ai',
      'b_tall_eq'
    );
    const tallEq = eqEngine.state.elements.eq1;
    const belowNote = eqEngine.state.elements.note1;
    assert.ok(tallEq.h >= 96, `expected tall formula h >= 96, got ${tallEq.h}`);
    assert.ok(belowNote.y >= tallEq.y + tallEq.h + 20);
  });

  it('keeps unified-header 2-column + bottom strip editorial layout aligned within 1160px', () => {
    const engine = new BoardEngine();
    engine.applyOps(
      parseSyncDSL(`
        t title "梯度下降与学习率：下山找谷底的艺术" @64,40 #ink sz=l v=plain
        t sub "核心问题：模型如何一步步调整参数，让损失函数降到最低？" @64,90 #slate sz=s v=plain
        svg gd_plot "损失函数 J(θ) 沿负梯度方向迭代收敛示意图" @64,136 w=520 h=300 #slate <<<
        <svg viewBox="0 0 520 300">
        <path d="M 40 40 Q 260 240 480 40" stroke="#121317" fill="none"/>
        </svg>
        >>>
        formula eq_gd "\\\\theta_{t+1} = \\\\theta_t - \\\\eta \\\\nabla J(\\\\theta_t)" @below:gd_plot+20 w=520 #ink "每一步沿负梯度方向，按步长 η 更新参数"
        t m1 "直觉口诀：蒙眼下山，脚下哪边最陡就往哪边迈一步" @below:eq_gd+16 #amber v=margin
        frame f_doc "课堂讲义" @616,136 w=520 h=540 kind=doc #slate
        step s1 "01" "梯度（往哪走）" "梯度 $\\\\nabla J(\\\\theta)$ 指向函数上升最快的方向；加上负号 $-\\\\nabla J(\\\\theta)$ 就是下山最陡的方向。" @64,704 w=340 #blue
        step s2 "02" "学习率 $\\\\eta$（迈多大步）" "$\\\\eta$ 太小像碎步挪动，收敛极慢；$\\\\eta$ 太大则会一步跨过谷底。" @432,704 w=340 #slate
        step s3 "03" "迭代收敛（何时停）" "越靠近谷底，坡度越平缓，脚步自动变小，最终稳稳停在最小值 $\\\\theta^*$ 附近。" @800,704 w=340 #emerald
      `),
      'ai',
      'b_teacher'
    );

    const title = engine.state.elements.title;
    const sub = engine.state.elements.sub;
    const plot = engine.state.elements.gd_plot;
    const eq = engine.state.elements.eq_gd;
    const m1 = engine.state.elements.m1;
    const doc = engine.state.elements.f_doc;
    const s1 = engine.state.elements.s1;
    const s2 = engine.state.elements.s2;
    const s3 = engine.state.elements.s3;

    assert.ok(title.h <= 56, `expected single-line title h <= 56, got ${title.h}`);
    assert.ok(sub.h <= 32, `expected single-line sub h <= 32, got ${sub.h}`);
    assert.equal(plot.x, 64);
    assert.ok(plot.y >= 136 && plot.y <= 152, `expected plot near y=136..152, got ${plot.y}`);
    assert.equal(eq.x, 64, 'left-aligned @below keeps formula aligned at x=64');
    assert.ok(eq.y >= plot.y + plot.h + 20, `eq (${eq.y}) must sit below plot (${plot.y + plot.h})`);
    assert.equal(m1.x, 64, 'left-aligned @below keeps margin note aligned at x=64');
    assert.ok(m1.y >= eq.y + eq.h + 16, 'margin note sits cleanly under formula');
    assert.equal(doc.x, 616);
    assert.equal(doc.y, 136);
    assert.equal(s1.y, s2.y);
    assert.equal(s2.y, s3.y);
    assert.ok(s3.x + s3.w <= 1160, `bottom row (${s3.x + s3.w}) stays compact within 1160px`);

    // Assert zero pairwise overlap across all spatial elements
    const spatial = [title, sub, plot, eq, m1, doc, s1, s2, s3];
    for (let i = 0; i < spatial.length; i++) {
      for (let j = i + 1; j < spatial.length; j++) {
        const a = spatial[i];
        const b = spatial[j];
        const overlaps =
          a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        assert.equal(overlaps, false, `${a.id} overlaps ${b.id}`);
      }
    }
  });

  it('places online img elements cleanly without overlapping neighbors', () => {
    const engine = new BoardEngine();
    engine.applyOps(
      parseSyncDSL(`
        img p1 "wiki:Elon Musk" @64,136 w=160 h=180 "1. Elon Musk"
        img p2 "https://example.com/bezos.jpg" @64,136 w=160 h=180 "2. Jeff Bezos"
      `),
      'ai',
      'b_img'
    );

    const p1 = engine.state.elements.p1;
    const p2 = engine.state.elements.p2;
    assert.equal(p1?.type, 'image');
    assert.equal(p2?.type, 'image');
    if (p1?.type === 'image' && p2?.type === 'image') {
      assert.equal(p1.query, 'wiki:Elon Musk');
      assert.equal(p1.caption, '1. Elon Musk');
      assert.equal(p2.sourceUrl, 'https://example.com/bezos.jpg');
      const overlaps =
        p1.x < p2.x + p2.w && p1.x + p1.w > p2.x && p1.y < p2.y + p2.h && p1.y + p1.h > p2.y;
      assert.equal(overlaps, false, 'p2 should avoid colliding with p1');
    }
  });

  it('initializes image loadStatus cleanly and preserves ready state for unchanged source', () => {
    const engine = new BoardEngine();
    engine.applyOps(
      parseSyncDSL(`img p1 "wiki:Alan Turing" @64,136 w=180 h=200 "Alan Turing"`),
      'ai',
      'b_img_status_1'
    );
    const initial = engine.state.elements.p1;
    assert.equal(initial?.type, 'image');
    if (initial?.type === 'image') {
      assert.equal(initial.loadStatus, 'loading');
      assert.equal(initial.loadError, undefined);
      initial.loadStatus = 'ready';
      initial.blobHash = 'turing.jpg';
    }

    // Re-applying same source preserves ready status & blobHash
    engine.applyOps(
      parseSyncDSL(`img p1 "wiki:Alan Turing" @64,136 w=180 h=200 "Alan Turing"`),
      'ai',
      'b_img_status_2'
    );
    const sameSrc = engine.state.elements.p1;
    if (sameSrc?.type === 'image') {
      assert.equal(sameSrc.loadStatus, 'ready');
      assert.equal(sameSrc.blobHash, 'turing.jpg');
      assert.equal(sameSrc.loadError, undefined);
    }

    // Re-applying with new source resets loadStatus back to loading
    engine.applyOps(
      parseSyncDSL(`img p1 "wiki:Ada Lovelace" @64,136 w=180 h=200 "Ada Lovelace"`),
      'ai',
      'b_img_status_3'
    );
    const changedSrc = engine.state.elements.p1;
    if (changedSrc?.type === 'image') {
      assert.equal(changedSrc.loadStatus, 'loading');
      assert.equal(changedSrc.blobHash, undefined);
      assert.equal(changedSrc.loadError, undefined);
    }
  });

  it('tidyLayout snaps to 8px grid, separates overlapping cards/steps tightly, and clears doc gutter', () => {
    const engine = new BoardEngine();
    assert.equal(engine.tidyLayout(), false);

    // Human-placed elements bypass AI collision avoidance, creating intentional overlaps & off-grid coords
    engine.applyOps(
      parseSyncDSL(`
        t hdr "课程概览" @67,41 #ink sz=l v=plain
        card k1 "概念 A" "第一张卡片内容" @67,139 w=280 #blue
        card k2 "概念 B" "与 k1 重叠的第二张卡片" @71,163 w=280 #slate
        step s1 "01" "步骤一" "右侧列第一个步骤" @403,142 w=300 #emerald
        step s2 "02" "步骤二" "与 s1 重叠的步骤" @403,170 w=300 #indigo
        frame f_doc "课堂笔记" @650,140 w=360 h=480 kind=doc #slate
      `),
      'human'
    );

    const k1BeforeX = engine.state.elements.k1.x;
    assert.equal(engine.tidyLayout(), true);

    const hdr = engine.state.elements.hdr;
    const k1 = engine.state.elements.k1;
    const k2 = engine.state.elements.k2;
    const s1 = engine.state.elements.s1;
    const s2 = engine.state.elements.s2;
    const doc = engine.state.elements.f_doc;

    for (const el of [hdr, k1, k2, s1, s2, doc]) {
      assert.equal(el.x % 8, 0, `${el.id}.x (${el.x}) must align to 8px grid`);
      assert.equal(el.y % 8, 0, `${el.id}.y (${el.y}) must align to 8px grid`);
    }

    assert.ok(hdr.y < 120, 'header plain text stays in top header band');
    assert.ok(k1.y >= 120 && k1.y >= hdr.y + hdr.h + 20, 'body elements stay clear of top header band');
    assert.ok(k2.y >= k1.y + k1.h + 20, `k2 (${k2.y}) must sit >= 20px below k1 (${k1.y + k1.h})`);
    assert.ok(s2.y >= s1.y + s1.h + 20, `s2 (${s2.y}) must sit >= 20px below s1 (${s1.y + s1.h})`);
    assert.ok(doc.x >= s1.x + s1.w + 24, `doc (${doc.x}) must clear right column (${s1.x + s1.w})`);

    // Already tidy -> returns false
    assert.equal(engine.tidyLayout(), false);

    // Undo restores pre-tidy coordinates
    assert.equal(engine.undo(), true);
    assert.equal(engine.state.elements.k1.x, k1BeforeX);
  });

  it('keeps 3-column grid below header subtitle aligned without horizontal teleportation or wide-obstacle blowout', () => {
    const engine = new BoardEngine();
    engine.applyOps(
      parseSyncDSL(`
        t title "2026 全球市值前十企业" @64,40 #ink sz=l v=plain
        t sub "实时市值排名与核心企业 Logo 一览（数据截至 2026 年）" @64,90 #slate sz=s v=plain
        img logo1 "wiki:Apple Inc." @64,136 w=160 h=120 "#1 Apple · $5.04T"
        img logo2 "wiki:Nvidia" @244,136 w=160 h=120 "#2 NVIDIA · $4.43T"
        img logo3 "wiki:Alphabet Inc." @424,136 w=160 h=120 "#3 Alphabet · $3.55T"
        img logo4 "wiki:Microsoft" @64,280 w=160 h=120 "#4 Microsoft · $3.51T"
        img logo5 "wiki:Amazon (company)" @244,280 w=160 h=120 "#5 Amazon · $2.84T"
        img logo6 "wiki:TSMC" @424,280 w=160 h=120 "#6 TSMC · $1.92T"
        svg fig_cap "Top 10 市值梯队对比" @64,428 w=520 h=248 #slate <<<
        <svg viewBox="0 0 520 248"><rect x="0" y="0" width="520" height="248"/></svg>
        >>>
        frame f_top10 "全球市值 Top 10 完整榜单" @616,136 w=520 h=540 kind=doc #slate
      `),
      'ai',
      'b_grid_sub'
    );

    const { logo1, logo2, logo3, logo4, logo5, logo6, f_top10 } = engine.state.elements;
    assert.deepEqual([logo1.x, logo1.y], [64, 136]);
    assert.deepEqual([logo2.x, logo2.y], [244, 136]);
    assert.deepEqual([logo3.x, logo3.y], [424, 136]);
    assert.deepEqual([logo4.x, logo4.y], [64, 280]);
    assert.deepEqual([logo5.x, logo5.y], [244, 280]);
    assert.deepEqual([logo6.x, logo6.y], [424, 280]);
    assert.deepEqual([f_top10.x, f_top10.y], [616, 136]);

    // When a 3-column row DOES collide vertically with a wide element above it, all 3 slide DOWN at original x
    const slideEngine = new BoardEngine();
    slideEngine.applyOps(
      parseSyncDSL(`
        svg hero "Wide Chart" @64,136 w=520 h=264 #slate <<<
        <svg viewBox="0 0 520 264"><rect x="0" y="0" width="520" height="264"/></svg>
        >>>
        card c1 "Card 1" "Body 1" @64,448 w=160 #slate
        card c2 "Card 2" "Body 2" @244,448 w=160 #slate
        card c3 "Card 3" "Body 3" @424,448 w=160 #slate
      `),
      'ai',
      'b_wide_slide_down'
    );

    const { hero, c1, c2, c3 } = slideEngine.state.elements;
    const expectedY = Math.ceil((hero.y + hero.h + 20) / 8) * 8;
    assert.equal(c1.x, 64);
    assert.equal(c2.x, 244);
    assert.equal(c3.x, 424);
    assert.equal(c1.y, expectedY);
    assert.equal(c2.y, expectedY);
    assert.equal(c3.y, expectedY);
  });

  it('centers reply frames, preserves kind=reply across streamed doc ops, shrinks/grows height dynamically, and keeps reply out of right gutter', () => {
    const engine = new BoardEngine();
    const parser = new StreamingDSLParser();

    const chunk1 = `reply r1 <<<\n第一行简短回复。\n第二行补充。\n>>>\n`;
    engine.applyOps(parser.feed(chunk1), 'ai', 'b_reply_1');

    const r1 = engine.state.elements.r1;
    assert.equal(r1.type, 'frame');
    if (r1.type === 'frame') {
      assert.equal(r1.kind, 'reply');
      assert.equal(r1.w, 720);
      assert.equal(r1.x, 360);
      assert.equal(r1.y, 56);
      assert.ok(r1.h >= 96 && r1.h <= 200, `Expected compact reply height, got ${r1.h}`);
    }

    const chunk2 = `reply r2 <<<\n第二轮追问的直接回答。\n>>>\n`;
    engine.applyOps(parser.feed(chunk2).concat(parser.flush()), 'ai', 'b_reply_2');

    const r2 = engine.state.elements.r2;
    assert.equal(r2.type, 'frame');
    if (r1.type === 'frame' && r2.type === 'frame') {
      assert.equal(r2.kind, 'reply');
      assert.equal(r2.x, 360);
      assert.ok(r2.y >= r1.y + r1.h + 24 && r2.y < r1.y + r1.h + 64, `Expected tight stacking without 500px gap, got r1=${r1.y}+${r1.h}, r2=${r2.y}`);
      assert.equal(r1.x, 360, 'ensureDocGutterClear must not push reply frames to the right gutter');
    }
  });
});

describe('BoardStore multi-board lifecycle', () => {
  it('supports creating, listing, renaming, deleting boards, and cancelling pending persist', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'syncspace-boards-'));
    try {
      const store = new BoardStore(tmpDir);
      const b1 = await BoardEngine.loadOrCreate(store, 'board_a', '看板 A');
      const b2 = await BoardEngine.loadOrCreate(store, 'board_b', '看板 B');

      let boards = await store.listBoards();
      assert.equal(boards.length, 2);
      assert.ok(boards.some((b) => b.id === 'board_a' && b.title === '看板 A'));
      assert.ok(boards.some((b) => b.id === 'board_b' && b.title === '看板 B'));

      // Rename updates both manifest.json (listBoards) and state.json (loadBoardState)
      assert.equal(await store.renameBoard('board_b', '   '), false);
      assert.equal(await store.renameBoard('missing_board', '新名称'), false);
      assert.equal(await store.renameBoard('board_b', '  看板 B 重命名  '), true);

      boards = await store.listBoards();
      assert.equal(boards.find((b) => b.id === 'board_b')?.title, '看板 B 重命名');
      const loadedB = await store.loadBoardState('board_b');
      assert.equal(loadedB?.title, '看板 B 重命名');

      // Engine setTitle increments version and persists via flushPersist
      const prevVersion = b1.state.version;
      assert.equal(b1.setTitle('   '), false);
      assert.equal(b1.setTitle('看板 A'), false);
      assert.equal(b1.setTitle('看板 A 更新'), true);
      assert.equal(b1.state.version, prevVersion + 1);
      await b1.flushPersist();

      const loadedA = await store.loadBoardState('board_a');
      assert.equal(loadedA?.title, '看板 A 更新');

      // Cancelling pending persist prevents recreating a deleted board
      b2.setTitle('待取消保存');
      b2.cancelPendingPersist();
      assert.equal(await store.deleteBoard('board_b'), true);
      assert.equal(await store.deleteBoard('board_b'), false);

      await new Promise((resolve) => setTimeout(resolve, 320));
      boards = await store.listBoards();
      assert.equal(boards.length, 1);
      assert.equal(boards[0].id, 'board_a');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('imports .syncspace.json project files, hydrates image dataUrl into blobs, and preserves history order', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'syncspace-import-'));
    try {
      const store = new BoardStore(tmpDir);
      const tinyPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const now = Date.now();
      const imported = await BoardEngine.importFromProject(store, {
        format: 'syncspace-board',
        schemaVersion: 1,
        exportedAt: now,
        board: {
          title: '导入测试看板',
          stageRect: { x: 0, y: 0, w: 1440, h: 900 },
          elements: {
            n1: {
              id: 'n1',
              type: 'box',
              x: 80,
              y: 80,
              w: 160,
              h: 56,
              z: 1,
              author: 'ai',
              updatedAt: now,
              label: '节点一',
              color: 'blue',
            },
            img1: {
              id: 'img1',
              type: 'image',
              x: 280,
              y: 80,
              w: 200,
              h: 160,
              z: 2,
              author: 'human',
              updatedAt: now,
              dataUrl: tinyPng,
              naturalW: 1,
              naturalH: 1,
              caption: '内联图片',
            },
          },
          order: ['n1', 'img1'],
        },
        history: [
          {
            id: 'h_new',
            boardId: 'old_board',
            kind: 'full_board',
            title: '最新快照',
            summary: 'newest',
            tags: ['tag'],
            author: 'human',
            createdAt: now,
            elementCount: 1,
            elements: [],
          },
          {
            id: 'h_old',
            boardId: 'old_board',
            kind: 'full_board',
            title: '较早快照',
            summary: 'oldest',
            tags: ['tag'],
            author: 'ai',
            createdAt: now - 1000,
            elementCount: 1,
            elements: [],
          },
        ],
      });

      assert.equal(imported.state.title, '导入测试看板');
      assert.deepEqual(imported.state.order, ['n1', 'img1']);
      const imgEl = imported.state.elements.img1;
      assert.equal(imgEl.type, 'image');
      if (imgEl.type === 'image') {
        assert.ok(imgEl.blobHash && imgEl.blobHash.endsWith('.png'));
        assert.equal(imgEl.dataUrl, undefined);
        assert.equal(imgEl.loadStatus, 'ready');
        const blobPath = await store.getBlobPath(imported.state.id, imgEl.blobHash);
        assert.ok(blobPath);
      }

      assert.equal(imported.history.length, 2);
      assert.equal(imported.history[0].id, 'h_new');
      assert.equal(imported.history[1].id, 'h_old');
      assert.equal(imported.history[0].boardId, imported.state.id);

      const persisted = await store.loadBoardState(imported.state.id);
      assert.equal(persisted?.title, '导入测试看板');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('creates interactive widgets, persists state updates, respects human lock, and supports undo/redo', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'syncspace-widget-'));
    try {
      const store = new BoardStore(tmpDir);
      const engine = await BoardEngine.loadOrCreate(store, 'w_board', '微组件测试');
      const ops = parseSyncDSL(`
        widget w1 plot "阻尼振荡" @64,120 w=520 h=384 #blue <<<
        {"kind":"plot","xRange":[0,10],"params":[{"name":"zeta","min":0,"max":1,"defaultValue":0.2}],"curves":[{"label":"y","expr":"exp(-zeta*x)*cos(2*x)"}]}
        >>>
      `);
      const res = engine.applyOps(ops, 'ai', 'batch_w1');
      assert.equal(res.createdIds[0], 'w1');

      const w1 = engine.state.elements.w1;
      assert.equal(w1.type, 'widget');
      if (w1.type === 'widget') {
        assert.deepEqual(w1.state.params, { zeta: 0.2 });

        // Human updates slider param and persists
        engine.upsertElement({ ...w1, state: { params: { zeta: 0.65 } } }, 'human');
        await engine.flushPersist();

        const reloaded = await BoardEngine.loadOrCreate(store, 'w_board');
        const reloadedW1 = reloaded.state.elements.w1;
        assert.equal(reloadedW1.type, 'widget');
        if (reloadedW1.type === 'widget') {
          assert.deepEqual(reloadedW1.state.params, { zeta: 0.65 });
        }

        // Undo restores previous param state; Redo reapplies it
        assert.equal(engine.undo(), true);
        const undone = engine.state.elements.w1;
        if (undone.type === 'widget') {
          assert.deepEqual(undone.state.params, { zeta: 0.2 });
        }
        assert.equal(engine.redo(), true);
        const redone = engine.state.elements.w1;
        if (redone.type === 'widget') {
          assert.deepEqual(redone.state.params, { zeta: 0.65 });
        }

        // Human soft lock prevents AI overwrite of widget
        engine.lock(['w1'], 'human');
        const blocked = engine.applyOps(
          parseSyncDSL(`
            widget w1 plot "AI试图覆盖" @64,120 <<<
            {"kind":"plot","xRange":[0,5],"params":[],"curves":[{"expr":"x"}]}
            >>>
          `),
          'ai',
          'batch_w2'
        );
        assert.deepEqual(blocked.skippedLockedIds, ['w1']);
        assert.equal(engine.state.elements.w1.type === 'widget' && engine.state.elements.w1.title, '阻尼振荡');
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
