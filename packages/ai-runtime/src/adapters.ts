import type { ModelEffort, ProviderConfig, UserActionEvent } from '@syncspace/protocol';

export interface StreamChunk {
  text: string;
  statusText?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface ModelStreamRequest {
  systemPrompt: string;
  userPrompt: string;
  roiImageBase64?: string;
  effort?: ModelEffort;
  signal: AbortSignal;
}

export interface StreamingModelAdapter {
  readonly providerName: string;
  readonly modelName: string;
  stream(req: ModelStreamRequest): AsyncGenerator<StreamChunk, void, unknown>;
}

export function normalizeEffort(effort?: ModelEffort): ModelEffort {
  if (
    effort === 'off' ||
    effort === 'low' ||
    effort === 'medium' ||
    effort === 'high' ||
    effort === 'xhigh'
  ) {
    return effort;
  }
  return 'medium';
}

const EFFORT_LABELS: Record<ModelEffort, string> = {
  off: '极速（最少思考，直接简洁输出）',
  low: '轻量（快速响应，精简输出）',
  medium: '均衡（按内容选择纯文本或图示）',
  high: '深度（深入推演，按需展开）',
  xhigh: '极深（极限推理，全面展开）',
};

/**
 * Formats an ultra-compact, actionable directive when driving a local AI client directly
 * (Antigravity MCP App, Claude Desktop, Cursor, or Antigravity ConversationService).
 */
export function formatHostDirective(params: {
  effort: ModelEffort;
  compactBoardState: string;
  recentActions: UserActionEvent[];
  midFlightInjection?: string;
  userText?: string;
}): string {
  const effort = normalizeEffort(params.effort);
  const lines: string[] = [];
  lines.push(`[SyncSpace 实时协同] [强度: ${EFFORT_LABELS[effort]}]`);

  if (params.midFlightInjection) {
    lines.push(`中途新想法（请保留现有内容，顺势衔接）：${params.midFlightInjection}`);
  } else if (params.userText) {
    lines.push(`需求：${params.userText}`);
  } else if (params.recentActions.length > 0) {
    lines.push(`画板最新动态：${params.recentActions.map((a) => a.summary).join('；')}`);
  }

  lines.push('');
  lines.push('当前画板状态：');
  lines.push(params.compactBoardState);
  lines.push('');
  lines.push(
    effort === 'off' || effort === 'low'
      ? '请调用 `board_ops`：若无需画图，直接用 `reply r1 <<< ... >>>` 自然文本回复；若适合图示，再用 2–6 条极简 SyncDSL 增量更新画板（聊天框最多回一句简短确认）。'
      : '请调用 `board_ops` 按内容自然回应：日常问答、建议、写作、代码或纯文本交流请直接用 `reply r1 <<< ... >>>` 回复，不要强行套模板画图；仅在结构图、矢量图或对比排版确实更清晰时再绘制（聊天框最多回一句简短确认）。'
  );
  return lines.join('\n');
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (m) return { mimeType: m[1], data: m[2] };
  return { mimeType: 'image/webp', data: dataUrl };
}

/**
 * First-class native Google Gemini SSE Streaming Adapter.
 * Uses zero extra SDK dependencies over native Node 24 fetch + SSE decoding.
 */
export class GeminiAdapter implements StreamingModelAdapter {
  readonly providerName = 'gemini';
  readonly modelName: string;
  private apiKey: string;
  private baseUrl: string;
  private webSearch: boolean;

  constructor(config: ProviderConfig) {
    this.modelName = config.model || 'gemini-2.5-flash';
    this.apiKey = config.apiKey || process.env.GEMINI_API_KEY || '';
    this.baseUrl = (config.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    this.webSearch = config.webSearch ?? true;
  }

  async *stream(req: ModelStreamRequest): AsyncGenerator<StreamChunk> {
    if (!this.apiKey) {
      throw new Error('未配置 Gemini API Key（可在右上角设置填入，或设置 GEMINI_API_KEY 环境变量，也可切换体验内置演示模式）');
    }

    const parts: Array<Record<string, unknown>> = [{ text: req.userPrompt }];
    if (req.roiImageBase64) {
      const img = parseDataUrl(req.roiImageBase64);
      parts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      });
    }

