import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type {
  AIStatusPhase,
  HostConnectionStatus,
  LocalModelCatalog,
  LocalModelFamily,
  ModelEffort,
  ProviderConfig,
} from '@syncspace/protocol';
import type { SanitizedConfig } from '../hooks/useBoardSocket';

const EFFORT_META: Record<
  ModelEffort,
  { label: string; short: string; desc: string }
> = {
  off: {
    label: '极速',
    short: '极速',
    desc: '最少思考，极快直出',
  },
  low: {
    label: '轻量',
    short: '轻量',
    desc: '快速响应，轻度推理',
  },
  medium: {
    label: '均衡',
    short: '均衡',
    desc: '速度与深度兼顾（推荐）',
  },
  high: {
    label: '深度',
    short: '深度',
    desc: '更深入的分析与展开',
  },
  xhigh: {
    label: '极深',
    short: '极深',
    desc: 'Extra High 极限推理预算',
  },
};

const GROUP_LABELS: Record<LocalModelFamily['providerGroup'], string> = {
  google: 'Google Gemini',
  claude: 'Anthropic Claude',
  orchestrator: '多模型协同',
  other: '其他模型',
};

interface ThinkingBarProps {
  inputRef: React.RefObject<HTMLInputElement | null>;
  aiPhase: AIStatusPhase;
  config: SanitizedConfig;
  localModels: LocalModelCatalog | null;
  hostStatus: HostConnectionStatus;
  selectedCount: number;
  selectedLabel?: string | null;
  embedded?: boolean;
  onClearSelection: () => void;
  onSelectModelAndEffort: (partial: Partial<ProviderConfig>) => Promise<void>;
  onRefreshModels: () => Promise<unknown>;
  onOpenAdvancedSettings: () => void;
  onSubmit: (text: string) => void;
  onStopAi: () => void;
}

/**
 * Always-available, Antigravity-native bottom spatial thinking composer.
 * Unifies instant prompting, mid-flight hot-steering, and a single clean
 * Model + Thinking Strength picker directly on the canvas (zero provider clutter).
 */
