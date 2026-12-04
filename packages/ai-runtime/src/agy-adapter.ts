import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  SYNC_DSL_SYSTEM_PROMPT,
  type LocalModelCatalog,
  type LocalModelFamily,
  type ModelEffort,
} from '@syncspace/protocol';
import type { ModelStreamRequest, StreamChunk, StreamingModelAdapter } from './adapters.js';

const execFileAsync = promisify(execFile);

const AGENT_NAME = 'syncspace-canvas';
const EFFORT_ORDER: ModelEffort[] = ['low', 'medium', 'high', 'xhigh'];

const CURATED_ORDER: Array<{ match: RegExp; badge?: string; group: LocalModelFamily['providerGroup']; rank: number }> = [
  { match: /^gemini-4-hydrogen$/i, badge: '推荐·快', group: 'google', rank: 10 },
  { match: /^gemini-4-carbon$/i, badge: '均衡', group: 'google', rank: 20 },
  { match: /^gemini-4-neon$/i, badge: '旗舰', group: 'google', rank: 30 },
  { match: /^claude-sonnet/i, badge: '细腻', group: 'claude', rank: 40 },
  { match: /^claude-opus/i, badge: '深度', group: 'claude', rank: 50 },
  { match: /^gemini-pro-orchestrator/i, badge: '双模协同', group: 'orchestrator', rank: 60 },
  { match: /^gemini-/i, group: 'google', rank: 70 },
];

export const FALLBACK_LOCAL_CATALOG: LocalModelCatalog = {
  available: false,
  source: 'fallback',
  defaultModelId: 'gemini-4-hydrogen',
  defaultEffort: 'medium',
  families: [
    {
      id: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      badge: '推荐·快',
      providerGroup: 'google',
      efforts: ['low', 'medium', 'high', 'xhigh'],
      slugsByEffort: {
        low: 'gemini-4-hydrogen-low',
        medium: 'gemini-4-hydrogen-medium',
        high: 'gemini-4-hydrogen-high',
        xhigh: 'gemini-4-hydrogen-xhigh',
      },
      defaultSlug: 'gemini-4-hydrogen-medium',
    },
    {
      id: 'gemini-4-carbon',
      label: 'Gemini 4 Carbon',
      badge: '均衡',
      providerGroup: 'google',
      efforts: ['low', 'medium', 'high'],
      slugsByEffort: {
        low: 'gemini-4-carbon-low',
        medium: 'gemini-4-carbon-medium',
        high: 'gemini-4-carbon-high',
      },
      defaultSlug: 'gemini-4-carbon-medium',
    },
    {
      id: 'gemini-4-neon',
      label: 'Gemini 4 Neon',
      badge: '旗舰',
      providerGroup: 'google',
      efforts: ['low', 'medium', 'high', 'xhigh'],
      slugsByEffort: {
        low: 'gemini-4-neon-low',
        medium: 'gemini-4-neon-medium',
        high: 'gemini-4-neon-high',
        xhigh: 'gemini-4-neon-xhigh',
      },
      defaultSlug: 'gemini-4-neon-medium',
    },
  ],
};

