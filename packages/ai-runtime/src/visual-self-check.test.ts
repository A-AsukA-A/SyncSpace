import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BoardEngine } from '@syncspace/engine';
import { parseSyncDSL, type ProviderConfig, type TokenTelemetry } from '@syncspace/protocol';
import type { ModelStreamRequest, StreamChunk, StreamingModelAdapter } from './adapters.js';
import { SteeringController } from './steering.js';
import {
  computeBoardContentBounds,
  filterBoundedRepairOps,
  shouldRunVisualSelfCheck,
} from './visual-self-check.js';

function createMockAdapter(
  handler: (req: ModelStreamRequest, callIndex: number) => AsyncGenerator<StreamChunk>
): StreamingModelAdapter & { calls: ModelStreamRequest[] } {
  const calls: ModelStreamRequest[] = [];
  return {
    providerName: 'host',
    modelName: 'mock-vision-model',
    calls,
    async *stream(req: ModelStreamRequest): AsyncGenerator<StreamChunk> {
      calls.push(req);
      yield* handler(req, calls.length);
    },
  };
}

describe('Visual self-check helpers', () => {
  it('gates self-check based on config, reply-only status, and visual complexity', () => {
    assert.equal(
      shouldRunVisualSelfCheck({
        enabled: false,
        totalOpsApplied: 5,
        visualOpsCount: 5,
        hasComplexVisual: true,
        hasOnlyReply: false,
        hasRoiCallback: true,
        boardElementCount: 5,
      }),
      false
    );

    assert.equal(
      shouldRunVisualSelfCheck({
        enabled: true,
        totalOpsApplied: 2,
        visualOpsCount: 0,
        hasComplexVisual: false,
        hasOnlyReply: true,
        hasRoiCallback: true,
        boardElementCount: 2,
      }),
      false
    );

    assert.equal(
      shouldRunVisualSelfCheck({
        enabled: true,
        totalOpsApplied: 1,
        visualOpsCount: 1,
        hasComplexVisual: false,
        hasOnlyReply: false,
        hasRoiCallback: true,
        boardElementCount: 1,
      }),
      false
    );

    assert.equal(
      shouldRunVisualSelfCheck({
        enabled: true,
        totalOpsApplied: 2,
        visualOpsCount: 2,
        hasComplexVisual: true,
        hasOnlyReply: false,
        hasRoiCallback: true,
        boardElementCount: 2,
      }),
      true
    );

    assert.equal(
      shouldRunVisualSelfCheck({
        enabled: true,
        totalOpsApplied: 3,
        visualOpsCount: 3,
        hasComplexVisual: false,
        hasOnlyReply: false,
        hasRoiCallback: true,
        boardElementCount: 3,
      }),
      true
    );
  });

  it('computes content ROI bounds for empty and populated boards', () => {
    const engine = new BoardEngine();
    assert.equal(computeBoardContentBounds(engine.state), null);

    engine.applyOps(
      parseSyncDSL(`
        box b1 "Alpha" @100,120 w=160 h=60 #blue
        card c1 "Beta" "Body" @420,240 w=240 #slate
      `),
      'ai',
      'b0'
    );

    const c1 = engine.state.elements.c1;
    const bounds = computeBoardContentBounds(engine.state, 48);
    assert.ok(bounds);
    assert.equal(bounds.x, 52);
    assert.equal(bounds.y, 72);
    assert.equal(bounds.w, c1.x + c1.w + 48 - 52);
    assert.equal(bounds.h, c1.y + c1.h + 48 - 72);
  });

  it('filters repair ops strictly to bounded move/style/layout/remove and skips locked IDs', () => {
    const ops = parseSyncDSL(`
      box illegal "Should Not Create" @100,100 w=120 h=48
      m locked_1 @999,999
      m free_1 @200,320
      s locked_1 w=400
      s free_1 w=280
      layout locked_1,free_1,free_2 row gap=32
      layout locked_1,free_1 row gap=32
      rm locked_1
      rm free_2
    `);

    const locked = new Set(['locked_1']);
    const filtered = filterBoundedRepairOps(ops, locked, 3);
    assert.equal(filtered.length, 3);
    assert.equal(filtered[0].op, 'move');
    if (filtered[0].op === 'move') assert.equal(filtered[0].id, 'free_1');
    assert.equal(filtered[1].op, 'style');
    if (filtered[1].op === 'style') assert.equal(filtered[1].id, 'free_1');
    assert.equal(filtered[2].op, 'layout');
    if (filtered[2].op === 'layout') assert.deepEqual(filtered[2].ids, ['free_1', 'free_2']);

    const uncapped = filterBoundedRepairOps(ops, locked, 12);
    assert.equal(uncapped.length, 4);
    assert.equal(uncapped[3].op, 'remove');
    if (uncapped[3].op === 'remove') assert.deepEqual(uncapped[3].ids, ['free_2']);
  });
});