export const ThinkingBar: React.FC<ThinkingBarProps> = ({
  inputRef,
  aiPhase,
  config,
  localModels,
  hostStatus,
  selectedCount,
  selectedLabel,
  embedded,
  onClearSelection,
  onSelectModelAndEffort,
  onRefreshModels,
  onOpenAdvancedSettings,
  onSubmit,
  onStopAi,
}) => {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);

  const isStreaming =
    aiPhase === 'thinking' ||
    aiPhase === 'drawing' ||
    aiPhase === 'replanning' ||
    aiPhase === 'reviewing' ||
    aiPhase === 'archiving';

  const effort: ModelEffort = config.effort ?? 'medium';

  // Close model popover on outside click or Escape
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: PointerEvent) => {
      if (barRef.current && barRef.current.contains(e.target as Node)) return;
      setPickerOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen]);

  const families = useMemo(() => localModels?.families ?? [], [localModels]);

  const activeFamily = useMemo(() => {
    if (config.provider !== 'host') return null;
    const target = (config.model || '').toLowerCase();
    return (
      families.find(
        (f) =>
          f.id.toLowerCase() === target ||
          f.defaultSlug.toLowerCase() === target ||
          Object.values(f.slugsByEffort).some((s) => s?.toLowerCase() === target)
      ) ??
      families[0] ??
      null
    );
  }, [config.model, config.provider, families]);

  const groupedFamilies = useMemo(() => {
    const groups: Array<{ key: LocalModelFamily['providerGroup']; items: LocalModelFamily[] }> = [];
    const order: LocalModelFamily['providerGroup'][] = ['google', 'claude', 'orchestrator', 'other'];
    for (const g of order) {
      const items = families.filter((f) => f.providerGroup === g);
      if (items.length > 0) groups.push({ key: g, items });
    }
    return groups;
  }, [families]);

  const availableEfforts: ModelEffort[] = useMemo(() => {
    if (config.provider === 'host') {
      if (activeFamily) return activeFamily.efforts;
      return ['low', 'medium', 'high', 'xhigh'];
    }
    if (config.provider === 'demo') return ['low', 'medium', 'high'];
    return ['off', 'low', 'medium', 'high'];
  }, [activeFamily, config.provider]);

  const effectiveEffort: ModelEffort = useMemo(() => {
    if (availableEfforts.length === 0) return effort;
    if (availableEfforts.includes(effort)) return effort;
    if (effort === 'off' && availableEfforts.includes('low')) return 'low';
    if (effort === 'xhigh' && availableEfforts.includes('high')) return 'high';
    return availableEfforts.includes('medium') ? 'medium' : availableEfforts[0];
  }, [availableEfforts, effort]);

  const modelPillName = useMemo(() => {
    if (config.provider === 'host') {
      return activeFamily?.label || config.model || 'Gemini 4 Hydrogen';
    }
    if (config.provider === 'demo') return '离线演示';
    return config.model || config.provider;
  }, [activeFamily, config.model, config.provider]);

  const effMeta = EFFORT_META[effectiveEffort] ?? EFFORT_META.medium;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = value.trim();
    if (!clean) return;
    onSubmit(clean);
    setValue('');
    setPickerOpen(false);
  };

  const handleSelectFamily = async (fam: LocalModelFamily) => {
    let nextEffort = effectiveEffort;
    if (fam.efforts.length > 0 && !fam.efforts.includes(nextEffort)) {
      nextEffort = fam.efforts.includes('medium') ? 'medium' : fam.efforts[0];
    }
    await onSelectModelAndEffort({
      provider: 'host',
      model: fam.id,
      effort: nextEffort,
    });
  };

  const handleSelectEffort = async (nextEffort: ModelEffort) => {
    await onSelectModelAndEffort({ effort: nextEffort });
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshModels();
    } finally {
      setRefreshing(false);
    }
  };

  const placeholder = isStreaming
    ? 'AI 正在实时落笔… 随时输入新想法立即顺势调整'
    : selectedCount > 1
    ? `针对选中的 ${selectedCount} 项追问或细化…`
    : selectedLabel
    ? `围绕「${selectedLabel}」展开、追问或修改…`
    : '输入任何想法，或双击画布任意处直接写字…';

  return (
    <div
      ref={barRef}
      data-ui-chrome="true"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: '50%',
        bottom: embedded ? 12 : 16,
        transform: 'translateX(-50%)',
        width: 'min(640px, calc(100vw - 148px))',
        minWidth: 'min(340px, calc(100vw - 24px))',
        zIndex: 82,
      }}
    >
      {/* Unified Model & Thinking Strength Popover */}
      {pickerOpen && (
        <div
          className="glass-panel popover-enter"
          style={{
            position: 'absolute',
            right: 0,
            bottom: 'calc(100% + 12px)',
            width: 'min(352px, calc(100vw - 28px))',
            maxHeight: 'min(460px, calc(100vh - 130px))',
            borderRadius: 20,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            transformOrigin: 'bottom right',
          }}
        >
          {/* Popover Header */}
          <div
            style={{
              padding: '12px 16px 10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottom: '1px solid rgba(33, 34, 38, 0.06)',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: hostStatus.agyAvailable ? '#188038' : '#717580',
                  boxShadow: hostStatus.agyAvailable
                    ? '0 0 0 3px rgba(24, 128, 56, 0.14)'
                    : 'none',
                }}
              />
              <span style={{ fontSize: 12.5, fontWeight: 600, color: '#121317', letterSpacing: 0 }}>
                模型与思考强度
              </span>
            </div>

            <button
              type="button"
              className="con-btn"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              title="刷新本地账号可用模型列表"
              style={{ padding: '4px 9px', borderRadius: 9999, fontSize: 11.5, color: '#45474D' }}
            >
              <RefreshCw size={12} className={refreshing ? 'con-spin' : undefined} />
              <span>刷新</span>
            </button>
          </div>

          {/* Model Families List */}
          <div
            data-scrollable="true"
            style={{
              overflowY: 'auto',
              padding: '8px 8px 6px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              flex: 1,
            }}
          >
            {groupedFamilies.map((group) => (
              <div key={group.key} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    color: '#717580',
                    padding: '2px 9px 3px',
                    letterSpacing: '0.02em',
                    textTransform: 'uppercase',
                  }}
                >
                  {GROUP_LABELS[group.key]}
                </div>

                {group.items.map((fam) => {
                  const isSelected =
                    config.provider === 'host' && activeFamily?.id === fam.id;
                  return (
                    <button
                      key={fam.id}
                      type="button"
                      className="con-btn"
                      onClick={() => void handleSelectFamily(fam)}
                      style={{
                        width: '100%',
                        justifyContent: 'space-between',
                        padding: '7.5px 10px',
                        borderRadius: 10,
                        background: isSelected ? '#F3F7FF' : 'transparent',
                        color: isSelected ? '#1A5FD1' : '#121317',
                        fontWeight: isSelected ? 600 : 400,
                        fontSize: 13,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {fam.label}
                        </span>
                        {fam.badge && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 600,
                              padding: '1.5px 7px',
                              borderRadius: 9999,
                              background: isSelected
                                ? 'rgba(50, 121, 249, 0.14)'
                                : '#EFF2F7',
                              color: isSelected ? '#1A5FD1' : '#45474D',
                              flexShrink: 0,
                            }}
                          >
                            {fam.badge}
                          </span>
                        )}
                      </span>
                      {isSelected && <Check size={14} color="#3279F9" style={{ flexShrink: 0 }} />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Thinking Effort Segmented Control */}
          <div
            style={{
              padding: '10px 14px 12px',
              borderTop: '1px solid rgba(33, 34, 38, 0.06)',
              background: '#F8F9FC',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11.5, fontWeight: 600, color: '#121317' }}>思考强度</span>
              <span style={{ fontSize: 11, color: '#45474D' }}>
                {availableEfforts.length === 0 ? '自动协同调度' : effMeta.desc}
              </span>
            </div>

            {availableEfforts.length > 0 ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${availableEfforts.length}, 1fr)`,
                  gap: 3,
                  padding: 3,
                  borderRadius: 9999,
                  background: '#EFF2F7',
                }}
              >
                {availableEfforts.map((tier) => {
                  const active = effectiveEffort === tier;
                  const meta = EFFORT_META[tier];
                  return (
                    <button
                      key={tier}
                      type="button"
                      className="con-btn"
                      onClick={() => void handleSelectEffort(tier)}
                      style={{
                        padding: '5px 4px',
                        borderRadius: 9999,
                        fontSize: 12,
                        fontWeight: active ? 600 : 400,
                        background: active ? '#121317' : 'transparent',
                        color: active ? '#FFFFFF' : '#45474D',
                        boxShadow: active ? 'var(--shadow-sm)' : 'none',
                      }}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                style={{
                  fontSize: 11.5,
                  color: '#45474D',
                  padding: '7px 11px',
                  borderRadius: 12,
                  background: '#FFFFFF',
                  border: '1px solid rgba(33, 34, 38, 0.06)',
                }}
              >
                Orchestrator 自动配合规划模型与极速执行模型，无需手动调档。
              </div>
            )}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: 2,
              }}
            >
              <span style={{ fontSize: 11, color: '#717580' }}>
                {config.provider === 'host'
                  ? hostStatus.agyAvailable
                    ? '已直连本地 Antigravity 账号 · 实时流式'
                    : '本地客户端协同通道'
                  : `当前使用自定义引擎 (${config.provider})`}
              </span>
              <button
                type="button"
                className="con-btn"
                onClick={() => {
                  setPickerOpen(false);
                  onOpenAdvancedSettings();
                }}
                style={{
                  padding: '3px 9px',
                  borderRadius: 9999,
                  fontSize: 11,
                  color: '#3279F9',
                  fontWeight: 500,
                }}
              >
                <SlidersHorizontal size={11} />
                <span>高级设置</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Docked Antigravity Pill Composer + Subtle Diffused Aura */}
      <div className="con-aura-wrap">
        <div
          className="con-aura-glow"
          style={{
            opacity: isStreaming ? 0.52 : focused ? 0.22 : 0.06,
          }}
        />
        <form
          onSubmit={handleSubmit}
          className="glass-panel"
          style={{
            borderRadius: 9999,
            padding: '7px 8px 7px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: 9,
            background: 'rgba(255, 255, 255, 0.95)',
            border: isStreaming
              ? '1.5px solid rgba(50, 121, 249, 0.35)'
              : '1px solid rgba(33, 34, 38, 0.09)',
            boxShadow: isStreaming
              ? '0 12px 32px rgba(18, 19, 23, 0.10), 0 0 0 3px rgba(50, 121, 249, 0.08)'
              : 'var(--shadow-popover)',
            transition: 'border-color 180ms ease, box-shadow 220ms var(--ease-out)',
          }}
        >
          {isStreaming ? (
            <span className="con-gpt-orb" style={{ marginLeft: 0 }} aria-hidden="true" />
          ) : (
            <span className="con-status-dot" data-active="false" />
          )}

          {/* Selected Context Pill Chip */}
          {selectedCount > 0 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '3.5px 10px',
                borderRadius: 9999,
                background: '#F3F7FF',
                border: '1px solid rgba(50, 121, 249, 0.20)',
                color: '#1A5FD1',
                fontSize: 11.5,
                fontWeight: 600,
                flexShrink: 0,
                maxWidth: 132,
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {selectedCount > 1 ? `已选 ${selectedCount} 项` : selectedLabel || '已选 1 项'}
              </span>
              <button
                type="button"
                onClick={onClearSelection}
                aria-label="取消选中"
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: '#1A5FD1',
                  padding: 0,
                  display: 'inline-flex',
                  cursor: 'pointer',
                }}
              >
                <X size={11} />
              </button>
            </span>
          )}

          {/* Primary Input */}
          <input
            ref={inputRef}
            value={value}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setPickerOpen(false);
                (e.target as HTMLInputElement).blur();
              }
            }}
            placeholder={placeholder}
            style={{
              flex: 1,
              minWidth: 100,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 14,
              fontWeight: 400,
              color: '#121317',
              fontFamily: 'inherit',
              padding: '5px 0',
            }}
          />

          {/* Unified Model + Thinking Strength Pill */}
          <button
            type="button"
            className="con-btn"
            onClick={() => setPickerOpen((v) => !v)}
            title="切换模型与思考强度"
            style={{
              height: 32,
              padding: '0 10px 0 11px',
              borderRadius: 9999,
              background: pickerOpen ? '#F0F1F5' : '#F8F9FC',
              border: '1px solid rgba(33, 34, 38, 0.06)',
              color: '#121317',
              fontSize: 12,
              fontWeight: 500,
              gap: 5,
              flexShrink: 0,
              maxWidth: 224,
            }}
          >
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 136,
              }}
            >
              {modelPillName}
            </span>
            {availableEfforts.length > 0 && (
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  padding: '1.5px 7px',
                  borderRadius: 9999,
                  background: '#EFF2F7',
                  color: '#45474D',
                  flexShrink: 0,
                }}
              >
                {effMeta.short}
              </span>
            )}
            <ChevronDown
              size={12.5}
              color="#717580"
              style={{
                flexShrink: 0,
                transform: pickerOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: 'transform 160ms var(--ease-out)',
              }}
            />
          </button>

          {/* Stop or Send / Hot-Inject Circular Obsidian Pill */}
          {isStreaming && !value.trim() ? (
            <button
              type="button"
              className="con-btn"
              onClick={onStopAi}
              title="停止 AI 实时绘制"
              style={{
                width: 34,
                height: 34,
                borderRadius: 9999,
                padding: 0,
                background: '#FEF4F3',
                border: '1px solid rgba(217, 48, 37, 0.16)',
                color: '#D93025',
                flexShrink: 0,
              }}
            >
              <Square size={11.5} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              className="con-btn"
              disabled={!value.trim()}
              title={isStreaming ? '中途热注入：保留已画内容并立即调整' : '发送 (Enter)'}
              style={{
                width: 34,
                height: 34,
                borderRadius: 9999,
                padding: 0,
                flexShrink: 0,
                background: value.trim() ? '#121317' : '#EFF2F7',
                color: value.trim() ? '#FFFFFF' : '#717580',
              }}
            >
              {isStreaming && value.trim() ? <Sparkles size={14.5} /> : <ArrowUp size={15.5} />}
            </button>
          )}
        </form>
      </div>
    </div>
  );
};