function stripAnsiAndControl(raw: string): string {
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '\n');
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findAgyBinary(): Promise<string | null> {
  const home = os.homedir();
  const candidates = [
    process.env.SYNCSPACE_AGY,
    process.env.CON_BOARD_AGY,
    path.join(home, '.gemini', 'bin', 'agy'),
    path.join(home, '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const candidate of candidates) {
    if (await isExecutable(candidate)) {
      return candidate;
    }
  }

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, 'agy');
    if (await isExecutable(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function parseAgyModelsOutput(rawOutput: string, agyPath?: string): LocalModelCatalog {
  const cleaned = stripAnsiAndControl(rawOutput);
  const lines = cleaned.split('\n');
  const familyMap = new Map<string, LocalModelFamily>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /fetching available models/i.test(line)) continue;
    const match = line.match(/^([a-z0-9][a-z0-9._-]+)(?:\t+|\s{2,})(.+)$/i);
    if (!match) continue;

    const slug = match[1].trim();
    const displayName = match[2].trim();
    const effortMatch = slug.match(/^(.*)-(low|medium|high|xhigh)$/i);

    const familyId = effortMatch ? effortMatch[1].toLowerCase() : slug.toLowerCase();
    const effort = effortMatch ? (effortMatch[2].toLowerCase() as ModelEffort) : null;
    const cleanLabel = effortMatch
      ? displayName.replace(/\s*\((low|medium|high|xhigh|extra)\)\s*$/i, '').trim()
      : displayName;

    const curated = CURATED_ORDER.find((c) => c.match.test(familyId));

    let fam = familyMap.get(familyId);
    if (!fam) {
      fam = {
        id: familyId,
        label: cleanLabel || familyId,
        badge: curated?.badge,
        providerGroup: curated?.group ?? 'other',
        efforts: [],
        slugsByEffort: {},
        defaultSlug: slug,
      };
      familyMap.set(familyId, fam);
    }

    if (effort) {
      if (!fam.efforts.includes(effort)) {
        fam.efforts.push(effort);
      }
      fam.slugsByEffort[effort] = slug;
    } else {
      fam.defaultSlug = slug;
    }
  }

  const families = [...familyMap.values()];
  if (families.length === 0) {
    return { ...FALLBACK_LOCAL_CATALOG, available: Boolean(agyPath), agyPath };
  }

  for (const fam of families) {
    fam.efforts.sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));
    if (fam.slugsByEffort.medium) fam.defaultSlug = fam.slugsByEffort.medium;
    else if (fam.slugsByEffort.low) fam.defaultSlug = fam.slugsByEffort.low;
    else if (fam.efforts.length > 0) {
      const first = fam.efforts[0];
      fam.defaultSlug = fam.slugsByEffort[first] || fam.defaultSlug;
    }
  }

  families.sort((a, b) => {
    const ra = CURATED_ORDER.find((c) => c.match.test(a.id))?.rank ?? 99;
    const rb = CURATED_ORDER.find((c) => c.match.test(b.id))?.rank ?? 99;
    if (ra !== rb) return ra - rb;
    return a.label.localeCompare(b.label);
  });

  const preferred =
    families.find((f) => f.id === 'gemini-4-hydrogen') ||
    families.find((f) => f.id === 'gemini-4-carbon') ||
    families[0];

  return {
    available: true,
    source: 'agy',
    agyPath,
    families,
    defaultModelId: preferred.id,
    defaultEffort: preferred.efforts.includes('low') ? 'low' : preferred.efforts[0] ?? 'medium',
  };
}

export async function discoverLocalModels(): Promise<LocalModelCatalog> {
  const agyPath = await findAgyBinary();
  if (!agyPath) {
    return { ...FALLBACK_LOCAL_CATALOG, available: false };
  }

  try {
    const { stdout } = await execFileAsync(agyPath, ['models'], {
      timeout: 15000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1' },
    });
    return parseAgyModelsOutput(stdout, agyPath);
  } catch {
    return {
      ...FALLBACK_LOCAL_CATALOG,
      available: true,
      source: 'fallback',
      agyPath,
    };
  }
}