    const url = `${this.baseUrl}/v1beta/models/${encodeURIComponent(this.modelName)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(this.apiKey)}`;
    const effort = normalizeEffort(req.effort);
    const generationConfig: Record<string, unknown> = {
      temperature: 0.45,
      maxOutputTokens: effort === 'high' || effort === 'xhigh' ? 4096 : 2048,
    };

    // Map ModelEffort to Gemini 2.5 / 3 thinkingConfig.thinkingBudget
    if (/gemini-(2\.5|3)/i.test(this.modelName)) {
      const isPro = /pro/i.test(this.modelName);
      const thinkingBudget =
        effort === 'off'
          ? isPro
            ? 128
            : 0
          : effort === 'low'
          ? 512
          : effort === 'xhigh'
          ? 16384
          : effort === 'high'
          ? 8192
          : 2048;
      generationConfig.thinkingConfig = { thinkingBudget };
    }

    const requestBody: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: req.systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig,
    };
    if (this.webSearch && /gemini-(2\.5|3)/i.test(this.modelName)) {
      requestBody.tools = [{ googleSearch: {} }];
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: req.signal,
      body: JSON.stringify(requestBody),
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Gemini API 错误 (${res.status}): ${errText.slice(0, 220)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let idx = buf.indexOf('\n');
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line.startsWith('data:')) {
          const jsonStr = line.slice(5).trim();
          if (jsonStr && jsonStr !== '[DONE]') {
            try {
              const payload = JSON.parse(jsonStr) as {
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
                usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
              };
              const text =
                payload.candidates?.[0]?.content?.parts
                  ?.map((p) => p.text ?? '')
                  .join('') ?? '';
              const inputTokens = payload.usageMetadata?.promptTokenCount;
              const outputTokens = payload.usageMetadata?.candidatesTokenCount;
              if (text || inputTokens || outputTokens) {
                yield { text, inputTokens, outputTokens };
              }
            } catch {
              // skip partial SSE frame
            }
          }
        }
        idx = buf.indexOf('\n');
      }
    }
  }
}

/**
 * OpenAI-compatible & Ollama streaming adapter.
 */
export class OpenAICompatibleAdapter implements StreamingModelAdapter {
  readonly providerName: string;
  readonly modelName: string;
  private apiKey: string;
  private baseUrl: string;

  constructor(config: ProviderConfig) {
    this.providerName = config.provider;
    this.modelName =
      config.model || (config.provider === 'ollama' ? 'qwen2.5:14b' : 'gpt-4o-mini');
    this.apiKey =
      config.apiKey ||
      (config.provider === 'ollama' ? 'ollama' : process.env.OPENAI_API_KEY || '');
    this.baseUrl = (
      config.baseUrl ||
      (config.provider === 'ollama'
        ? 'http://127.0.0.1:11434/v1'
        : 'https://api.openai.com/v1')
    ).replace(/\/$/, '');
  }

