import React, { useEffect, useRef, useState } from 'react';
import {
  CircleDot,
  Eraser,
  ImagePlus,
  MousePointer2,
  Paintbrush,
  PenTool,
  Type,
} from 'lucide-react';
import { PALETTE, type RasterBrushKind } from '@syncspace/protocol';

export type ActiveTool = 'select' | 'circle' | 'pen' | 'brush' | 'eraser' | 'text';
type DrawSubTool = 'pen' | 'brush' | 'eraser';

const DRAW_SUB_MODES: Array<{ id: DrawSubTool; label: string; icon: React.ReactNode }> = [
  { id: 'pen', label: '钢笔', icon: <PenTool size={12.5} /> },
  { id: 'brush', label: '笔刷', icon: <Paintbrush size={12.5} /> },
  { id: 'eraser', label: '橡皮', icon: <Eraser size={12.5} /> },
];

const BRUSH_MODES: Array<{ id: RasterBrushKind; label: string }> = [
  { id: 'watercolor', label: '水彩' },
  { id: 'highlighter', label: '荧光' },
  { id: 'airbrush', label: '喷枪' },
  { id: 'marker', label: '马克' },
  { id: 'pencil', label: '铅笔' },
];

const QUICK_COLORS = ['blue', 'ink', 'slate', 'emerald', 'amber', 'red', 'indigo', 'violet'];

interface ToolDockProps {
  tool: ActiveTool;
  color: string;
  brushKind: RasterBrushKind;
  strokeWidth: number;
  embedded?: boolean;
  onToolChange: (tool: ActiveTool) => void;
  onColorChange: (color: string) => void;
  onBrushKindChange: (kind: RasterBrushKind) => void;
  onStrokeWidthChange: (w: number) => void;
  onImageFile: (file: File) => void;
}

/**
 * Minimal Left-Edge Floating Vertical Tool Rail (Apple Freeform / Figma rhythm).
 * Frees the entire bottom center for the always-available Unified Thinking Bar.
 */
