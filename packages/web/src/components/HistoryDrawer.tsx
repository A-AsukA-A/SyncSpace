import React, { useState } from 'react';
import { ArrowDownToLine, Camera, Clock, Layers, RotateCcw, X } from 'lucide-react';
import { resolveColor, type BoardElement, type HistoryCard } from '@syncspace/protocol';

const HistoryMiniPreview: React.FC<{ elements: BoardElement[] }> = ({ elements }) => {
  const spatial = elements.filter((e) => e.type !== 'connector' && e.type !== 'raster');
  if (spatial.length === 0) {
    return (
        <div
          style={{
            height: 82,
            borderRadius: 12,
            background: '#F8F9FC',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 11.5,
            color: '#717580',
          }}
        >
        空白快照
      </div>
    );
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of spatial) {
    if (el.x < minX) minX = el.x;
    if (el.y < minY) minY = el.y;
    if (el.x + el.w > maxX) maxX = el.x + el.w;
    if (el.y + el.h > maxY) maxY = el.y + el.h;
  }
  const pad = 36;
  const vbW = Math.max(240, maxX - minX + pad * 2);
  const vbH = Math.max(140, maxY - minY + pad * 2);

  return (
      <div
        style={{
          height: 86,
          borderRadius: 12,
          background: '#FFFFFF',
          border: '1px solid rgba(33, 34, 38, 0.06)',
          overflow: 'hidden',
        }}
      >
      <svg
        width="100%"
        height="100%"
        viewBox={`${minX - pad} ${minY - pad} ${vbW} ${vbH}`}
        preserveAspectRatio="xMidYMid meet"
      >
        {spatial.map((el) => {
          const c = resolveColor(el.color, 'slate');
          if (el.type === 'ellipse' || (el.type === 'annotation' && el.kind === 'circle')) {
            return (
              <ellipse
                key={el.id}
                cx={el.x + el.w / 2}
                cy={el.y + el.h / 2}
                rx={el.w / 2}
                ry={el.h / 2}
                fill={el.type === 'annotation' ? 'none' : c.softBg}
                stroke={c.hex}
                strokeWidth={el.type === 'annotation' ? 5 : 3.5}
              />
            );
          }
          if (el.type === 'step') {
            return (
              <rect
                key={el.id}
                x={el.x}
                y={el.y}
                width={Math.max(36, el.w)}
                height={Math.max(20, el.h)}
                rx={6}
                fill="#FFFFFF"
                stroke="#D2D2D7"
                strokeWidth={2.5}
              />
            );
          }
          if (el.type === 'formula') {
            return (
              <rect
                key={el.id}
                x={el.x}
                y={el.y}
                width={Math.max(36, el.w)}
                height={Math.max(20, el.h)}
                rx={10}
                fill="#F8F9FC"
                stroke="#717580"
                strokeWidth={2}
                strokeDasharray="6 4"
              />
            );
          }
          return (
            <rect
              key={el.id}
              x={el.x}
              y={el.y}
              width={Math.max(36, el.w)}
              height={Math.max(20, el.h)}
              rx={12}
              fill={
                el.type === 'frame'
                  ? '#F8F9FC'
                  : el.type === 'svg' || el.type === 'widget'
                  ? '#FFFFFF'
                  : c.softBg
              }
              stroke={c.hex}
              strokeWidth={3}
              opacity={0.88}
            />
          );
        })}
      </svg>
    </div>
  );
};

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 15) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
}