  async *stream(req: ModelStreamRequest): AsyncGenerator<StreamChunk> {
    if (!this.apiKey && this.providerName !== 'ollama') {
      throw new Error('未配置 OpenAI 兼容 API Key');
    }

    const userContent: unknown = req.roiImageBase64
      ? [
          { type: 'text', text: req.userPrompt },
          {
            type: 'image_url',
            image_url: {
              url: req.roiImageBase64.startsWith('data:')
                ? req.roiImageBase64
                : `data:image/webp;base64,${req.roiImageBase64}`,
            },
          },
        ]
      : req.userPrompt;

    const effort = normalizeEffort(req.effort);
    const isReasoningModel = /^(o1|o3|o4|gpt-5|deepseek-reasoner)/i.test(this.modelName);
    const isOpenAiOSeries = /^(o1|o3|o4)/i.test(this.modelName);

    const requestBody: Record<string, unknown> = {
      model: this.modelName,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: userContent },
      ],
    };
    if (!isOpenAiOSeries) {
      requestBody.temperature = 0.45;
    }
    if (isReasoningModel) {
      requestBody.reasoning_effort = effort === 'off' ? 'low' : effort === 'xhigh' ? 'high' : effort;
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      signal: req.signal,
      body: JSON.stringify(requestBody),
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`OpenAI 兼容 API 错误 (${res.status}): ${errText.slice(0, 220)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let idx = buf.indexOf('\n');
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line.startsWith('data:')) {
          const jsonStr = line.slice(5).trim();
          if (jsonStr && jsonStr !== '[DONE]') {
            try {
              const payload = JSON.parse(jsonStr) as {
                choices?: Array<{ delta?: { content?: string } }>;
                usage?: { prompt_tokens?: number; completion_tokens?: number };
              };
              const text = payload.choices?.[0]?.delta?.content ?? '';
              const inputTokens = payload.usage?.prompt_tokens;
              const outputTokens = payload.usage?.completion_tokens;
              if (text || inputTokens || outputTokens) {
                yield { text, inputTokens, outputTokens };
              }
            } catch {
              // skip
            }
          }
        }
        idx = buf.indexOf('\n');
      }
    }
  }
}

/**
 * Anthropic Messages SSE Adapter with ephemeral prompt caching on SyncDSL system instructions.
 */
export class AnthropicAdapter implements StreamingModelAdapter {
  readonly providerName = 'anthropic';
  readonly modelName: string;
  private apiKey: string;
  private baseUrl: string;

  constructor(config: ProviderConfig) {
    this.modelName = config.model || 'claude-3-5-sonnet-latest';
    this.apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY || '';
    this.baseUrl = (config.baseUrl || 'https://api.anthropic.com').replace(/\/$/, '');
  }

  async *stream(req: ModelStreamRequest): AsyncGenerator<StreamChunk> {
    if (!this.apiKey) {
      throw new Error('未配置 Anthropic API Key');
    }

    const content: Array<Record<string, unknown>> = [{ type: 'text', text: req.userPrompt }];
    if (req.roiImageBase64) {
      const img = parseDataUrl(req.roiImageBase64);
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: img.mimeType,
          data: img.data,
        },
      });
    }

    const effort = normalizeEffort(req.effort);
    const supportsThinking = /claude-(3-7|sonnet-4|opus-4|4|5)/i.test(this.modelName);
    const useThinking =
      supportsThinking && (effort === 'medium' || effort === 'high' || effort === 'xhigh');

    const body: Record<string, unknown> = {
      model: this.modelName,
      max_tokens: useThinking ? (effort === 'high' || effort === 'xhigh' ? 12000 : 6000) : 2048,
      stream: true,
      system: [
        {
          type: 'text',
          text: req.systemPrompt,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [{ role: 'user', content }],
    };
    if (useThinking) {
      body.thinking = {
        type: 'enabled',
        budget_tokens: effort === 'xhigh' ? 12000 : effort === 'high' ? 8192 : 2048,
      };
    } else {
      body.temperature = 0.45;
    }

    const res = await fetch(`${this.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: req.signal,
      body: JSON.stringify(body),
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Anthropic API 错误 (${res.status}): ${errText.slice(0, 220)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let idx = buf.indexOf('\n');
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line.startsWith('data:')) {
          const jsonStr = line.slice(5).trim();
          if (jsonStr) {
            try {
              const payload = JSON.parse(jsonStr) as {
                type?: string;
                delta?: { text?: string };
                message?: { usage?: { input_tokens?: number } };
                usage?: { output_tokens?: number };
              };
              if (payload.type === 'content_block_delta' && payload.delta?.text) {
                yield { text: payload.delta.text };
              } else if (payload.type === 'message_start' && payload.message?.usage?.input_tokens) {
                yield { text: '', inputTokens: payload.message.usage.input_tokens };
              } else if (payload.type === 'message_delta' && payload.usage?.output_tokens) {
                yield { text: '', outputTokens: payload.usage.output_tokens };
              }
            } catch {
              // skip
            }
          }
        }
        idx = buf.indexOf('\n');
      }
    }
  }
}