export const ToolDock: React.FC<ToolDockProps> = ({
  tool,
  color,
  brushKind,
  strokeWidth,
  embedded,
  onToolChange,
  onColorChange,
  onBrushKindChange,
  onStrokeWidthChange,
  onImageFile,
}) => {
  const [drawPopoverOpen, setDrawPopoverOpen] = useState(false);
  const [lastDrawTool, setLastDrawTool] = useState<DrawSubTool>('brush');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);

  const isDrawTool = tool === 'pen' || tool === 'brush' || tool === 'eraser';

  useEffect(() => {
    if (tool === 'pen' || tool === 'brush' || tool === 'eraser') {
      setLastDrawTool(tool);
    } else if (tool !== 'circle') {
      setDrawPopoverOpen(false);
    }
  }, [tool]);

  useEffect(() => {
    if (!drawPopoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (dockRef.current && dockRef.current.contains(e.target as Node)) return;
      setDrawPopoverOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawPopoverOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawPopoverOpen]);

  const handleSelectSimple = (next: 'select' | 'text') => {
    onToolChange(next);
    setDrawPopoverOpen(false);
  };

  const handleSelectCircle = () => {
    if (tool === 'circle') {
      setDrawPopoverOpen((v) => !v);
    } else {
      onToolChange('circle');
      setDrawPopoverOpen(false);
    }
  };

  const handleSelectDraw = () => {
    if (isDrawTool) {
      setDrawPopoverOpen((v) => !v);
    } else {
      onToolChange(lastDrawTool);
      setDrawPopoverOpen(true);
    }
  };

  const activeColorHex = PALETTE[color]?.hex ?? '#3279F9';
  const activeDrawSubTool: DrawSubTool = isDrawTool ? tool : lastDrawTool;
  const drawSlotIcon =
    activeDrawSubTool === 'pen' ? (
      <PenTool size={16} />
    ) : activeDrawSubTool === 'eraser' ? (
      <Eraser size={16} />
    ) : (
      <Paintbrush size={16} />
    );

  const previewDotSize = Math.max(4, Math.min(18, Math.round(strokeWidth * 0.45)));

  return (
    <div
      ref={dockRef}
      data-ui-chrome="true"
      data-tool-dock="true"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: embedded ? 10 : 14,
        top: '50%',
        transform: 'translateY(-50%)',
        zIndex: 72,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      {/* Left-Edge Vertical Frosted Pill Tool Rail */}
      <div
        className="glass-island"
        style={{
          borderRadius: 9999,
          padding: 6,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
        }}
      >
        <button
          type="button"
          className="con-btn con-dock-btn"
          data-active={tool === 'select' ? 'true' : 'false'}
          onClick={() => handleSelectSimple('select')}
          title="选择与拖拽 (V · Shift+拖框选 · 按住空格拖动画布)"
        >
          <MousePointer2 size={16} />
        </button>

        <button
          type="button"
          className="con-btn con-dock-btn"
          data-active={tool === 'circle' ? 'true' : 'false'}
          onClick={handleSelectCircle}
          title="圈选聚焦：圈住任何区域让 AI 立刻聚焦解释 (C · 再次点击选色)"
        >
          <CircleDot size={16} />
        </button>

        <button
          type="button"
          className="con-btn con-dock-btn"
          data-active={isDrawTool ? 'true' : 'false'}
          onClick={handleSelectDraw}
          title="绘制工具：矢量钢笔 (P) · 位图笔刷 (B) · 橡皮擦 (E)"
          style={{ position: 'relative' }}
        >
          {drawSlotIcon}
          {activeDrawSubTool !== 'eraser' && (
            <span
              style={{
                position: 'absolute',
                right: 5,
                bottom: 5,
                width: 5.5,
                height: 5.5,
                borderRadius: 999,
                background: activeColorHex,
                boxShadow: isDrawTool ? '0 0 0 1.5px #121317' : '0 0 0 1.5px #FFFFFF',
              }}
            />
          )}
        </button>

        <button
          type="button"
          className="con-btn con-dock-btn"
          data-active={tool === 'text' ? 'true' : 'false'}
          onClick={() => handleSelectSimple('text')}
          title="随手写字 (T · 或双击画布任意处)"
        >
          <Type size={16} />
        </button>

        <div style={{ width: 18, height: 1, background: 'rgba(0, 0, 0, 0.08)', margin: '2px 0' }} />

        <button
          type="button"
          className="con-btn con-dock-btn"
          onClick={() => fileRef.current?.click()}
          title="插入图片或截图 (也可直接 ⌘V 粘贴)"
        >
          <ImagePlus size={16} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImageFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {/* Right-Anchored Draw & Pigment Popover */}
      {drawPopoverOpen && (isDrawTool || tool === 'circle') && (
        <div
          className="glass-panel popover-enter"
          style={{
            borderRadius: 20,
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 11,
            transformOrigin: 'left center',
            minWidth: isDrawTool ? 292 : 228,
          }}
        >
          {isDrawTool && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 3,
                padding: 3,
                borderRadius: 9999,
                background: '#EFF2F7',
              }}
            >
              {DRAW_SUB_MODES.map((m) => {
                const active = tool === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="con-btn"
                    onClick={() => {
                      setLastDrawTool(m.id);
                      onToolChange(m.id);
                    }}
                    style={{
                      padding: '5px 8px',
                      borderRadius: 9999,
                      fontSize: 12,
                      fontWeight: active ? 600 : 400,
                      background: active ? '#FFFFFF' : 'transparent',
                      color: active ? '#121317' : '#45474D',
                      boxShadow: active ? 'var(--shadow-sm)' : 'none',
                    }}
                  >
                    {m.icon}
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {tool === 'brush' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
              {BRUSH_MODES.map((m) => {
                const active = brushKind === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="con-btn"
                    onClick={() => onBrushKindChange(m.id)}
                    style={{
                      flex: 1,
                      fontSize: 11.5,
                      padding: '4.5px 7px',
                      borderRadius: 9999,
                      background: active ? '#121317' : '#F8F9FC',
                      color: active ? '#FFFFFF' : '#45474D',
                      border: active ? '1px solid transparent' : '1px solid rgba(33, 34, 38, 0.06)',
                    }}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            {tool !== 'eraser' && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {QUICK_COLORS.map((c) => {
                    const hex = PALETTE[c].hex;
                    const active = color === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => onColorChange(c)}
                        title={c}
                        className="con-swatch-dot"
                        data-active={active ? 'true' : 'false'}
                        style={{
                          background: hex,
                          boxShadow: active
                            ? `0 0 0 2px #FFFFFF, 0 0 0 3.5px ${hex}`
                            : 'inset 0 0 0 1px rgba(0, 0, 0, 0.10)',
                        }}
                      />
                    );
                  })}
                </div>
                {tool !== 'circle' && (
                  <div style={{ width: 1, height: 16, background: 'rgba(0, 0, 0, 0.08)' }} />
                )}
              </>
            )}

            {tool !== 'circle' && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flex: tool === 'eraser' ? 1 : undefined,
                  justifyContent: tool === 'eraser' ? 'space-between' : 'flex-end',
                }}
              >
                <span
                  style={{
                    width: 20,
                    height: 20,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <span
                    style={{
                      width: previewDotSize,
                      height: previewDotSize,
                      borderRadius: 999,
                      background: tool === 'eraser' ? '#717580' : activeColorHex,
                      opacity: tool === 'eraser' ? 0.55 : 0.9,
                    }}
                  />
                </span>
                <input
                  type="range"
                  aria-label="画笔粗细"
                  min={2}
                  max={42}
                  value={strokeWidth}
                  onChange={(e) => onStrokeWidthChange(Number(e.target.value))}
                  style={{ width: tool === 'eraser' ? 180 : 72, accentColor: '#121317' }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