describe('SteeringController bounded visual self-check loop', () => {
  it('runs at most 1 self-check pass on complex visual turns, preserves human-locked elements, and records telemetry', async () => {
    const engine = new BoardEngine();
    engine.applyOps(parseSyncDSL(`box user_box "Pinned by User" @80,80 w=180 h=60 #ink`), 'human', 'h0');
    engine.lock(['user_box'], 'human');

    const adapter = createMockAdapter((req) => {
      if (req.userPrompt.includes('=== VISUAL SELF-CHECK ===')) {
        return (async function* () {
          yield {
            text: `m user_box @777,777\nm c2 @400,260\ns c2 w=300\n`,
            inputTokens: 120,
            outputTokens: 25,
          };
        })();
      }
      return (async function* () {
        yield {
          text: [
            `card c1 "卡片一" "第一段说明" @80,200 w=240 #slate`,
            `card c2 "卡片二" "第二段说明" @200,220 w=240 #blue`,
            `step s1 "01" "步骤一" "细节" @80,360 w=240 #emerald`,
          ].join('\n') + '\n',
          inputTokens: 200,
          outputTokens: 80,
        };
      })();
    });

    let roiCalls = 0;
    let latestTelemetry: TokenTelemetry | undefined;
    const config: ProviderConfig = {
      provider: 'host',
      model: 'mock-vision',
      visualSelfCheck: true,
      autoRespond: true,
      debounceMs: 100,
    };

    const controller = new SteeringController(engine, config, {
      onStatePatch: () => {},
      onCursor: () => {},
      onStatus: () => {},
      onHistoryUpdated: () => {},
      onTelemetry: (t) => {
        latestTelemetry = t;
      },
      onRequestRoi: async () => {
        roiCalls += 1;
        return 'data:image/webp;base64,AAAA';
      },
      createLocalHostAdapter: () => adapter,
    });

    await controller.triggerRun({ explicitPrompt: '绘制架构对比卡片' });

    // Exactly 1 primary stream + 1 self-check stream, and exactly 1 ROI capture
    assert.equal(adapter.calls.length, 2);
    assert.equal(roiCalls, 1);
    assert.ok(adapter.calls[1].roiImageBase64?.startsWith('data:image/webp'));

    // Human-locked element remained untouched while unlocked c2 received layout repair
    assert.equal(engine.state.elements.user_box.x, 80);
    assert.equal(engine.state.elements.user_box.y, 80);
    assert.equal(engine.state.elements.c2.x, 400);
    assert.equal(engine.state.elements.c2.y, 260);
    assert.equal(engine.state.elements.c2.w, 300);

    // Telemetry accurately captures main + self-check stats
    const recorded = controller.getTelemetry();
    assert.ok(latestTelemetry);
    assert.equal(recorded.lastSelfCheckRan, true);
    assert.equal(recorded.lastSelfCheckInputTokens, 120);
    assert.equal(recorded.lastSelfCheckOutputTokens, 25);
    assert.equal(recorded.lastSelfCheckOpsCount, 2);
    assert.ok((recorded.lastSelfCheckDurationMs ?? -1) >= 0);
    assert.equal(recorded.sessionTotalTokens, 200 + 80 + 120 + 25);
  });

  it('skips ROI capture when visualSelfCheck is disabled or when the turn is reply-only', async () => {
    const engine = new BoardEngine();
    const adapter = createMockAdapter(() =>
      (async function* () {
        yield {
          text: `reply r1 <<<\n这是一个纯文本回答。\n>>>\n`,
          inputTokens: 90,
          outputTokens: 30,
        };
      })()
    );

    let roiCalls = 0;
    const controller = new SteeringController(
      engine,
      {
        provider: 'host',
        model: 'mock-vision',
        visualSelfCheck: true,
        autoRespond: true,
        debounceMs: 100,
      },
      {
        onStatePatch: () => {},
        onCursor: () => {},
        onStatus: () => {},
        onHistoryUpdated: () => {},
        onTelemetry: () => {},
        onRequestRoi: async () => {
          roiCalls += 1;
          return 'data:image/webp;base64,AAAA';
        },
        createLocalHostAdapter: () => adapter,
      }
    );

    await controller.triggerRun({ explicitPrompt: '推荐几首轻音乐' });
    assert.equal(roiCalls, 0);
    assert.equal(adapter.calls.length, 1);
    assert.equal(controller.getTelemetry().lastSelfCheckRan, false);

    // Now test visualSelfCheck: false even with multi-card visual output
    const engine2 = new BoardEngine();
    const visualAdapter = createMockAdapter(() =>
      (async function* () {
        yield {
          text: [
            `card c1 "A" "1" @80,120 w=200`,
            `card c2 "B" "2" @320,120 w=200`,
            `card c3 "C" "3" @560,120 w=200`,
          ].join('\n') + '\n',
          inputTokens: 100,
          outputTokens: 40,
        };
      })()
    );

    let roiCalls2 = 0;
    const controller2 = new SteeringController(
      engine2,
      {
        provider: 'host',
        model: 'mock-vision',
        visualSelfCheck: false,
        autoRespond: true,
        debounceMs: 100,
      },
      {
        onStatePatch: () => {},
        onCursor: () => {},
        onStatus: () => {},
        onHistoryUpdated: () => {},
        onTelemetry: () => {},
        onRequestRoi: async () => {
          roiCalls2 += 1;
          return 'data:image/webp;base64,AAAA';
        },
        createLocalHostAdapter: () => visualAdapter,
      }
    );

    await controller2.triggerRun({ explicitPrompt: '画三张卡片' });
    assert.equal(roiCalls2, 0);
    assert.equal(visualAdapter.calls.length, 1);
  });
});
