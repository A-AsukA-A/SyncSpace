import crypto from 'node:crypto';
import {
  SYNC_DSL_SYSTEM_PROMPT,
  StreamingDSLParser,
  VISUAL_SELF_CHECK_SYSTEM_PROMPT,
  buildUserTurnPrompt,
  buildVisualSelfCheckPrompt,
  parseSyncDSL,
  serializeActionsCompact,
  serializeBoardCompact,
  serializeHistoryCompact,
  type AICursorState,
  type AIStatusPhase,
  type BoardOp,
  type HistoryCard,
  type ModelEffort,
  type ProviderConfig,
  type Rect,
  type TokenTelemetry,
} from '@syncspace/protocol';
import type { BoardEngine } from '@syncspace/engine';
import {
  createModelAdapter,
  formatHostDirective,
  normalizeEffort,
  type StreamingModelAdapter,
} from './adapters.js';
import {
  computeBoardContentBounds,
  filterBoundedRepairOps,
  shouldRunVisualSelfCheck,
} from './visual-self-check.js';

export interface HostTriggerRequest {
  prompt: string;
  compactContext: string;
  effort: ModelEffort;
  userPromptForSampling: string;
  systemPrompt: string;
  roiImageBase64?: string;
  urgent: boolean;
}

export interface HostTriggerResult {
  handled: boolean;
  mode?: 'watch' | 'sampling' | 'mcp_app' | 'antigravity_api';
  streamingOpsApplied?: number;
  clientLabel?: string;
  error?: string;
}

export type StreamTokenKind = 'thinking' | 'doc' | 'svg' | 'formula' | 'step' | 'text' | 'diagram';

export interface StreamTokenEvent {
  active: boolean;
  targetId?: string;
  kind?: StreamTokenKind;
  previewText?: string;
  tokenCount: number;
}

export interface SteeringCallbacks {
  onStatePatch: (ops: BoardOp[], batchId: string, focusTargetId?: string) => void;
  onCursor: (cursor: AICursorState) => void;
  onStatus: (phase: AIStatusPhase, message?: string) => void;
  onStreamToken?: (ev: StreamTokenEvent) => void;
  onHistoryUpdated: (history: HistoryCard[]) => void;
  onTelemetry: (telemetry: TokenTelemetry) => void;
  onRequestRoi?: (rect: Rect) => Promise<string | undefined>;
  onToast?: (level: 'info' | 'success' | 'warn' | 'error', text: string) => void;
  onHostTrigger?: (req: HostTriggerRequest) => Promise<HostTriggerResult>;
  createLocalHostAdapter?: (config: ProviderConfig, effort: ModelEffort) => StreamingModelAdapter | null;
}

/**
 * Orchestrates the non-turn-based, interruptible "breathing" real-time collaboration loop:
 * - Semantic debounce after human actions
 * - Mid-flight hot-injection ("中途突然想起啥了加点吧") that aborts only the tail of an active stream,
 *   keeps already-committed valid board ops intact, and seamlessly replans!
 * - Lazy ROI vision capture ONLY when raster/pasted-image/unmapped sketch changed.
 */
export class SteeringController {
  private engine: BoardEngine;
  private config: ProviderConfig;
  private callbacks: SteeringCallbacks;

  private debounceTimer?: ReturnType<typeof setTimeout>;
  private hostWaitTimer?: ReturnType<typeof setTimeout>;
  private activeAbort?: AbortController;
  private isStreaming = false;
  private awaitingExternalHost = false;
  private hostWaitStartMs = 0;
  private hostLastInTok = 0;
  private activeCommittedOps: string[] = [];
  private turnAppliedOps: BoardOp[] = [];
  private streamTokenCount = 0;
  private activeTargetId?: string;
  private activeKind: StreamTokenKind = 'thinking';
  private lastTokenEmitMs = 0;
  private telemetry: TokenTelemetry;

  constructor(engine: BoardEngine, config: ProviderConfig, callbacks: SteeringCallbacks) {
    this.engine = engine;
    this.config = config;
    this.callbacks = callbacks;
    this.telemetry = {
      lastInputTokens: 0,
      lastOutputTokens: 0,
      lastOpsCount: 0,
      lastTtftMs: 0,
      sessionTotalTokens: 0,
      sessionTotalOps: 0,
      provider: config.provider,
      model: config.model,
    };
  }