export function resolveLocalModelSelection(
  catalog: LocalModelCatalog,
  modelIdOrSlug?: string,
  requestedEffort?: ModelEffort
): { family: LocalModelFamily; effort: ModelEffort; slug: string; displayLabel: string } {
  const normalizedEffort: ModelEffort =
    requestedEffort === 'off' ? 'low' : requestedEffort ?? catalog.defaultEffort ?? 'medium';

  const cleanModel = (modelIdOrSlug || '').trim().toLowerCase();
  let family: LocalModelFamily | undefined;
  let extractedEffort: ModelEffort | undefined;

  if (cleanModel && cleanModel !== 'local-ai-client') {
    family = catalog.families.find((f) => f.id.toLowerCase() === cleanModel);
    if (!family) {
      // Check if an exact slug was saved (e.g. gemini-4-neon-xhigh)
      for (const fam of catalog.families) {
        if (fam.defaultSlug.toLowerCase() === cleanModel) {
          family = fam;
          break;
        }
        for (const [eff, sl] of Object.entries(fam.slugsByEffort)) {
          if (sl?.toLowerCase() === cleanModel) {
            family = fam;
            extractedEffort = eff as ModelEffort;
            break;
          }
        }
        if (family) break;
      }
    }
  }

  if (!family) {
    family =
      catalog.families.find((f) => f.id === catalog.defaultModelId) ||
      catalog.families[0] ||
      FALLBACK_LOCAL_CATALOG.families[0];
  }

  const targetEffort = requestedEffort ? normalizedEffort : extractedEffort ?? normalizedEffort;
  if (family.efforts.length === 0) {
    return {
      family,
      effort: targetEffort,
      slug: family.defaultSlug,
      displayLabel: family.label,
    };
  }

  let effectiveEffort: ModelEffort = targetEffort;
  if (!family.slugsByEffort[effectiveEffort]) {
    if (effectiveEffort === 'xhigh' && family.slugsByEffort.high) effectiveEffort = 'high';
    else if (effectiveEffort === 'low' && family.slugsByEffort.medium) effectiveEffort = 'medium';
    else if (family.slugsByEffort.medium) effectiveEffort = 'medium';
    else effectiveEffort = family.efforts[0];
  }

  const slug = family.slugsByEffort[effectiveEffort] || family.defaultSlug;
  return {
    family,
    effort: effectiveEffort,
    slug,
    displayLabel: family.label,
  };
}

export function classifyAgyStepStatus(stepUpdate: Record<string, unknown>): string | null {
  const stepType = typeof stepUpdate.step_type === 'string' ? stepUpdate.step_type : '';
  if (stepType === 'agent_response') return null;

  const toolName = typeof stepUpdate.tool_name === 'string' ? stepUpdate.tool_name : '';
  const direct = `${stepType} ${toolName}`.toLowerCase();
  if (direct.includes('search_web')) {
    return '正在联网检索最新资料…';
  }
  if (direct.includes('read_file')) {
    return '正在查看画板参考图像…';
  }

  let serialized = '';
  try {
    serialized = JSON.stringify(stepUpdate).toLowerCase();
  } catch {
    return null;
  }
  if (serialized.includes('search_web')) {
    return '正在联网检索最新资料…';
  }
  if (serialized.includes('read_file')) {
    return '正在查看画板参考图像…';
  }
  return null;
}

export function buildCanvasAgentFile(): string {
  return `---
name: ${AGENT_NAME}
description: Ultra-fast real-time spatial whiteboard engine for SyncSpace
mainAgent: true
subagent: false
tools:
  - read_file
  - search_web
inheritMcp: false
inheritCustomizations: false
---

${SYNC_DSL_SYSTEM_PROMPT}
`;
}

interface AgyWorker {
  proc: ChildProcess;
  slug: string;
  ready: boolean;
  busy: boolean;
  closed: boolean;
  turnCount: number;
  stderrBuf: string;
  stdoutBuf: string;
  onLine: ((line: string) => void) | null;
  onClose: ((code: number | null) => void) | null;
}

/**
 * Manages a persistent, pre-warmed local `agy --input-format stream-json --output-format stream-json`
 * session for SyncSpace:
 * - Zero API key (reuses the user's logged-in Antigravity keychain session)
 * - Real 20ms incremental `text_delta` streaming straight into StreamingDSLParser
 * - Zero stray conversations in the user's coding project sidebar (isolated runtime cwd)
 * - Instant mid-flight abort + clean respawn without leaking stale tail tokens
 */
