import React, { useEffect, useState } from 'react';
import { Check, Copy, Cpu, Download, Plug, X } from 'lucide-react';
import type { HostConnectionStatus, ModelEffort, ProviderConfig, TokenTelemetry } from '@syncspace/protocol';
import type { McpHostCapabilitiesState, SanitizedConfig } from '../hooks/useBoardSocket';

interface PluginTargetStatus {
  installed: boolean;
  path?: string;
}

interface PluginStatusResponse {
  antigravity?: PluginTargetStatus;
  claude?: PluginTargetStatus;
  cursor?: PluginTargetStatus;
  cliPath?: string;
}

interface SettingsPopoverProps {
  open: boolean;
  config: SanitizedConfig;
  telemetry?: TokenTelemetry;
  hostStatus: HostConnectionStatus;
  mcpCapabilities: McpHostCapabilitiesState;
  apiBase?: string;
  embedded?: boolean;
  onClose: () => void;
  onSave: (partial: Partial<ProviderConfig>, opts?: { silent?: boolean }) => Promise<void>;
  onToast?: (level: 'info' | 'success' | 'warn' | 'error', text: string) => void;
}

const EXTERNAL_PRESETS: Record<
  Exclude<ProviderConfig['provider'], 'host'>,
  { label: string; models: string[]; hint: string }
