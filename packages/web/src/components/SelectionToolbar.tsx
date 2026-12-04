import React, { useLayoutEffect, useRef, useState } from 'react';
import { Copy, Lock, Sparkles, Trash2, Unlock } from 'lucide-react';
import { PALETTE } from '@syncspace/protocol';

export interface SelectionToolbarProps {
  x: number;
  y: number;
  selectedCount: number;
  lockedByHuman: boolean;
  activeColor?: string;
  onAiExplain: () => void;
  onColorChange: (color: string) => void;
  onToggleLock: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const SWATCH_COLORS = ['ink', 'slate', 'blue', 'emerald', 'amber', 'red'] as const;

export const SelectionToolbar: React.FC<SelectionToolbarProps> = ({
  x,
  y,
  selectedCount,
  lockedByHuman,
  activeColor,
  onAiExplain,
  onColorChange,
  onToggleLock,
  onDuplicate,
  onDelete,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 460, h: 40 });

  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setSize((prev) =>
        Math.abs(prev.w - rect.width) < 1 && Math.abs(prev.h - rect.height) < 1
          ? prev
          : { w: rect.width, h: rect.height }
      );
    }
  }, [selectedCount, lockedByHuman]);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

  const halfW = size.w / 2;
  const clampedX = Math.max(halfW + 12, Math.min(vw - halfW - 12, x));
  const clampedY = Math.max(size.h + 58, Math.min(vh - 12, y));

  const normalizedActiveColor = activeColor?.trim().replace(/^#/, '').toLowerCase();

  return (
    <div
      ref={barRef}
      data-ui-chrome="true"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: clampedX,
        top: clampedY,
        transform: 'translate(-50%, -100%)',
        zIndex: 75,
      }}
    >
      <div
        className="glass-panel popover-enter"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          padding: '4px 7px',
          borderRadius: 9999,
          whiteSpace: 'nowrap',
          transformOrigin: 'bottom center',
        }}
      >
        {selectedCount > 1 && (
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: '#45474D',
              background: '#F0F1F5',
              padding: '2px 7px',
              borderRadius: 9999,
              marginRight: 2,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {selectedCount}
          </span>
        )}

        <button
          type="button"
          className="con-btn"
          onClick={onAiExplain}
          style={{
            padding: '5px 9px',
            borderRadius: 9999,
            fontSize: 12.5,
            fontWeight: 500,
            color: '#1A5FD1',
          }}
        >
          <Sparkles size={13.5} color="#3279F9" />
          <span>聚焦解释</span>
        </button>

        <div style={{ width: 1, height: 16, background: 'rgba(33, 34, 38, 0.09)', margin: '0 3px' }} />

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '0 3px' }}>
          {SWATCH_COLORS.map((name) => {
            const hex = PALETTE[name].hex;
            const isActive = normalizedActiveColor === name;
            return (
              <button
                key={name}
                type="button"
                className="con-swatch-dot"
                title={name}
                aria-label={`颜色 ${name}`}
                data-active={isActive ? 'true' : 'false'}
                onClick={() => onColorChange(name)}
                style={{
                  width: 15,
                  height: 15,
                  background: hex,
                  boxShadow: isActive
                    ? `0 0 0 2px #FFFFFF, 0 0 0 3.5px ${hex}`
                    : 'inset 0 0 0 1px rgba(0, 0, 0, 0.12)',
                }}
              />
            );
          })}
        </div>

        <div style={{ width: 1, height: 16, background: 'rgba(33, 34, 38, 0.09)', margin: '0 3px' }} />

        <button
          type="button"
          className="con-btn"
          data-active={lockedByHuman ? 'true' : 'false'}
          onClick={onToggleLock}
          style={{
            padding: '5px 9px',
            borderRadius: 9999,
            fontSize: 12.5,
            fontWeight: 500,
            color: lockedByHuman ? '#1A5FD1' : '#45474D',
          }}
        >
          {lockedByHuman ? <Lock size={13.5} /> : <Unlock size={13.5} />}
          <span>{lockedByHuman ? '已锁定' : '锁定防改'}</span>
        </button>

        <button
          type="button"
          className="con-btn"
          onClick={onDuplicate}
          style={{
            padding: '5px 9px',
            borderRadius: 9999,
            fontSize: 12.5,
            fontWeight: 500,
            color: '#45474D',
          }}
        >
          <Copy size={13.5} />
          <span>复制</span>
        </button>

        <button
          type="button"
          className="con-btn"
          onClick={onDelete}
          style={{
            padding: '5px 9px',
            borderRadius: 9999,
            fontSize: 12.5,
            fontWeight: 500,
            color: '#D93025',
          }}
        >
          <Trash2 size={13.5} color="#D93025" />
          <span>删除</span>
        </button>
      </div>
    </div>
  );
};