export class AgySessionManager {
  private runtimeDir: string;
  private agyPath: string | null = null;
  private catalog: LocalModelCatalog = { ...FALLBACK_LOCAL_CATALOG };
  private worker: AgyWorker | null = null;
  private agentPrepared = false;
  private statusListener?: (warm: boolean, slug?: string) => void;

  constructor(opts?: { runtimeDir?: string; onStatusChange?: (warm: boolean, slug?: string) => void }) {
    this.runtimeDir = opts?.runtimeDir ?? path.join(os.homedir(), '.syncspace', 'agent-runtime');
    this.statusListener = opts?.onStatusChange;
  }

  getCatalog(): LocalModelCatalog {
    return this.catalog;
  }

  isAvailable(): boolean {
    return Boolean(this.agyPath && this.catalog.available);
  }

  isWarm(): boolean {
    return Boolean(this.worker && !this.worker.closed);
  }

  getActiveSlug(): string | undefined {
    return this.worker && !this.worker.closed ? this.worker.slug : undefined;
  }

  async init(initialModel?: string, initialEffort?: ModelEffort): Promise<LocalModelCatalog> {
    this.catalog = await discoverLocalModels();
    this.agyPath = this.catalog.agyPath ?? null;
    if (this.agyPath) {
      await this.ensureRuntimeReady();
      const resolved = resolveLocalModelSelection(this.catalog, initialModel, initialEffort);
      this.warm(resolved.slug);
    }
    return this.catalog;
  }

  async refreshModels(): Promise<LocalModelCatalog> {
    this.catalog = await discoverLocalModels();
    this.agyPath = this.catalog.agyPath ?? null;
    return this.catalog;
  }

  private async ensureRuntimeReady(): Promise<void> {
    if (this.agentPrepared) return;
    const agentsDir = path.join(this.runtimeDir, '.agents', 'agents');
    await fs.mkdir(agentsDir, { recursive: true });
    await fs.writeFile(path.join(agentsDir, `${AGENT_NAME}.md`), buildCanvasAgentFile(), 'utf8');
    this.agentPrepared = true;
  }

  private killWorker(w: AgyWorker | null): void {
    if (!w || w.closed) return;
    w.closed = true;
    w.onLine = null;
    w.onClose = null;
    try {
      w.proc.stdin?.end();
    } catch {
      // ignore
    }
    try {
      w.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (!w.proc.killed) w.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 800);
  }

  private spawnWorker(slug: string): AgyWorker {
    if (!this.agyPath) {
      throw new Error('未检测到本地 Antigravity CLI (agy)');
    }

    const proc = spawn(
      this.agyPath,
      [
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--agent',
        AGENT_NAME,
        '--model',
        slug,
      ],
      {
        cwd: this.runtimeDir,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, NO_COLOR: '1' },
      }
    );