let demoTurnSeq = 0;

function clipTitle(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

/**
 * Interactive Zero-Key Demo Breath Brain!
 * Lets users immediately experience live streaming vector drawing, native watercolor/heatmap raster layers,
 * Markdown Explanation Frames, circling reactions, mid-flight injection, and AI autonomous history snapshots
 * even before configuring a Gemini API Key.
 */
export class DemoBreathAdapter implements StreamingModelAdapter {
  readonly providerName = 'demo';
  readonly modelName = 'syncspace-demo';

  async *stream(req: ModelStreamRequest): AsyncGenerator<StreamChunk> {
    if (req.userPrompt.includes('=== VISUAL SELF-CHECK ===')) {
      yield { text: 'OK\n', inputTokens: 60, outputTokens: 2 };
      return;
    }

    demoTurnSeq += 1;
    const p = req.userPrompt;
    const hasMidFlight = p.includes('MID-FLIGHT USER INJECTION');
    const isCircle = p.includes('- circle');
    const isEmpty = p.includes('(empty stage)');

    // Extract latest user text if present
    const textMatch =
      p.match(/MID-FLIGHT USER INJECTION[^\n]*\n([^\n]+)/) ||
      p.match(/text="([^"]+)"/) ||
      p.match(/用户补充想法:\s*"([^"]+)"/);
    const userText = textMatch?.[1]?.trim() || '';

    const effort = normalizeEffort(req.effort);
    const isConcise = effort === 'off' || effort === 'low';
    const isDeep = effort === 'high' || effort === 'xhigh';
    const idSuffix = `${demoTurnSeq}`;
    let lines: string[] = [];

    if (hasMidFlight) {
      const cleanNote = (userText || '补充新条件').replace(/"/g, "'");
      lines = [
        `card mid_${idSuffix} "已吸收中途条件" "${cleanNote}\\n→ 保留现有结构，仅做局部增量扩展" @below:b2+72 w=312 #blue`,
        `-> b2 mid_${idSuffix} "中途补充" style=dash #blue`,
        `ptr mid_${idSuffix} "已融入当前方案" ttl=4s #blue`,
        `snap "中途补充 · ${clipTitle(cleanNote, 14)}" "吸收用户插话：${clipTitle(cleanNote, 32)}"`,
      ];
    } else if (isCircle) {
      const targetMatch = p.match(/targets=\[([^,\]]+)/);
      const targetId = targetMatch?.[1] || 'b2';
      lines = isConcise
        ? [
            `cir ${targetId} #blue "聚焦分析"`,
            `t note_${idSuffix} "已围绕 ${targetId} 精简标注核心要点" @below:${targetId}+24 #slate v=callout`,
            `ptr ${targetId} "轻量快速响应" ttl=3s #blue`,
          ]
        : [
            `cir ${targetId} #blue "聚焦分析"`,
            `frame doc_${idSuffix} "针对 ${targetId} 的机制拆解" @896,56 w=480 h=420 kind=doc #slate`,
            `doc doc_${idSuffix} <<<`,
            `### 为什么这一节点最关键`,
            ``,
            `你刚刚直接圈选了 \`${targetId}\`，系统在本地就完成了空间命中绑定（**0 视觉 Token 消耗**）：`,
            ``,
            `- **局部演进**：AI 只围绕你关注的分支细化，不推翻已有结构`,
            `- **随时打断**：按 \`Space\` 可以立即补充新的限制条件`,
            `- **版本留存**：重要节点会自动沉淀进右上角历史卡片`,
            `>>>`,
            `ptr doc_${idSuffix} "详细说明已展开在右侧" ttl=4s #blue`,
          ];
    } else if (userText && /历史|归档|清理|整理|archive|snap/i.test(userText)) {
      lines = [
        `snap "AI 自主整理的阶段里程碑" "整理当前思路快照，随时可在右上角历史抽屉回溯或拖回"`,
        `t clean_${idSuffix} "已自动沉淀进右上角历史卡片" @64,624 #emerald v=pill`,
        `ptr clean_${idSuffix} "点右上角历史可查看与拖回" ttl=4s #emerald`,
      ];
    } else if (isEmpty) {
      const topic = clipTitle((userText || '梯度下降与学习率：像老师一样板书讲解').replace(/"/g, "'"), 32);
      const isArchitectureTopic = /架构|缓存|高并发|微服务|网关|拓扑|系统/.test(userText);
      const isVisualTopic =
        !userText ||
        /梯度|学习率|公式|推导|画图|图示|曲线|attention|transformer|原理|对比|流程|演示|板书|diagram|chart|graph/i.test(
          userText
        );

      if (!isArchitectureTopic && !isVisualTopic) {
        const cleanQuery = (userText || '').replace(/"/g, "'");
        lines = isConcise
          ? [
              `reply r_${idSuffix} <<<`,
              `收到：「${cleanQuery}」。当前为离线演示模式，已切换为直接文字回复（不强行画图）。`,
              ``,
              `配置真实模型或连接本地 Antigravity 引擎后，即可直接获得完整对话回答。`,
              `>>>`,
            ]
          : [
              `reply r_${idSuffix} <<<`,
              `关于 **「${cleanQuery}」**，这类问题无需强行画图或套用固定四象限/三步卡片，直接用清晰文字回应会更自然：`,
              ``,
              `- **直接回答**：在 SyncSpace 中既支持随时绘制架构图与数学图示，也支持像普通对话一样直接输出 Markdown、列表、代码块或公式。`,
              `- **自由切换**：如果你希望我把某段思路画成流程图或对比图，随时直接告诉我「画张图」即可。`,
              ``,
              `> 当前运行在离线演示模式（\`syncspace-demo\`），连接本地 Antigravity 或配置 API Key 后可获得实时模型回复。`,
              `>>>`,
            ];
      } else if (isConcise) {
        lines = isArchitectureTopic
          ? [
              `t title_${idSuffix} "${topic}" @64,48 #ink sz=l v=plain`,
              `box b1 "核心输入" @64,152 w=176 h=56 #slate fill=soft`,
              `box b2 "关键机制" @right:b1+64 w=184 h=56 #blue fill=soft`,
              `box b3 "落地输出" @right:b2+64 w=184 h=56 #ink fill=soft`,
              `layout b1,b2,b3 row gap=64`,
              `-> b1 b2 "极速流" #slate`,
              `-> b2 b3 "实时渲染" #blue`,
              `ptr b2 "极速模式已生成精简主干" ttl=3s #blue`,
            ]
          : [
              `t title_${idSuffix} "${topic}" @64,48 #ink sz=l v=plain`,
              `formula eq_${idSuffix} "\\\\theta_{t+1} = \\\\theta_t - \\\\eta \\\\nabla J(\\\\theta_t)" @64,128 #ink "每步沿着负梯度向下走 η 倍"`,
              `step s1 "01" "找下坡方向" "梯度 $\\\\nabla J$ 指向最陡上坡，加负号即最快下坡方向" @64,248 w=360 #blue`,
              `step s2 "02" "控制步长 η" "$\\\\eta$ 太小收敛慢；$\\\\eta$ 太大在谷底来回震荡甚至发散" @below:s1+20 w=360 #slate`,
              `ptr s1 "极速模式已完成要点板书" ttl=3s #blue`,
            ];
      } else if (isArchitectureTopic) {
        lines = [
          `t title_${idSuffix} "${topic}" @64,48 #ink sz=l v=plain`,
          `t sub_${idSuffix} "读写路径 · 多级缓存与削峰协同" @64,92 #slate sz=s v=plain`,
          `frame grp_${idSuffix} "CORE REQUEST PIPELINE" @48,132 w=696 h=116 kind=group #slate`,
          `box b1 "客户端请求" @72,172 w=176 h=56 #slate fill=soft`,
          `box b2 "L1 + Redis 缓存" @right:b1+56 w=192 h=56 #ink fill=solid`,
          `box b3 "主库持久层" @right:b2+56 w=184 h=56 #ink fill=soft`,
          `layout b1,b2,b3 row gap=56`,
          `-> b1 b2 "read-through" #slate`,
          `-> b2 b3 "singleflight 回源" #blue`,
          `cir b2 #blue "核心枢纽"`,
          `step s1 "01" "热点读命中 L1/Redis" "95% 以上热点 Key 在内存层直接返回，p99 压在 10ms 内" @64,280 w=336 #blue`,
          `step s2 "02" "缓存击穿防线" "失效瞬间用 singleflight 合并同 Key 回源，保护主库不被打穿" @424,280 w=336 #slate`,
          `frame f_doc "${isDeep ? '深度讲义：高并发缓存防线拆解' : '缓存架构关键权衡'}" @912,48 w=464 h=660 kind=doc #slate`,
          `doc f_doc <<<`,
          `### 核心策略拆解`,
          ``,
          `高并发缓存设计的核心矛盾在于 **读吞吐** 与 **回源一致性**：`,
          ``,
          `1. **防击穿（Singleflight）**：同一热点 Key 过期时，仅放行 1 个请求回源 DB，其余协程等待复用结果`,
          `2. **防雪崩（随机 TTL 抖动）**：在基础过期时间上叠加 $\\pm 15\\%$ 随机偏移，避免同时失效`,
          `3. **防穿透（空值 + 布隆过滤）**：对不存在的 ID 写短 TTL 空对象，拦截恶意探测`,
          `>>>`,
          `ptr b2 "试试圈选任意模块，或按 Space 提出新约束" ttl=4s #blue`,
          `snap "架构蓝图 · ${clipTitle(topic, 14)}" "生成拓扑与右侧讲义"`,
        ];
      } else {
        lines = [
          `t title_${idSuffix} "${topic}" @64,40 #ink sz=l v=plain`,
          `t sub_${idSuffix} "从山谷下山直觉到参数更新公式的完整板书" @64,90 #slate sz=s v=plain`,
          `svg fig_${idSuffix} "板书图示 · 损失曲面 J(θ) 与步长 η 对比" @64,136 w=520 h=300 #slate <<<`,
          `<svg viewBox="0 0 460 264" fill="none">`,
          `<defs>`,
          `<linearGradient id="lossGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3279F9" stop-opacity="0.16"/><stop offset="100%" stop-color="#3279F9" stop-opacity="0"/></linearGradient>`,
          `<marker id="arrowBlue" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 2 2 L 8 5 L 2 8" fill="none" stroke="#3279F9" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>`,
          `</defs>`,
          `<rect x="20" y="12" width="420" height="236" rx="14" fill="#F8F9FC"/>`,
          `<line x1="56" y1="88" x2="408" y2="88" stroke="#212226" stroke-opacity="0.06" stroke-width="1"/>`,
          `<line x1="56" y1="148" x2="408" y2="148" stroke="#212226" stroke-opacity="0.06" stroke-width="1"/>`,
          `<line x1="144" y1="32" x2="144" y2="212" stroke="#212226" stroke-opacity="0.06" stroke-width="1"/>`,
          `<line x1="232" y1="32" x2="232" y2="212" stroke="#212226" stroke-opacity="0.06" stroke-width="1"/>`,
          `<line x1="320" y1="32" x2="320" y2="212" stroke="#212226" stroke-opacity="0.06" stroke-width="1"/>`,
          `<line x1="56" y1="212" x2="412" y2="212" stroke="#45474D" stroke-opacity="0.45" stroke-width="1.2"/>`,
          `<line x1="56" y1="212" x2="56" y2="28" stroke="#45474D" stroke-opacity="0.45" stroke-width="1.2"/>`,
          `<text x="392" y="230" fill="#717580" font-size="11.5">参数 θ</text>`,
          `<text x="26" y="40" fill="#717580" font-size="11.5">J(θ)</text>`,
          `<path d="M 78 46 Q 232 324 386 46 L 386 212 L 78 212 Z" fill="url(#lossGrad)"/>`,
          `<path d="M 78 46 Q 232 324 386 46" stroke="#121317" stroke-width="2.2" stroke-linecap="round"/>`,
          `<line x1="92" y1="68" x2="152" y2="152" stroke="#717580" stroke-opacity="0.65" stroke-width="1.2" stroke-dasharray="4 3"/>`,
          `<path d="M 114 96 Q 146 132 186 168" stroke="#3279F9" stroke-width="1.9" stroke-linecap="round" marker-end="url(#arrowBlue)"/>`,
          `<circle cx="114" cy="96" r="8" fill="#3279F9" fill-opacity="0.16"/>`,
          `<circle cx="114" cy="96" r="4" fill="#3279F9"/>`,
          `<circle cx="152" cy="140" r="3.6" fill="#3279F9"/>`,
          `<circle cx="192" cy="172" r="3.6" fill="#3279F9"/>`,
          `<path d="M 346 94 L 138 124 L 312 152" stroke="#D93025" stroke-width="1.5" stroke-dasharray="4 3" stroke-linecap="round"/>`,
          `<circle cx="346" cy="94" r="3.8" fill="#D93025"/>`,
          `<circle cx="138" cy="124" r="3.8" fill="#D93025"/>`,
          `<circle cx="232" cy="185" r="10" fill="#188038" fill-opacity="0.16"/>`,
          `<circle cx="232" cy="185" r="4.8" fill="#188038"/>`,
          `<rect x="74" y="22" width="118" height="22" rx="11" fill="#FFFFFF" stroke="#212226" stroke-opacity="0.08"/>`,
          `<circle cx="86" cy="33" r="3" fill="#3279F9"/>`,
          `<text x="95" y="37" fill="#121317" font-size="11.5" font-weight="500">合适 η · 稳步收敛</text>`,
          `<rect x="278" y="22" width="118" height="22" rx="11" fill="#FFFFFF" stroke="#212226" stroke-opacity="0.08"/>`,
          `<circle cx="290" cy="33" r="3" fill="#D93025"/>`,
          `<text x="299" y="37" fill="#121317" font-size="11.5" font-weight="500">过大 η · 跨越震荡</text>`,
          `<rect x="194" y="196" width="76" height="20" rx="10" fill="#121317"/>`,
          `<text x="232" y="210" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="600">最优点 θ*</text>`,
          `</svg>`,
          `>>>`,
          `formula eq_${idSuffix} "\\\\theta_{t+1} = \\\\theta_t - \\\\eta \\\\nabla J(\\\\theta_t)" @below:fig_${idSuffix}+20 w=520 #ink "当前位置 − 学习率 × 斜率 = 下一步落脚点"`,
          `t note_${idSuffix} "斜率越陡迈步越大；接近谷底时斜率变小，自动减速停稳" @below:eq_${idSuffix}+16 #amber v=margin`,
          `frame f_doc "课堂讲义 · 手算一步理解更新" @616,136 w=520 h=520 kind=doc #slate`,
          `doc f_doc <<<`,
          `### 课堂小例：手算一次梯度下降`,
          ``,
          `设损失函数为 $J(\\theta) = (\\theta - 3)^2$，梯度为 $\\nabla J(\\theta) = 2(\\theta - 3)$，起点 $\\theta_0 = 7$。`,
          ``,
          `- **当学习率 $\\eta = 0.2$（合适）**：`,
          `  - 第 1 步：$\\theta_1 = 7 - 0.2 \\times 8 = 5.4$（稳步靠近 $3$）`,
          `  - 第 2 步：$\\theta_2 = 5.4 - 0.2 \\times 4.8 = 4.44$（自动减速）`,
          `- **当学习率 $\\eta = 1.1$（过大）**：`,
          `  - 第 1 步：$\\theta_1 = 7 - 1.1 \\times 8 = -1.8$（直接跨过谷底！）`,
          `  - 越走越远，损失不降反升。`,
          ``,
          `> **思考题**：如果 $\\eta = 0.5$，第 1 步会直接落在哪里？把答案写在空白处试试看。`,
          `>>>`,
          `step s1 "01" "为什么是负梯度？" "导数 $\\\\nabla J(\\\\theta)$ 指向函数上升最快的方向，加上负号就得到下山最陡方向。" @64,680 w=340 #blue`,
          `step s2 "02" "学习率 $\\\\eta$ 怎么选？" "步长太小会挪得极慢；步长太大则会跨过谷底在对面山坡来回震荡，甚至发散。" @432,680 w=340 #slate`,
          `step s3 "03" "实践中的黄金做法" "先用较大 $\\\\eta$ 快速逼近谷底，再用 Cosine Decay 逐步减小步长精细落脚。" @800,680 w=340 #emerald`,
          `ptr fig_${idSuffix} "试试圈出图中某条曲线，或按 Space 追问细节" ttl=4s #blue`,
          `snap "板书讲解 · ${clipTitle(topic, 14)}" "完成板书图示、公式推导与课堂讲义"`,
        ];
      }
    } else {
      const cleanNote = clipTitle((userText || '新思路延伸').replace(/"/g, "'"), 34);
      const yOffset = 464 + (((demoTurnSeq - 1) % 3) * 128);
      lines = isConcise
        ? [
            `box ext_${idSuffix} "${clipTitle(cleanNote, 18)}" @448,${yOffset} w=232 h=56 #blue fill=soft`,
            `-> b2 ext_${idSuffix} "极速追加" style=dash #blue`,
          ]
        : [
            `card ext_${idSuffix} "增量扩展 · ${clipTitle(cleanNote, 16)}" "已针对「${cleanNote}」补充局部策略：\\n• 保留现有画板结构不清空\\n• 支持继续圈点细化或拖回历史版本" @448,${yOffset} w=336 #blue`,
            `-> b2 ext_${idSuffix} "补充条件" style=dash #blue`,
            `ptr ext_${idSuffix} "已围绕新条件增量更新" ttl=3.5s #blue`,
            `snap "增量更新 · ${clipTitle(cleanNote, 14)}" "补充条件：${clipTitle(cleanNote, 28)}"`,
          ];
    }

    const estInput = Math.round(req.userPrompt.length / 4);
    let outChars = 0;

    let inDocBlock = false;
    let inSvgBlock = false;

    const sleepChunk = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        req.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      });

    for (const line of lines) {
      if (req.signal.aborted) return;

      if (/^doc\s+\S+.*<<<$/i.test(line.trim())) {
        inDocBlock = true;
      } else if (/^svg\s+\S+.*<<<$/i.test(line.trim())) {
        inSvgBlock = true;
      } else if (line.trim() === '>>>') {
        inDocBlock = false;
        inSvgBlock = false;
      }

      // Stream doc text in small 8-14 char token slices so the ChatGPT orb glides live!
      if (inDocBlock && !line.trim().endsWith('<<<') && line.trim() !== '>>>' && line.length > 0) {
        const sliceSize = 10;
        for (let i = 0; i < line.length; i += sliceSize) {
          if (req.signal.aborted) return;
          await sleepChunk(24);
          const part = line.slice(i, i + sliceSize);
          const chunk = i + sliceSize >= line.length ? `${part}\n` : part;
          outChars += chunk.length;
          yield {
            text: chunk,
            inputTokens: estInput,
            outputTokens: Math.max(8, Math.round(outChars / 3.6)),
          };
        }
        continue;
      }

      await sleepChunk(inSvgBlock ? 45 : 110);
      const chunk = `${line}\n`;
      outChars += chunk.length;
      yield {
        text: chunk,
        inputTokens: estInput,
        outputTokens: Math.max(8, Math.round(outChars / 3.6)),
      };
    }
  }
}

export function createModelAdapter(config: ProviderConfig): StreamingModelAdapter {
  switch (config.provider) {
    case 'gemini':
      return new GeminiAdapter(config);
    case 'openai':
    case 'ollama':
      return new OpenAICompatibleAdapter(config);
    case 'anthropic':
      return new AnthropicAdapter(config);
    case 'demo':
    default:
      return new DemoBreathAdapter();
  }
}