  setEngine(engine: BoardEngine): void {
    this.stop();
    this.engine = engine;
  }

  getConfig(): ProviderConfig {
    return { ...this.config };
  }

  updateConfig(partial: Partial<ProviderConfig>): ProviderConfig {
    this.config = { ...this.config, ...partial };
    this.telemetry.provider = this.config.provider;
    this.telemetry.model = this.config.model;
    this.callbacks.onTelemetry({ ...this.telemetry });
    return this.getConfig();
  }

  getTelemetry(): TokenTelemetry {
    return { ...this.telemetry };
  }

  stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    if (this.hostWaitTimer) {
      clearTimeout(this.hostWaitTimer);
      this.hostWaitTimer = undefined;
    }
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = undefined;
    }
    this.isStreaming = false;
    this.awaitingExternalHost = false;
    this.activeTargetId = undefined;
    this.activeKind = 'thinking';
    this.callbacks.onStreamToken?.({ active: false, tokenCount: this.streamTokenCount });
    this.callbacks.onStatus('idle');
    this.callbacks.onCursor({ visible: false, x: 0, y: 0, phase: 'idle' });
  }

  /**
   * Called by the daemon when an external MCP client submits `board_ops` while host mode is active (or idle).
   * Cleanly clears the pending host-wait state, records telemetry, and returns the orb to idle.
   */
  notifyExternalOpsApplied(opsCount: number, outTokens: number, clientLabel?: string): void {
    if (this.hostWaitTimer) {
      clearTimeout(this.hostWaitTimer);
      this.hostWaitTimer = undefined;
    }
    const ttft = this.awaitingExternalHost && this.hostWaitStartMs ? Date.now() - this.hostWaitStartMs : 0;
    const inTok = this.awaitingExternalHost ? this.hostLastInTok : 0;
    this.awaitingExternalHost = false;

    this.telemetry = {
      lastInputTokens: inTok,
      lastOutputTokens: Math.max(1, outTokens),
      lastOpsCount: opsCount,
      lastTtftMs: ttft,
      sessionTotalTokens: this.telemetry.sessionTotalTokens + inTok + Math.max(1, outTokens),
      sessionTotalOps: this.telemetry.sessionTotalOps + opsCount,
      provider: 'host',
      model: clientLabel || this.config.model || 'local-ai',
    };
    this.callbacks.onTelemetry({ ...this.telemetry });
    this.callbacks.onStatus('idle');
  }

  /**
   * Applies raw SyncDSL returned from MCP Sampling (`createMessage`) and broadcasts to the canvas.
   */
  applySampledDsl(dslText: string, clientLabel?: string, sampledModel?: string): number {
    const ops = parseSyncDSL(dslText);
    if (ops.length === 0) return 0;
    const batchId = `smp_${crypto.randomBytes(3).toString('hex')}`;
    const count = this.applyAndBroadcast(ops, batchId);
    const outTok = Math.max(6, Math.round(dslText.length / 3.6));
    this.notifyExternalOpsApplied(count, outTok, sampledModel || clientLabel || 'MCP Sampling');
    return count;
  }

  /**
   * Called after passive human board actions (typing a note, circling an element, raster brush).
   * Schedules a gentle semantic debounce unless AI is currently mid-stream (in which case it hot-steers!).
   */
  notifyHumanActivity(options?: { immediate?: boolean; roiImageBase64?: string }): void {
    if (!this.config.autoRespond && !options?.immediate) return;

    if (this.isStreaming) {
      // Mid-flight steer!
      const recent = this.engine.recentActions[this.engine.recentActions.length - 1];
      void this.triggerRun({
        midFlightInjection: recent?.summary || '用户在画板上做出了新标注或调整',
        roiImageBase64: options?.roiImageBase64,
      });
      return;
    }

    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (options?.immediate) {
      void this.triggerRun({ roiImageBase64: options.roiImageBase64 });
      return;
    }

    this.callbacks.onStatus('listening', '感知画板变动...');
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      void this.triggerRun({ roiImageBase64: options?.roiImageBase64 });
    }, this.config.debounceMs || 520);
  }

  /**
   * First-class mid-flight thought injection ("中途突然想起啥了加点吧").
   * Immediately aborts any in-flight tail, keeps committed ops, and smoothly steers!
   */
  async injectMidFlight(text: string, roiImageBase64?: string, effort?: ModelEffort): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    const wasStreaming = this.isStreaming;
    await this.triggerRun({
      midFlightInjection: wasStreaming ? text : undefined,
      explicitPrompt: wasStreaming ? undefined : text,
      roiImageBase64,
      effort,
      urgent: true,
    });
  }

  async triggerRun(opts?: {
    midFlightInjection?: string;
    explicitPrompt?: string;
    roiImageBase64?: string;
    effort?: ModelEffort;
    urgent?: boolean;
  }): Promise<void> {
    // Capture already-committed ops before aborting an active stream
    const alreadyCommittedSummary =
      this.isStreaming && this.activeCommittedOps.length > 0
        ? this.activeCommittedOps.slice(-10).join('; ')
        : undefined;

    if (this.hostWaitTimer) {
      clearTimeout(this.hostWaitTimer);
      this.hostWaitTimer = undefined;
    }
    this.awaitingExternalHost = false;

    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = undefined;
    }

    const abortController = new AbortController();
    this.activeAbort = abortController;
    this.isStreaming = true;
    this.activeCommittedOps = [];
    this.turnAppliedOps = [];
    this.streamTokenCount = 0;
    this.activeTargetId = undefined;
    this.activeKind = 'thinking';
    this.lastTokenEmitMs = 0;

    const effort = normalizeEffort(opts?.effort ?? this.config.effort);
    const phase: AIStatusPhase = opts?.midFlightInjection ? 'replanning' : 'thinking';
    this.callbacks.onStatus(
      phase,
      opts?.midFlightInjection ? '吸收中途新想法，顺势调整...' : '正在思考...'
    );
    this.callbacks.onStreamToken?.({
      active: true,
      kind: 'thinking',
      tokenCount: 0,
    });

    const actions = this.engine.consumeRecentActions();
    if (opts?.explicitPrompt) {
      actions.push({
        id: 'explicit',
        timestamp: Date.now(),
        kind: 'quick_inject',
        summary: `用户补充想法: "${opts.explicitPrompt}"`,
        elementIds: [],
        text: opts.explicitPrompt,
      });
    }

    // Lazy ROI Vision: only ask frontend to crop ROI if an action flagged needsVisionRoi
    let roiBase64 = opts?.roiImageBase64;
    if (!roiBase64 && this.callbacks.onRequestRoi) {
      const visionAction = [...actions].reverse().find((a) => a.needsVisionRoi && a.bounds);
      if (visionAction?.bounds) {
        try {
          roiBase64 = await this.callbacks.onRequestRoi({
            x: Math.max(0, visionAction.bounds.x - 64),
            y: Math.max(0, visionAction.bounds.y - 64),
            w: visionAction.bounds.w + 128,
            h: visionAction.bounds.h + 128,
          });
        } catch {
          // graceful fallback to semantic-only if ROI crop unavailable
        }
      }
    }

    const detailedIds = new Set<string>();
    for (const a of actions) {
      for (const id of a.targetIds ?? []) detailedIds.add(id);
      for (const id of a.elementIds) detailedIds.add(id);
    }

    const compactBoardState = serializeBoardCompact(this.engine.state, detailedIds);
    const userPrompt = buildUserTurnPrompt({
      compactBoardState,
      recentActions: serializeActionsCompact(actions),
      historySummary: serializeHistoryCompact(this.engine.history),
      midFlightInjection: opts?.midFlightInjection,
      alreadyCommittedSummary,
      effort,
    });

    // Local AI Client Direct Connection (`provider: 'host'`):
    // Prefer native persistent Antigravity streaming engine (zero key, true 20ms live streaming,
    // works identically in full-page global view + side panel + native macOS app, zero stray chats!).
    let adapter: StreamingModelAdapter | null = null;
    if (this.config.provider === 'host') {
      adapter = this.callbacks.createLocalHostAdapter?.(this.config, effort) ?? null;

      if (!adapter) {
        if (!this.callbacks.onHostTrigger) {
          this.callbacks.onStatus('idle');
          if (this.activeAbort === abortController) {
            this.activeAbort = undefined;
            this.isStreaming = false;
          }
          return;
        }

        const urgent = Boolean(opts?.urgent || opts?.explicitPrompt || opts?.midFlightInjection);
        const directive = formatHostDirective({
          effort,
          compactBoardState,
          recentActions: actions,
          midFlightInjection: opts?.midFlightInjection,
          userText: opts?.explicitPrompt,
        });

        this.hostWaitStartMs = Date.now();
        this.hostLastInTok = Math.round(directive.length / 3.8);

        try {
          const res = await this.callbacks.onHostTrigger({
            prompt: directive,
            compactContext: directive,
            effort,
            userPromptForSampling: userPrompt,
            systemPrompt: SYNC_DSL_SYSTEM_PROMPT,
            roiImageBase64: roiBase64,
            urgent,
          });

          if (abortController.signal.aborted) return;

          if (!res.handled) {
            this.callbacks.onStatus('idle');
            if (urgent) {
              this.callbacks.onToast?.(
                'info',
                res.error || '未检测到本地 Antigravity 引擎，请在右上角检查连接或配置自定义 API'
              );
            }
            return;
          }

          if (res.mode === 'sampling') {
            this.callbacks.onStatus('idle');
            this.callbacks.onCursor({ visible: false, x: 0, y: 0, phase: 'idle' });
            return;
          }

          this.awaitingExternalHost = true;
          this.callbacks.onStatus('thinking', `已连接 ${res.clientLabel || '本地 AI'}，等待落笔...`);
          this.hostWaitTimer = setTimeout(() => {
            this.hostWaitTimer = undefined;
            if (this.awaitingExternalHost) {
              this.awaitingExternalHost = false;
              this.callbacks.onStatus('idle');
            }
          }, 45000);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.callbacks.onStatus('error', msg);
          this.callbacks.onToast?.('error', msg);
        } finally {
          if (this.activeAbort === abortController) {
            this.activeAbort = undefined;
            this.isStreaming = false;
          }
        }
        return;
      }
    }

    if (!adapter) {
      adapter = createModelAdapter(this.config);
    }
    const parser = new StreamingDSLParser();
    const batchId = `ai_${crypto.randomBytes(3).toString('hex')}`;
    const startMs = Date.now();
    let ttftMs = 0;
    let totalOps = 0;
    let emittedAnyOp = false;
    let rawStreamText = '';
    let lastInTok = Math.round((SYNC_DSL_SYSTEM_PROMPT.length + userPrompt.length) / 4);
    let lastOutTok = 0;

    try {
      for await (const chunk of adapter.stream({
        systemPrompt: SYNC_DSL_SYSTEM_PROMPT,
        userPrompt,
        roiImageBase64: roiBase64,
        effort,
        signal: abortController.signal,
      })) {
        if (abortController.signal.aborted) return;

        if (chunk.statusText && (!emittedAnyOp || /检索|搜索|search/i.test(chunk.statusText))) {
          this.callbacks.onStatus('thinking', chunk.statusText);
        }

        if (!ttftMs && chunk.text) {
          ttftMs = Date.now() - startMs;
          this.callbacks.onStatus('drawing', `${adapter.modelName} 实时绘制中...`);
        }
        if (chunk.inputTokens) lastInTok = chunk.inputTokens;
        if (chunk.outputTokens) lastOutTok = chunk.outputTokens;
        else if (chunk.text) lastOutTok += Math.max(1, Math.round(chunk.text.length / 3.8));

        if (chunk.text) {
          rawStreamText += chunk.text;
          this.streamTokenCount += 1;
          const ops = parser.feed(chunk.text);
          if (ops.length > 0) {
            const appliedCount = this.applyAndBroadcast(ops, batchId);
            if (appliedCount > 0) {
              emittedAnyOp = true;
              totalOps += appliedCount;
            }
          }
          const nowMs = Date.now();
          if (ops.length > 0 || nowMs - this.lastTokenEmitMs >= 35) {
            this.lastTokenEmitMs = nowMs;
            this.callbacks.onStreamToken?.({
              active: true,
              targetId: this.activeTargetId,
              kind: this.activeKind,
              previewText: chunk.text.replace(/\s+/g, ' ').slice(-28),
              tokenCount: this.streamTokenCount,
            });
          }
        }
      }

      if (abortController.signal.aborted) return;

      const tailOps = parser.flush();
      if (tailOps.length > 0) {
        totalOps += this.applyAndBroadcast(tailOps, batchId);
      }

      if (totalOps === 0 && rawStreamText.trim().length > 0) {
        const cleaned = rawStreamText
          .trim()
          .replace(/^```[^\n]*\r?\n([\s\S]*?)\r?\n```$/, '$1')
          .trim();
        if (cleaned.length > 0) {
          const replyId = `reply_${batchId.slice(-4)}`;
          totalOps += this.applyAndBroadcast(
            [
              { op: 'frame', id: replyId, title: '', kind: 'reply', pos: { kind: 'auto' } },
              { op: 'doc', id: replyId, frameId: replyId, markdown: cleaned, append: false },
            ],
            batchId
          );
        }
      }

      // Bounded 1-round Screenshot-in-the-Loop visual self-check after complex visual turns
      let selfCheckRan = false;
      let selfCheckDurationMs = 0;
      let selfCheckInTok = 0;
      let selfCheckOutTok = 0;
      let selfCheckOpsCount = 0;

      const visualOpsCount = this.turnAppliedOps.filter((op) => {
        if (op.op === 'frame' && op.kind === 'reply') return false;
        return (
          op.op === 'text' ||
          op.op === 'formula' ||
          op.op === 'svg' ||
          op.op === 'step' ||
          op.op === 'widget' ||
          op.op === 'box' ||
          op.op === 'ellipse' ||
          op.op === 'card' ||
          op.op === 'frame' ||
          op.op === 'image' ||
          op.op === 'connect'
        );
      }).length;

      const hasComplexVisual = this.turnAppliedOps.some(
        (op) =>
          op.op === 'svg' ||
          op.op === 'formula' ||
          op.op === 'image' ||
          op.op === 'card' ||
          op.op === 'step' ||
          op.op === 'widget' ||
          (op.op === 'frame' && op.kind !== 'reply')
      );

      const hasOnlyReply =
        this.turnAppliedOps.length > 0 &&
        this.turnAppliedOps.every((op) => {
          if (op.op === 'frame' && op.kind === 'reply') return true;
          if (op.op === 'doc') {
            const target = this.engine.state.elements[op.frameId || op.id];
            return target?.type === 'frame' && target.kind === 'reply';
          }
          return false;
        });

      const canSelfCheck = shouldRunVisualSelfCheck({
        enabled: Boolean(this.config.visualSelfCheck),
        totalOpsApplied: totalOps,
        visualOpsCount,
        hasComplexVisual,
        hasOnlyReply,
        hasRoiCallback: Boolean(this.callbacks.onRequestRoi),
        boardElementCount: this.engine.state.order.length,
      });

      if (!abortController.signal.aborted && canSelfCheck && this.callbacks.onRequestRoi) {
        const roiRect = computeBoardContentBounds(this.engine.state, 48);
        if (roiRect) {
          this.callbacks.onStreamToken?.({ active: false, tokenCount: this.streamTokenCount });
          this.callbacks.onStatus('reviewing', '视觉自检中：回看渲染画面...');
          const scStart = Date.now();
          try {
            const roiShot = await this.callbacks.onRequestRoi(roiRect);
            if (roiShot && !abortController.signal.aborted) {
              const lockedIds = this.engine.getLockedIdsBy('human');
              const reviewPrompt = buildVisualSelfCheckPrompt({
                compactBoardState: serializeBoardCompact(this.engine.state),
                lockedIds,
                roiBounds: roiRect,
              });
              let reviewText = '';
              let reviewInTok = Math.round(
                (VISUAL_SELF_CHECK_SYSTEM_PROMPT.length + reviewPrompt.length) / 4
              );
              let reviewOutTok = 0;

              for await (const chunk of adapter.stream({
                systemPrompt: VISUAL_SELF_CHECK_SYSTEM_PROMPT,
                userPrompt: reviewPrompt,
                roiImageBase64: roiShot,
                effort: 'low',
                signal: abortController.signal,
              })) {
                if (abortController.signal.aborted) break;
                if (chunk.inputTokens) reviewInTok = chunk.inputTokens;
                if (chunk.outputTokens) reviewOutTok = chunk.outputTokens;
                else if (chunk.text) reviewOutTok += Math.max(1, Math.round(chunk.text.length / 3.8));
                if (chunk.text) reviewText += chunk.text;
              }

              if (!abortController.signal.aborted) {
                selfCheckRan = true;
                selfCheckDurationMs = Date.now() - scStart;
                selfCheckInTok = reviewInTok;
                selfCheckOutTok = reviewOutTok;

                const trimmedReview = reviewText.trim();
                if (trimmedReview && !/^ok[.!]?$/i.test(trimmedReview)) {
                  const rawRepairOps = parseSyncDSL(trimmedReview);
                  const boundedOps = filterBoundedRepairOps(
                    rawRepairOps,
                    new Set(this.engine.getLockedIdsBy('human')),
                    12
                  );
                  if (boundedOps.length > 0) {
                    const appliedFix = this.applyAndBroadcast(boundedOps, `${batchId}_fix`);
                    selfCheckOpsCount = appliedFix;
                    if (appliedFix > 0) {
                      this.callbacks.onToast?.('info', `视觉自检已微调 ${appliedFix} 处排版`);
                    }
                  }
                }
              }
            }
          } catch (scErr) {
            if ((scErr as Error)?.name === 'AbortError' || abortController.signal.aborted) {
              return;
            }
            // Never fail the already-succeeded primary turn if visual self-check errors out
          }
        }
      }

      this.telemetry = {
        lastInputTokens: lastInTok,
        lastOutputTokens: lastOutTok,
        lastOpsCount: totalOps,
        lastTtftMs: ttftMs,
        sessionTotalTokens:
          this.telemetry.sessionTotalTokens + lastInTok + lastOutTok + selfCheckInTok + selfCheckOutTok,
        sessionTotalOps: this.telemetry.sessionTotalOps + totalOps + selfCheckOpsCount,
        provider: adapter.providerName,
        model: adapter.modelName,
        lastSelfCheckRan: selfCheckRan,
        lastSelfCheckDurationMs: selfCheckDurationMs,
        lastSelfCheckInputTokens: selfCheckInTok,
        lastSelfCheckOutputTokens: selfCheckOutTok,
        lastSelfCheckOpsCount: selfCheckOpsCount,
      };
      this.callbacks.onTelemetry({ ...this.telemetry });
      this.callbacks.onStreamToken?.({ active: false, tokenCount: this.streamTokenCount });
      this.callbacks.onStatus('idle');
      this.callbacks.onCursor({ visible: false, x: 0, y: 0, phase: 'idle' });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || abortController.signal.aborted) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onStreamToken?.({ active: false, tokenCount: this.streamTokenCount });
      this.callbacks.onStatus('error', msg);
      this.callbacks.onToast?.('error', msg);
      this.callbacks.onCursor({ visible: false, x: 0, y: 0, phase: 'error' });
    } finally {
      if (this.activeAbort === abortController) {
        this.activeAbort = undefined;
        this.isStreaming = false;
        this.callbacks.onStreamToken?.({ active: false, tokenCount: this.streamTokenCount });
      }
    }
  }

  private applyAndBroadcast(ops: BoardOp[], batchId: string): number {
    const res = this.engine.applyOps(ops, 'ai', batchId);
    this.turnAppliedOps.push(...res.applied);
    for (const op of res.applied) {
      this.activeCommittedOps.push(
        op.op === 'doc' ? `doc(${op.frameId})` : `${op.op}(${'id' in op ? op.id ?? '' : ''})`
      );
      if (op.op === 'doc') {
        this.activeTargetId = op.frameId || op.id;
        this.activeKind = 'doc';
      } else if (op.op === 'svg') {
        this.activeTargetId = op.id;
        this.activeKind = 'svg';
      } else if (op.op === 'formula') {
        this.activeTargetId = op.id;
        this.activeKind = 'formula';
      } else if (op.op === 'step') {
        this.activeTargetId = op.id;
        this.activeKind = 'step';
      } else if (op.op === 'text') {
        this.activeTargetId = op.id;
        this.activeKind = 'text';
      } else if ('id' in op && op.id) {
        this.activeTargetId = op.id;
        this.activeKind = 'diagram';
      }
    }

    if (res.historyAdded.length > 0) {
      this.callbacks.onStatus('archiving', `AI 已归档「${res.historyAdded[0].title}」`);
      this.callbacks.onHistoryUpdated(this.engine.history);
      this.callbacks.onToast?.('info', `AI 自动保存历史卡片：${res.historyAdded[0].title}`);
    }

    if (res.cursorTarget) {
      this.callbacks.onCursor({
        visible: true,
        x: res.cursorTarget.x,
        y: res.cursorTarget.y,
        label: res.cursorTarget.label,
        accent: res.cursorTarget.accent,
        phase: 'drawing',
      });
    }

    if (res.applied.length > 0) {
      this.callbacks.onStatePatch(res.applied, batchId, res.focusTargetId);
    }

    return res.applied.length;
  }
}