    const w: AgyWorker = {
      proc,
      slug,
      ready: false,
      busy: false,
      closed: false,
      turnCount: 0,
      stderrBuf: '',
      stdoutBuf: '',
      onLine: null,
      onClose: null,
    };

    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (chunk: string) => {
      w.stdoutBuf += chunk;
      let idx = w.stdoutBuf.indexOf('\n');
      while (idx !== -1) {
        const line = w.stdoutBuf.slice(0, idx).trim();
        w.stdoutBuf = w.stdoutBuf.slice(idx + 1);
        if (line) {
          if (!w.ready && line.includes('"event":"init"')) {
            w.ready = true;
            this.statusListener?.(true, w.slug);
          }
          w.onLine?.(line);
        }
        idx = w.stdoutBuf.indexOf('\n');
      }
    });

    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (chunk: string) => {
      w.stderrBuf = (w.stderrBuf + chunk).slice(-1200);
    });

    proc.on('close', (code) => {
      w.closed = true;
      w.busy = false;
      if (this.worker === w) {
        this.worker = null;
        this.statusListener?.(false, undefined);
      }
      w.onClose?.(code);
    });

    proc.on('error', () => {
      w.closed = true;
      w.busy = false;
      if (this.worker === w) {
        this.worker = null;
        this.statusListener?.(false, undefined);
      }
      w.onClose?.(1);
    });

    this.worker = w;
    this.statusListener?.(true, slug);
    return w;
  }

  /**
   * Pre-warms a clean background worker for `slug` when idle so user turns start with minimal latency.
   */
  warm(slug: string): void {
    if (!this.agyPath) return;
    if (this.worker && !this.worker.closed && this.worker.slug === slug) {
      return;
    }
    if (this.worker && !this.worker.busy) {
      this.killWorker(this.worker);
      this.worker = null;
    }
    if (!this.worker) {
      void this.ensureRuntimeReady()
        .then(() => {
          if (!this.worker && this.agyPath) {
            this.spawnWorker(slug);
          }
        })
        .catch(() => {});
    }
  }

  /**
   * Clears conversational session memory (e.g. when switching or clearing a board) and pre-warms cleanly.
   * Preserves an already-warm fresh worker (turnCount === 0) to avoid redundant cold starts.
   */
  resetSession(nextSlug?: string): void {
    const slugToWarm = nextSlug || this.worker?.slug;
    if (this.worker && !this.worker.closed && !this.worker.busy && this.worker.turnCount === 0) {
      if (!nextSlug || this.worker.slug === nextSlug) {
        return;
      }
    }
    if (this.worker) {
      this.killWorker(this.worker);
      this.worker = null;
    }
    if (slugToWarm && this.agyPath) {
      this.warm(slugToWarm);
    }
  }

  dispose(): void {
    if (this.worker) {
      this.killWorker(this.worker);
      this.worker = null;
    }
  }

  async saveRoiImage(dataUrl: string): Promise<string | undefined> {
    try {
      await this.ensureRuntimeReady();
      const match = dataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
      const ext = match?.[1]?.toLowerCase() === 'jpeg' ? 'jpg' : match?.[1]?.toLowerCase() || 'png';
      const base64 = match ? match[2] : dataUrl;
      const outPath = path.join(this.runtimeDir, `roi_latest.${ext}`);
      await fs.writeFile(outPath, Buffer.from(base64, 'base64'));
      return outPath;
    } catch {
      return undefined;
    }
  }

  createAdapter(modelId?: string, effort?: ModelEffort): StreamingModelAdapter {
    const resolved = resolveLocalModelSelection(this.catalog, modelId, effort);
    return new AgyStreamingAdapter(this, resolved.slug, resolved.displayLabel);
  }

  async *streamTurn(slug: string, userPrompt: string, signal: AbortSignal): AsyncGenerator<StreamChunk> {
    await this.ensureRuntimeReady();
    if (!this.agyPath) {
      throw new Error('未检测到本地 Antigravity (agy) 运行环境');
    }

    let w = this.worker;
    if (!w || w.closed || w.busy || w.slug !== slug) {
      if (w && !w.busy) {
        this.killWorker(w);
      }
      w = this.spawnWorker(slug);
    }

    w.busy = true;
    w.turnCount += 1;

    type QueueItem =
      | { kind: 'chunk'; chunk: StreamChunk }
      | { kind: 'done' }
      | { kind: 'error'; error: Error };

    const queue: QueueItem[] = [];
    let notify: (() => void) | null = null;
    let finished = false;
    let sawStreamText = false;

    const pushItem = (item: QueueItem) => {
      if (finished) return;
      if (item.kind === 'done' || item.kind === 'error') {
        finished = true;
      }
      queue.push(item);
      if (notify) {
        const fn = notify;
        notify = null;
        fn();
      }
    };

    const onAbort = () => {
      this.killWorker(w);
      if (this.worker === w) {
        this.worker = null;
      }
      // Pre-warm a clean replacement immediately so the next mid-flight turn is snappy!
      this.warm(slug);
      pushItem({ kind: 'error', error: new DOMException('Aborted', 'AbortError') });
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    w.onLine = (line) => {
      try {
        const ev = JSON.parse(line) as {
          event?: string;
          step_update?: Record<string, unknown> & {
            step_type?: string;
            state?: string;
            text_delta?: string;
            usage?: { input_tokens?: number; output_tokens?: number };
          };
          result?: {
            status?: string;
            response?: string;
            error?: string;
            usage?: { input_tokens?: number; output_tokens?: number };
          };
        };

        if (ev.event === 'step_update' && ev.step_update) {
          const su = ev.step_update;
          if (su.step_type === 'agent_response' && su.text_delta) {
            sawStreamText = true;
            pushItem({
              kind: 'chunk',
              chunk: {
                text: su.text_delta,
                inputTokens: su.usage?.input_tokens,
                outputTokens: su.usage?.output_tokens,
              },
            });
          } else {
            const statusText = classifyAgyStepStatus(su);
            if (statusText) {
              pushItem({
                kind: 'chunk',
                chunk: { text: '', statusText },
              });
            }
          }
        } else if (ev.event === 'result' && ev.result) {
          const r = ev.result;
          if (r.status === 'ERROR') {
            pushItem({
              kind: 'error',
              error: new Error(r.error || 'Antigravity 本地模型返回错误'),
            });
            return;
          }
          if (!sawStreamText && r.response) {
            pushItem({
              kind: 'chunk',
              chunk: {
                text: r.response,
                inputTokens: r.usage?.input_tokens,
                outputTokens: r.usage?.output_tokens,
              },
            });
          } else if (r.usage) {
            pushItem({
              kind: 'chunk',
              chunk: {
                text: '',
                inputTokens: r.usage.input_tokens,
                outputTokens: r.usage.output_tokens,
              },
            });
          }
          pushItem({ kind: 'done' });
        }
      } catch {
        // Ignore non-JSON diagnostic lines
      }
    };

    w.onClose = (code) => {
      if (!finished) {
        const detail = w.stderrBuf.trim();
        pushItem({
          kind: 'error',
          error: new Error(
            detail
              ? `Antigravity 本地会话中断 (${code ?? 'closed'}): ${detail.slice(0, 180)}`
              : `Antigravity 本地会话中断 (${code ?? 'closed'})`
          ),
        });
      }
    };

    try {
      const payload = JSON.stringify({
        event: 'user',
        message: { content: userPrompt },
      });
      w.proc.stdin?.write(`${payload}\n`);

      while (true) {
        if (queue.length === 0) {
          await new Promise<void>((resolve) => {
            notify = resolve;
          });
        }
        const item = queue.shift();
        if (!item) continue;
        if (item.kind === 'chunk') {
          yield item.chunk;
        } else if (item.kind === 'done') {
          break;
        } else if (item.kind === 'error') {
          throw item.error;
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      w.onLine = null;
      w.onClose = null;
      w.busy = false;
    }
  }
}

export class AgyStreamingAdapter implements StreamingModelAdapter {
  readonly providerName = 'host';
  readonly modelName: string;
  private manager: AgySessionManager;
  private slug: string;

  constructor(manager: AgySessionManager, slug: string, displayLabel?: string) {
    this.manager = manager;
    this.slug = slug;
    this.modelName = displayLabel || slug;
  }

  async *stream(req: ModelStreamRequest): AsyncGenerator<StreamChunk> {
    let prompt = req.userPrompt;
    if (req.roiImageBase64) {
      const imgPath = await this.manager.saveRoiImage(req.roiImageBase64);
      if (imgPath) {
        prompt = `${prompt}\n\n[VISUAL ROI FILE: Call read_file on "${imgPath}" to inspect the user's image or drawing before emitting SyncDSL.]`;
      }
    }
    yield* this.manager.streamTurn(this.slug, prompt, req.signal);
  }
}