> = {
  gemini: {
    label: 'Gemini API',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    hint: '填入 API Key 或设置 GEMINI_API_KEY 环境变量。',
  },
  openai: {
    label: 'OpenAI 兼容',
    models: ['gpt-4o-mini', 'gpt-4.1', 'o4-mini', 'deepseek-chat'],
    hint: '兼容 OpenAI、DeepSeek、Qwen、OpenRouter、vLLM 等接口。',
  },
  anthropic: {
    label: 'Claude API',
    models: ['claude-3-7-sonnet-latest', 'claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
    hint: '使用 Anthropic API Key 直连。',
  },
  ollama: {
    label: 'Ollama 本地',
    models: ['qwen2.5:14b', 'llama3.2', 'gemma3:12b'],
    hint: '连接本地 Ollama（默认 http://127.0.0.1:11434/v1）。',
  },
  demo: {
    label: '离线演示',
    models: ['syncspace-demo'],
    hint: '无需联网，本地直接体验画板交互。',
  },
};

export const SettingsPopover: React.FC<SettingsPopoverProps> = ({
  open,
  config,
  telemetry,
  hostStatus,
  mcpCapabilities,
  apiBase = '',
  embedded,
  onClose,
  onSave,
  onToast,
}) => {
  const [tab, setTab] = useState<'general' | 'plugin'>('general');
  const [provider, setProvider] = useState<ProviderConfig['provider']>(config.provider);
  const [model, setModel] = useState(config.model);
  const [effort, setEffort] = useState<ModelEffort>(config.effort ?? 'medium');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(config.baseUrl ?? '');
  const [autoRespond, setAutoRespond] = useState(config.autoRespond);
  const [webSearch, setWebSearch] = useState(config.webSearch ?? true);
  const [visualSelfCheck, setVisualSelfCheck] = useState(config.visualSelfCheck ?? false);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pluginStatus, setPluginStatus] = useState<PluginStatusResponse | null>(null);
  const [installingTarget, setInstallingTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setProvider(config.provider);
    setModel(config.model);
    setEffort(config.effort ?? 'medium');
    setBaseUrl(config.baseUrl ?? '');
    setAutoRespond(config.autoRespond);
    setWebSearch(config.webSearch ?? true);
    setVisualSelfCheck(config.visualSelfCheck ?? false);
  }, [open, config]);

  useEffect(() => {
    if (!open || tab !== 'plugin') return;
    let cancelled = false;
    void fetch(`${apiBase}/api/plugin/status`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PluginStatusResponse | null) => {
        if (!cancelled && data) setPluginStatus(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, tab, apiBase]);

  if (!open) return null;

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        syncspace: {
          command: 'syncspace',
          args: ['mcp'],
        },
      },
    },
    null,
    2
  );

  const copyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const handleInstallPlugin = async (target: 'antigravity' | 'claude' | 'cursor' | 'all') => {
    setInstallingTarget(target);
    try {
      const res = await fetch(`${apiBase}/api/plugin/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean; status?: PluginStatusResponse };
        if (body.status) setPluginStatus(body.status);
        onToast?.('success', `已完成 ${target === 'all' ? '全部客户端' : target} 本地插件同步`);
      } else {
        copyText('install-cmd', target === 'all' ? 'syncspace install --all' : `syncspace install --${target}`);
        onToast?.('info', '已复制安装命令');
      }
    } catch {
      copyText('install-cmd', 'npm run install:plugin');
      onToast?.('info', '已复制命令 npm run install:plugin');
    } finally {
      setInstallingTarget(null);
    }
  };

  const handleSelectExternal = (next: Exclude<ProviderConfig['provider'], 'host'>) => {
    setProvider(next);
    setModel(EXTERNAL_PRESETS[next].models[0]);
    if (next === 'ollama' && !baseUrl) setBaseUrl('http://127.0.0.1:11434/v1');
    else if (next === 'gemini' || next === 'demo') setBaseUrl('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        provider,
        model:
          provider === 'host'
            ? model.trim() || 'gemini-4-hydrogen'
            : model.trim() || EXTERNAL_PRESETS[provider].models[0],
        effort,
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
        autoRespond,
        webSearch,
        visualSelfCheck,
      });
      setApiKey('');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const isLocalNativeReady = Boolean(hostStatus.agyAvailable);
  const localBadgeText = isLocalNativeReady
    ? hostStatus.agyWarm
      ? 'Antigravity 实时流式就绪'
      : 'Antigravity 本地账号已连通'
    : mcpCapabilities.connected || hostStatus.mcpConnected
    ? `已连通 ${hostStatus.mcpClientName || '本地 AI'}`
    : '等待本地客户端连接';

  return (
    <div
      data-ui-chrome="true"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="glass-panel popover-enter"
      style={{
        position: 'fixed',
        top: embedded ? 50 : 58,
        right: embedded ? 12 : 16,
        width: 'min(378px, calc(100vw - 24px))',
        maxHeight: 'calc(100vh - 96px)',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 20,
        zIndex: 86,
        overflow: 'hidden',
        transformOrigin: 'top right',
      }}
    >
      {/* Top Segmented Header */}
      <div
        style={{
          padding: '12px 15px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid rgba(33, 34, 38, 0.06)',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            padding: 3,
            borderRadius: 9999,
            background: '#EFF2F7',
          }}
        >
          <button
            type="button"
            className="con-btn"
            onClick={() => setTab('general')}
            style={{
              padding: '5px 12px',
              borderRadius: 9999,
              fontSize: 12.5,
              fontWeight: tab === 'general' ? 600 : 400,
              background: tab === 'general' ? '#FFFFFF' : 'transparent',
              color: tab === 'general' ? '#121317' : '#45474D',
              boxShadow: tab === 'general' ? 'var(--shadow-sm)' : 'none',
            }}
          >
            <Cpu size={13} />
            偏好与引擎
          </button>
          <button
            type="button"
            className="con-btn"
            onClick={() => setTab('plugin')}
            style={{
              padding: '5px 12px',
              borderRadius: 9999,
              fontSize: 12.5,
              fontWeight: tab === 'plugin' ? 600 : 400,
              background: tab === 'plugin' ? '#FFFFFF' : 'transparent',
              color: tab === 'plugin' ? '#121317' : '#45474D',
              boxShadow: tab === 'plugin' ? 'var(--shadow-sm)' : 'none',
            }}
          >
            <Plug size={13} />
            本地客户端
          </button>
        </div>

        <button type="button" className="con-btn" onClick={onClose} style={{ padding: 6, borderRadius: 9999 }}>
          <X size={15} color="#45474D" />
        </button>
      </div>

      {/* Body */}
      <div data-scrollable="true" style={{ overflowY: 'auto', flex: 1 }}>
        {tab === 'general' ? (
          <form onSubmit={handleSave} style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Native Local Antigravity Account Card */}
            <button
              type="button"
              onClick={() => {
                setProvider('host');
                if (provider !== 'host') setModel('gemini-4-hydrogen');
              }}
              className="con-btn"
              style={{
                width: '100%',
                padding: '12px 14px',
                borderRadius: 14,
                justifyContent: 'space-between',
                textAlign: 'left',
                border: provider === 'host' ? '1.5px solid #3279F9' : '1px solid rgba(33, 34, 38, 0.07)',
                background: provider === 'host' ? '#F3F7FF' : '#F8F9FC',
                color: '#121317',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: provider === 'host' ? '#1A5FD1' : '#121317' }}>
                  直连本地 Antigravity 账号（推荐）
                </span>
                <span style={{ fontSize: 11.5, color: '#45474D' }}>
                  免 API Key · 底部输入框随时切换任意模型与思考强度
                </span>
              </div>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 10.5,
                  fontWeight: 600,
                  padding: '3px 9px',
                  borderRadius: 9999,
                  background: isLocalNativeReady ? 'rgba(24, 128, 56, 0.12)' : '#EFF2F7',
                  color: isLocalNativeReady ? '#136B2E' : '#45474D',
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    background: isLocalNativeReady ? '#188038' : '#717580',
                  }}
                />
                {localBadgeText}
              </span>
            </button>

            {/* Auto-Respond Switch (macOS Toggle) */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '11px 14px',
                borderRadius: 14,
                background: '#F8F9FC',
                border: '1px solid rgba(33, 34, 38, 0.06)',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ fontWeight: 600, color: '#121317' }}>圈选 / 写字后自动响应</div>
                <div style={{ fontSize: 11, color: '#717580', marginTop: 1 }}>在画板上圈点或随手落字停顿后，AI 自动跟进</div>
              </div>
              <span className="con-switch">
                <input
                  type="checkbox"
                  checked={autoRespond}
                  onChange={(e) => {
                    const nextVal = e.target.checked;
                    setAutoRespond(nextVal);
                    void onSave({ autoRespond: nextVal }, { silent: true });
                  }}
                />
                <span className="con-switch-track">
                  <span className="con-switch-thumb" />
                </span>
              </span>
            </label>

            {/* Visual Self-Check Switch */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '11px 14px',
                borderRadius: 14,
                background: '#F8F9FC',
                border: '1px solid rgba(33, 34, 38, 0.06)',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              <div style={{ paddingRight: 10 }}>
                <div style={{ fontWeight: 600, color: '#121317' }}>复杂排版后自动视觉自检</div>
                <div style={{ fontSize: 11, color: '#717580', marginTop: 1 }}>
                  回看截图识别裁切/重叠，每回合最多 1 轮局部微调
                </div>
              </div>
              <span className="con-switch">
                <input
                  type="checkbox"
                  checked={visualSelfCheck}
                  onChange={(e) => {
                    const nextVal = e.target.checked;
                    setVisualSelfCheck(nextVal);
                    void onSave({ visualSelfCheck: nextVal }, { silent: true });
                  }}
                />
                <span className="con-switch-track">
                  <span className="con-switch-thumb" />
                </span>
              </span>
            </label>

            {/* Telemetry Summary */}
            {telemetry && (telemetry.sessionTotalTokens > 0 || telemetry.lastSelfCheckRan || visualSelfCheck) && (
              <div
                style={{
                  padding: '10px 13px',
                  borderRadius: 14,
                  background: '#F8F9FC',
                  border: '1px solid rgba(33, 34, 38, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                  fontSize: 11.5,
                  color: '#45474D',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, color: '#121317' }}>实时遥测</span>
                  <span style={{ fontSize: 11, color: '#717580' }}>{telemetry.model}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>本轮输出</span>
                  <span>
                    {telemetry.lastOutputTokens} tok · {telemetry.lastOpsCount} 原语 · 首字 {telemetry.lastTtftMs}ms
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>会话累计</span>
                  <span>
                    {telemetry.sessionTotalTokens} tok · {telemetry.sessionTotalOps} 原语
                  </span>
                </div>
                {(telemetry.lastSelfCheckRan || visualSelfCheck) && (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 4,
                      borderTop: '1px solid rgba(33, 34, 38, 0.05)',
                      color: telemetry.lastSelfCheckRan ? '#1A5FD1' : '#717580',
                    }}
                  >
                    <span>视觉自检</span>
                    <span>
                      {telemetry.lastSelfCheckRan
                        ? `${telemetry.lastSelfCheckDurationMs ?? 0}ms · ${(telemetry.lastSelfCheckInputTokens ?? 0) + (telemetry.lastSelfCheckOutputTokens ?? 0)} tok · ${
                            (telemetry.lastSelfCheckOpsCount ?? 0) > 0
                              ? `微调 ${telemetry.lastSelfCheckOpsCount} 处`
                              : '排版良好'
                          }`
                        : '待复杂图板触发'}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Custom External API / Offline Demo */}
            <details open={provider !== 'host'} style={{ fontSize: 12, color: '#45474D' }}>
              <summary
                style={{
                  cursor: 'pointer',
                  fontWeight: 600,
                  color: '#45474D',
                  userSelect: 'none',
                  padding: '4px 2px',
                }}
              >
                高级：使用自定义外部 API 或离线演示
              </summary>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                  {(['gemini', 'openai', 'anthropic', 'ollama', 'demo'] as const).map((p) => {
                    const active = provider === p;
                    return (
                      <button
                        type="button"
                        key={p}
                        onClick={() => handleSelectExternal(p)}
                        className="con-btn"
                        style={{
                          padding: '7px 6px',
                          borderRadius: 9999,
                          fontSize: 12,
                          border: active ? '1.5px solid #3279F9' : '1px solid rgba(33, 34, 38, 0.07)',
                          background: active ? '#F3F7FF' : '#FFFFFF',
                          color: active ? '#1A5FD1' : '#121317',
                        }}
                      >
                        {EXTERNAL_PRESETS[p].label}
                      </button>
                    );
                  })}
                </div>

                {provider !== 'host' && provider !== 'demo' && (
                  <>
                    <div>
                      <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#45474D', marginBottom: 4 }}>
                        模型名称
                      </label>
                      <input
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        list="con-ext-models"
                        className="con-input"
                      />
                      <datalist id="con-ext-models">
                        {EXTERNAL_PRESETS[provider].models.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>

                    {provider !== 'ollama' && (
                      <div>
                        <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#45474D', marginBottom: 4 }}>
                          API Key {config.hasApiKey && config.provider === provider ? '（已配置，留空保持不变）' : ''}
                        </label>
                        <input
                          type="password"
                          value={apiKey}
                          onChange={(e) => setApiKey(e.target.value)}
                          placeholder={provider === 'gemini' ? 'AIza...' : 'sk-...'}
                          className="con-input"
                        />
                      </div>
                    )}

                    <div>
                      <label style={{ display: 'block', fontSize: 11.5, fontWeight: 600, color: '#45474D', marginBottom: 4 }}>
                        Base URL（可选）
                      </label>
                      <input
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        placeholder={provider === 'ollama' ? 'http://127.0.0.1:11434/v1' : '默认官方接口'}
                        className="con-input"
                      />
                    </div>

                    {provider === 'gemini' && (
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: '#F8F9FC',
                          border: '1px solid rgba(33, 34, 38, 0.06)',
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ paddingRight: 10 }}>
                          <div style={{ fontWeight: 600, color: '#121317' }}>
                            联网搜索增强（Google Search Grounding）
                          </div>
                          <div style={{ fontSize: 11, color: '#717580', marginTop: 1 }}>
                            为 Gemini 2.5 / 3 开启实时网络检索与事实引用
                          </div>
                        </div>
                        <span className="con-switch">
                          <input
                            type="checkbox"
                            checked={webSearch}
                            onChange={(e) => {
                              const nextVal = e.target.checked;
                              setWebSearch(nextVal);
                              if (config.provider === 'gemini') {
                                void onSave({ webSearch: nextVal }, { silent: true });
                              }
                            }}
                          />
                          <span className="con-switch-track">
                            <span className="con-switch-thumb" />
                          </span>
                        </span>
                      </label>
                    )}
                  </>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="con-btn con-pill-primary"
                  style={{
                    padding: '9px 16px',
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  {saving ? '保存中...' : '保存并应用'}
                </button>
              </div>
            </details>
          </form>
        ) : (
          <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                padding: 13,
                borderRadius: 16,
                background: '#F8F9FC',
                border: '1px solid rgba(33, 34, 38, 0.06)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#121317' }}>本地插件一键同步</span>
                <span style={{ fontSize: 11, color: '#717580', fontWeight: 500 }}>
                  Antigravity · Claude · Cursor
                </span>
              </div>

              <div style={{ fontSize: 12, color: '#45474D', lineHeight: 1.5 }}>
                在 Antigravity 左侧边栏 <strong>Plugins → SyncSpace</strong> 即可一键全屏打开工作台，也能与 Claude Desktop / Cursor 共用同一块实时画板。
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                {(
                  [
                    { key: 'antigravity', label: 'Antigravity' },
                    { key: 'claude', label: 'Claude' },
                    { key: 'cursor', label: 'Cursor' },
                  ] as const
                ).map((client) => {
                  const installed = Boolean(pluginStatus?.[client.key]?.installed);
                  const busy = installingTarget === client.key;
                  return (
                    <button
                      key={client.key}
                      type="button"
                      className="con-btn"
                      disabled={busy}
                      onClick={() => void handleInstallPlugin(client.key)}
                      style={{
                        padding: '7px 8px',
                        borderRadius: 9999,
                        background: '#FFFFFF',
                        border: installed
                          ? '1px solid rgba(24, 128, 56, 0.35)'
                          : '1px solid rgba(33, 34, 38, 0.08)',
                        fontSize: 11.5,
                        fontWeight: 500,
                        color: '#121317',
                        justifyContent: 'center',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 999,
                          background: installed ? '#188038' : '#CDD4DC',
                          flexShrink: 0,
                        }}
                      />
                      <span>{busy ? '同步中' : client.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="con-btn con-pill-primary"
                disabled={installingTarget !== null}
                onClick={() => void handleInstallPlugin('all')}
                style={{
                  padding: '9px 14px',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
              >
                <Download size={13} />
                {installingTarget === 'all' ? '正在同步插件...' : '一键同步全部客户端'}
              </button>
            </div>

            <details style={{ fontSize: 12, color: '#45474D' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 500, userSelect: 'none', padding: '4px 2px' }}>
                高级：手动 MCP 配置
              </summary>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 11.5, color: '#717580' }}>适用于其他支持 MCP 的客户端</span>
                  <button
                    type="button"
                    className="con-btn"
                    onClick={() => copyText('mcp', mcpSnippet)}
                    style={{ fontSize: 11.5, padding: '3px 9px', borderRadius: 9999, color: '#3279F9' }}
                  >
                    {copiedId === 'mcp' ? <Check size={12} color="#188038" /> : <Copy size={12} />}
                    <span>{copiedId === 'mcp' ? '已复制' : '复制 JSON'}</span>
                  </button>
                </div>

                <pre
                  style={{
                    margin: 0,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: '#F8F9FC',
                    border: '1px solid rgba(33, 34, 38, 0.06)',
                    fontSize: 11.2,
                    lineHeight: 1.5,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-all',
                    fontFamily: 'var(--font-mono)',
                    color: '#121317',
                    userSelect: 'text',
                  }}
                >
                  {mcpSnippet}
                </pre>
              </div>
            </details>
          </div>
        )}
      </div>
    </div>
  );
};