interface HistoryDrawerProps {
  open: boolean;
  history: HistoryCard[];
  embedded?: boolean;
  onClose: () => void;
  onManualSnap: (title: string) => void;
  onRestore: (cardId: string) => void;
  onPull: (cardId: string) => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  history,
  embedded,
  onClose,
  onManualSnap,
  onRestore,
  onPull,
}) => {
  const [snapTitle, setSnapTitle] = useState('');

  return (
    <aside
      data-ui-chrome="true"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="history-drawer glass-panel"
      data-open={open ? 'true' : 'false'}
      style={{
        top: embedded ? 50 : 58,
        right: embedded ? 12 : 16,
        bottom: embedded ? 66 : 76,
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '14px 16px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid rgba(33, 34, 38, 0.06)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Clock size={15} color="#45474D" />
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600, letterSpacing: 0, color: '#121317' }}>
              语义历史
            </div>
            <div style={{ fontSize: 11, color: '#717580' }}>阶段里程碑与局部归档卡片</div>
          </div>
        </div>
        <button type="button" className="con-btn" onClick={onClose} style={{ padding: 6, borderRadius: 9999 }}>
          <X size={15} color="#45474D" />
        </button>
      </div>

      {/* Quick Manual Snapshot Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onManualSnap(
            snapTitle.trim() ||
              `快照 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
          );
          setSnapTitle('');
        }}
        style={{
          padding: '10px 14px',
          display: 'flex',
          gap: 6,
          borderBottom: '1px solid rgba(33, 34, 38, 0.055)',
        }}
      >
        <input
          value={snapTitle}
          onChange={(e) => setSnapTitle(e.target.value)}
          placeholder="手动记一笔快照标题..."
          className="con-input"
          style={{ flex: 1, padding: '7px 12px', fontSize: 12.5, borderRadius: 9999 }}
        />
        <button
          type="submit"
          className="con-btn con-pill-secondary"
          style={{
            fontSize: 12,
            padding: '7px 12px',
            flexShrink: 0,
          }}
        >
          <Camera size={13} />
          定格
        </button>
      </form>

      {/* Cards Feed */}
      <div
        data-scrollable="true"
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 14px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {history.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              padding: '44px 16px',
              color: '#717580',
              fontSize: 13,
              lineHeight: 1.6,
            }}
          >
            <Clock size={22} color="#717580" style={{ marginBottom: 8, opacity: 0.6 }} />
            <div>还没有历史卡片</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              思考推进时 AI 会自动归档成果，也可右键任意元素选择「归档到历史」。
            </div>
          </div>
        ) : (
          history.map((card) => (
            <div
              key={card.id}
              style={{
                borderRadius: 16,
                background: '#FFFFFF',
                border: '1px solid rgba(33, 34, 38, 0.075)',
                padding: 12,
                boxShadow: 'var(--shadow-sm)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2.5px 8px',
                    borderRadius: 9999,
                    fontSize: 10.5,
                    fontWeight: 600,
                    background: card.kind === 'snippet' ? '#EFF2F7' : '#F3F7FF',
                    color: card.kind === 'snippet' ? '#45474D' : '#1A5FD1',
                  }}
                >
                  <Layers size={10} />
                  {card.kind === 'snippet' ? '局部归档' : card.author === 'ai' ? 'AI 里程碑' : '手动快照'}
                </span>
                <span style={{ fontSize: 11, color: '#717580', fontVariantNumeric: 'tabular-nums' }}>
                  {formatRelativeTime(card.createdAt)} · {card.elementCount} 项
                </span>
              </div>

              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: '#121317', letterSpacing: 0 }}>
                  {card.title}
                </div>
                {card.summary && (
                  <div style={{ fontSize: 12, color: '#45474D', marginTop: 2, lineHeight: 1.45 }}>
                    {card.summary}
                  </div>
                )}
              </div>

              <HistoryMiniPreview elements={card.elements} />

              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="con-btn con-pill-secondary"
                  onClick={() => onPull(card.id)}
                  style={{
                    flex: 1,
                    fontSize: 12,
                    padding: '6.5px 10px',
                  }}
                >
                  <ArrowDownToLine size={13} />
                  拖回画板
                </button>
                <button
                  type="button"
                  className="con-btn"
                  onClick={() => onRestore(card.id)}
                  style={{
                    background: '#F3F7FF',
                    color: '#1A5FD1',
                    borderRadius: 9999,
                    fontSize: 12,
                    padding: '6.5px 12px',
                  }}
                >
                  <RotateCcw size={13} />
                  整板恢复
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
