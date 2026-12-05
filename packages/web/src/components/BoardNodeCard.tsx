import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Check, FileText, Lock, Maximize2, RotateCcw, Trash2 } from 'lucide-react';
import { resolveColor, type BoardElement, type WidgetInteractiveState } from '@syncspace/protocol';
import { InlineRichText, MarkdownView } from '../utils/markdown';
import { MathFormula } from '../utils/math-render';
import { sanitizeSvgMarkup } from '../utils/svg-sanitize';
import { WidgetRenderer } from './WidgetRenderer';

interface BoardNodeCardProps {
  element: BoardElement;
  boardId: string;
  apiBase?: string;
  zoom: number;
  selected: boolean;
  lockedByHuman: boolean;
  freshAi: boolean;
  isStreamingTarget?: boolean;
  interactive: boolean;
  activeDragDelta?: { dx: number; dy: number } | null;
  onNodePointerDown: (el: BoardElement, e: React.PointerEvent<HTMLElement>) => void;
  onLockStart: (id: string) => void;
  onLockEnd: (id: string) => void;
  onResizeCommit: (el: BoardElement, nextW: number, nextH: number) => void;
  onTextCommit: (el: BoardElement, nextText: string) => void;
  onDelete: (id: string) => void;
  onRetryImage?: (id: string) => void;
  onInspectMedia?: (el: BoardElement) => void;
  onEditingChange?: (id: string, editing: boolean) => void;
  onWidgetStateCommit?: (el: BoardElement, nextState: WidgetInteractiveState) => void;
}

const LockPill: React.FC<{ floating?: boolean }> = ({ floating }) => (
  <span
    title="已锁定防改"
    aria-label="已锁定防改"
    style={{
      ...(floating
        ? {
            position: 'absolute',
            top: -8,
            right: -8,
            zIndex: 4,
          }
        : {}),
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 20,
      height: 20,
      borderRadius: 9999,
      background: 'rgba(255, 255, 255, 0.94)',
      border: '1px solid rgba(50, 121, 249, 0.28)',
      boxShadow: 'var(--shadow-sm)',
      color: '#3279F9',
      pointerEvents: 'none',
      flexShrink: 0,
    }}
  >
    <Lock size={10.5} />
  </span>
);

export const BoardNodeCard: React.FC<BoardNodeCardProps> = ({
  element,
  boardId,
  apiBase = '',
  zoom,
  selected,
  lockedByHuman,
  freshAi,
  isStreamingTarget = false,
  interactive,
  activeDragDelta,
  onNodePointerDown,
  onLockStart,
  onLockEnd,
  onResizeCommit,
  onTextCommit,
  onDelete,
  onRetryImage,
  onInspectMedia,
  onEditingChange,
  onWidgetStateCommit,
}) => {
  const [resizeDelta, setResizeDelta] = useState<{ dw: number; dh: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [copied, setCopied] = useState(false);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [docScrollState, setDocScrollState] = useState<{ canScrollUp: boolean; canScrollDown: boolean }>({
    canScrollUp: false,
    canScrollDown: false,
  });
  const docScrollRef = useRef<HTMLDivElement | null>(null);
  const wasStreamingRef = useRef(false);
  const userScrolledDocRef = useRef(false);

  const sanitizedSvg = useMemo(() => {
    if (element.type !== 'svg') return '';
    const plotH = Math.max(88, element.h - (element.title ? 40 : 0));
    return sanitizeSvgMarkup(element.markup, Math.max(88, element.w), plotH);
  }, [element]);

  const imageSrcForReset =
    element.type === 'image'
      ? element.dataUrl || (element.blobHash ? `${apiBase}/api/blobs/${boardId}/${element.blobHash}` : '')
      : '';
  useEffect(() => {
    setNaturalDims(null);
  }, [imageSrcForReset]);

  const syncDocScrollState = useCallback(() => {
    const scroller = docScrollRef.current;
    if (!scroller) return;
    const canScrollUp = scroller.scrollTop > 4;
    const canScrollDown = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 6;
    setDocScrollState((prev) =>
      prev.canScrollUp === canScrollUp && prev.canScrollDown === canScrollDown
        ? prev
        : { canScrollUp, canScrollDown }
    );
  }, []);

  const docMarkdown = element.type === 'frame' ? element.markdown : undefined;
  const isDocElement =
    element.type === 'frame' && (element.kind === 'doc' || element.kind === 'reply');
  useEffect(() => {
    if (!isDocElement) return;
    const scroller = docScrollRef.current;
    if (!scroller) return;

    if (isStreamingTarget) {
      if (!wasStreamingRef.current) {
        wasStreamingRef.current = true;
        userScrolledDocRef.current = false;
      }
      if (!userScrolledDocRef.current) {
        const distFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        if (distFromBottom < 140) {
          scroller.scrollTop = scroller.scrollHeight;
        }
      }
    } else if (wasStreamingRef.current) {
      wasStreamingRef.current = false;
      if (!userScrolledDocRef.current && scroller.scrollTop > 0) {
        scroller.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }

    const raf = requestAnimationFrame(syncDocScrollState);
    return () => cancelAnimationFrame(raf);
  }, [docMarkdown, isStreamingTarget, isDocElement, element.h, syncDocScrollState]);

  if (
    element.type === 'connector' ||
    element.type === 'path' ||
    element.type === 'annotation' ||
    element.type === 'raster'
  ) {
    return null;
  }

  const token = resolveColor(element.color, element.type === 'frame' || element.type === 'card' ? 'slate' : 'ink');
  const x = element.x + (activeDragDelta?.dx ?? 0);
  const y = element.y + (activeDragDelta?.dy ?? 0);
  const w = Math.max(88, element.w + (resizeDelta?.dw ?? 0));
  const h = Math.max(36, element.h + (resizeDelta?.dh ?? 0));

  const handleLeftPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    // Never intercept middle/right buttons so universal panning & context menu work over any element
    if (e.button !== 0) return;
    if (!interactive || editing) return;
    e.stopPropagation();
    onNodePointerDown(element, e);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || e.button !== 0) return;
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    onLockStart(element.id);
    const startX = e.clientX;
    const startY = e.clientY;

    const handleMove = (mv: PointerEvent) => {
      setResizeDelta({
        dw: (mv.clientX - startX) / zoom,
        dh: (mv.clientY - startY) / zoom,
      });
    };
    const handleUp = (up: PointerEvent) => {
      target.removeEventListener('pointermove', handleMove);
      target.removeEventListener('pointerup', handleUp);
      target.removeEventListener('pointercancel', handleUp);
      const dw = (up.clientX - startX) / zoom;
      const dh = (up.clientY - startY) / zoom;
      setResizeDelta(null);
      onLockEnd(element.id);
      onResizeCommit(
        element,
        Math.max(160, Math.round(element.w + dw)),
        Math.max(120, Math.round(element.h + dh))
      );
    };
    target.addEventListener('pointermove', handleMove);
    target.addEventListener('pointerup', handleUp);
    target.addEventListener('pointercancel', handleUp);
  };

  const enterEdit = (e: React.MouseEvent) => {
    if (!interactive) return;
    e.stopPropagation();
    const initial =
      element.type === 'text'
        ? element.text
        : element.type === 'box' || element.type === 'ellipse'
        ? element.label
        : element.type === 'card' || element.type === 'step'
        ? element.body
        : element.type === 'formula'
        ? element.tex
        : element.type === 'frame'
        ? element.markdown ?? ''
        : '';
    if (element.type === 'svg' || element.type === 'image' || element.type === 'widget') return;
    setDraftText(initial);
    setEditing(true);
    onEditingChange?.(element.id, true);
    onLockStart(element.id);
  };

  const cancelEdit = () => {
    setEditing(false);
    onEditingChange?.(element.id, false);
    onLockEnd(element.id);
  };

  const commitEdit = () => {
    setEditing(false);
    onEditingChange?.(element.id, false);
    onLockEnd(element.id);
    onTextCommit(element, draftText);
  };

  const isDragging = Boolean(activeDragDelta);

  const isDocFrame = element.type === 'frame' && element.kind === 'doc';
  const isReplyFrame = element.type === 'frame' && element.kind === 'reply';
  const isMarkdownSheet = isDocFrame || isReplyFrame;

  const commonStyle: React.CSSProperties = {
    transform: `translate3d(${x}px, ${y}px, 0)`,
    width: element.type === 'text' ? 'max-content' : w,
    minWidth: element.type === 'text' ? 80 : element.type === 'formula' ? w : undefined,
    maxWidth:
      element.type === 'text'
        ? element.size === 'l'
          ? 860
          : 520
        : element.type === 'formula'
        ? Math.max(w, 560)
        : undefined,
    height:
      element.type === 'text' ||
      element.type === 'card' ||
      element.type === 'box' ||
      element.type === 'ellipse' ||
      element.type === 'formula' ||
      element.type === 'step'
        ? 'auto'
        : isMarkdownSheet
        ? resizeDelta
          ? h
          : 'auto'
        : h,
    minHeight:
      element.type === 'card' ||
      element.type === 'box' ||
      element.type === 'ellipse' ||
      element.type === 'step'
        ? h
        : isReplyFrame
        ? 72
        : isDocFrame
        ? 160
        : undefined,
    maxHeight:
      isMarkdownSheet && !resizeDelta
        ? isReplyFrame
          ? Math.max(h, 640)
          : Math.max(240, h)
        : undefined,
    zIndex: isDragging ? element.z + 25 : element.z,
    opacity: element.opacity,
    pointerEvents: interactive ? 'auto' : 'none',
    cursor: interactive ? (isDragging ? 'grabbing' : 'grab') : 'default',
  };

  // ---------- 1. Short Inline Text / Callout / Pill / Margin ----------
  if (element.type === 'text') {
    const fontSize = element.size === 'l' ? 34 : element.size === 's' ? 15 : 15.5;
    const isPlain = element.variant === 'plain';
    const isPill = element.variant === 'pill';
    const isMargin = element.variant === 'margin';
    const hasRich = /\$|\*\*|\*|`|\\\[|\\\(/.test(element.text);
    const marginStripe = token.name === 'ink' ? '#3279F9' : token.hex;

    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        onDoubleClick={enterEdit}
        style={{
          ...commonStyle,
          padding: isMargin
            ? '11px 15px'
            : isPlain
            ? '2px 4px'
            : isPill
            ? '6px 14px'
            : '11px 16px',
          borderRadius: isMargin ? '0 12px 12px 0' : isPill ? 9999 : 14,
          background:
            isPlain
              ? 'transparent'
              : isMargin
              ? token.name === 'ink' || token.name === 'slate'
                ? '#F6F8FB'
                : token.softBg
              : isPill
              ? token.name === 'ink'
                ? '#121317'
                : token.softBg
              : '#FFFFFF',
          border: isMargin
            ? 'none'
            : isPlain
            ? 'none'
            : isPill
            ? token.name === 'ink'
              ? '1px solid transparent'
              : `1px solid ${token.border}`
            : '1px solid rgba(33, 34, 38, 0.08)',
          borderLeft: isMargin ? `3px solid ${marginStripe}` : undefined,
          boxShadow: isPlain || isPill || isMargin ? 'none' : 'var(--shadow-node)',
          color: isMargin
            ? token.name === 'ink' || token.name === 'slate'
              ? '#373C46'
              : token.text
            : isPlain
            ? token.name === 'slate'
              ? '#525763'
              : token.name === 'ink'
              ? '#0F1115'
              : token.text
            : isPill
            ? token.name === 'ink'
              ? '#FFFFFF'
              : token.text
            : '#0F1115',
          fontFamily: element.size === 'l' ? 'var(--font-display)' : undefined,
          fontSize: isMargin ? 14 : isPill && element.size === 'm' ? 13 : fontSize,
          fontWeight: element.size === 'l' ? 700 : isPill ? 500 : 400,
          letterSpacing: element.size === 'l' ? '-0.02em' : '0',
          lineHeight:
            element.size === 'l'
              ? 1.22
              : element.size === 's'
              ? 1.6
              : isMargin
              ? 1.65
              : isPill
              ? 1.4
              : 1.65,
          textWrap: element.size === 'l' ? 'balance' : 'pretty',
        }}
      >
        {editing ? (
          <textarea
            autoFocus
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onBlur={commitEdit}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                commitEdit();
              } else if (e.key === 'Escape') {
                cancelEdit();
              }
            }}
            style={{
              width: Math.max(180, w),
              border: 'none',
              outline: 'none',
              background: 'transparent',
              font: 'inherit',
              color: 'inherit',
              resize: 'none',
            }}
            rows={2}
          />
        ) : hasRich ? (
          <div style={{ userSelect: 'text' }}>
            <InlineRichText text={element.text} streaming={isStreamingTarget} />
          </div>
        ) : (
          <div style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>
            {element.text}
            {isStreamingTarget && <span className="con-gpt-orb" aria-hidden="true" />}
          </div>
        )}
        {lockedByHuman && <LockPill floating />}
      </div>
    );
  }

  // ---------- 1B. Editorial Equation Plaque ----------
  if (element.type === 'formula') {
    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        onDoubleClick={enterEdit}
        style={{
          ...commonStyle,
          padding: '18px 24px',
          borderRadius: 18,
          background: selected ? 'rgba(50, 121, 249, 0.05)' : '#F8F9FC',
          border: '1px solid rgba(33, 34, 38, 0.065)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {editing ? (
          <input
            autoFocus
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onBlur={commitEdit}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitEdit();
              if (e.key === 'Escape') {
                cancelEdit();
              }
            }}
            style={{
              width: '100%',
              textAlign: 'center',
              border: '1px solid rgba(50, 121, 249, 0.35)',
              borderRadius: 10,
              padding: '6px 10px',
              outline: 'none',
              fontFamily: 'var(--font-mono)',
              fontSize: 13,
              color: '#121317',
              background: '#FFFFFF',
            }}
          />
        ) : (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                width: '100%',
                overflowX: 'auto',
              }}
            >
              <MathFormula tex={element.tex} display={element.display !== 'inline'} />
              {isStreamingTarget && <span className="con-gpt-orb" aria-hidden="true" />}
            </div>
            {element.caption && (
              <div
                style={{
                  fontSize: 14,
                  color: '#4B505C',
                  lineHeight: 1.6,
                  textAlign: 'center',
                  textWrap: 'pretty',
                }}
              >
                <InlineRichText text={element.caption} />
              </div>
            )}
          </>
        )}
        {lockedByHuman && <LockPill floating />}
      </div>
    );
  }

  // ---------- 1C. Antigravity Showcase SVG Figure ----------
  if (element.type === 'svg') {
    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        style={{
          ...commonStyle,
          borderRadius: 22,
          background: '#FFFFFF',
          border: '1px solid rgba(33, 34, 38, 0.075)',
          boxShadow: isStreamingTarget ? '0 8px 28px rgba(50, 121, 249, 0.10)' : 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {(element.title || isStreamingTarget) && (
          <div
            style={{
              height: 40,
              padding: '0 16px',
              background: '#F8F9FC',
              borderBottom: '1px solid rgba(33, 34, 38, 0.055)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexShrink: 0,
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                minWidth: 0,
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: '#242933',
                  letterSpacing: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                <InlineRichText text={element.title || ''} />
              </span>
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
              {isStreamingTarget && <span className="con-gpt-orb" aria-hidden="true" />}
              {lockedByHuman && <LockPill />}
              {onInspectMedia && (
                <button
                  type="button"
                  className="con-btn"
                  title="放大查看图示"
                  aria-label="放大查看图示"
                  onPointerDown={(e) => {
                    if (e.button === 0) e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspectMedia(element);
                  }}
                  style={{
                    padding: 5,
                    borderRadius: 9999,
                    color: '#45474D',
                  }}
                >
                  <Maximize2 size={13} />
                </button>
              )}
            </div>
          </div>
        )}
        {!(element.title || isStreamingTarget) && (lockedByHuman || onInspectMedia) && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              right: 8,
              zIndex: 3,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            {lockedByHuman && <LockPill />}
            {onInspectMedia && (
              <button
                type="button"
                className="con-btn"
                title="放大查看图示"
                aria-label="放大查看图示"
                onPointerDown={(e) => {
                  if (e.button === 0) e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onInspectMedia(element);
                }}
                style={{
                  width: 26,
                  height: 26,
                  padding: 0,
                  borderRadius: 9999,
                  background: 'rgba(255, 255, 255, 0.88)',
                  backdropFilter: 'blur(10px)',
                  border: '1px solid rgba(33, 34, 38, 0.08)',
                  color: '#45474D',
                }}
              >
                <Maximize2 size={12.5} />
              </button>
            )}
          </div>
        )}
        <div
          className="con-svg-stage"
          onDoubleClick={(e) => {
            if (!onInspectMedia) return;
            e.stopPropagation();
            onInspectMedia(element);
          }}
          style={{
            flex: 1,
            padding: '10px 12px',
            minHeight: 0,
            overflow: 'hidden',
          }}
          dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
        />
        {interactive && (
          <div
            onPointerDown={startResize}
            style={{
              position: 'absolute',
              right: 6,
              bottom: 6,
              width: 16,
              height: 16,
              cursor: 'nwse-resize',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: 0.35,
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10">
              <path d="M9 1L1 9M9 5L5 9" stroke="#717580" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </div>
        )}
      </div>
    );
  }

  // ---------- 1D. Declarative Interactive Widget ----------
  if (element.type === 'widget') {
    const kindBadge =
      element.widgetKind === 'plot'
        ? '参数曲线'
        : element.widgetKind === 'table'
        ? '数据表'
        : '步进推演';

    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        style={{
          ...commonStyle,
          borderRadius: 20,
          background: '#FFFFFF',
          border: '1px solid rgba(33, 34, 38, 0.08)',
          boxShadow: isStreamingTarget ? '0 8px 28px rgba(50, 121, 249, 0.10)' : 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: 40,
            padding: '0 14px',
            background: '#F8F9FC',
            borderBottom: '1px solid rgba(33, 34, 38, 0.055)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexShrink: 0,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: token.name === 'slate' || token.name === 'ink' ? '#3279F9' : token.hex,
                flexShrink: 0,
              }}
            />
            <span
              style={{
                fontSize: 13.5,
                fontWeight: 600,
                color: '#242933',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              <InlineRichText text={element.title} />
            </span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 600,
                color: '#1A5FD1',
                background: '#F3F7FF',
                border: '1px solid rgba(50, 121, 249, 0.18)',
                borderRadius: 999,
                padding: '1px 7px',
              }}
            >
              {kindBadge}
            </span>
            {lockedByHuman && <LockPill />}
          </div>
        </div>

        <WidgetRenderer
          element={element}
          interactive={interactive}
          onStateCommit={(el, nextState) => onWidgetStateCommit?.(el, nextState)}
        />

        {interactive && (
          <div
            onPointerDown={startResize}
            style={{
              position: 'absolute',
              right: 6,
              bottom: 6,
              width: 16,
              height: 16,
              cursor: 'nwse-resize',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: 0.35,
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10">
              <path d="M9 1L1 9M9 5L5 9" stroke="#717580" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </div>
        )}
      </div>
    );
  }

  // ---------- 1D. Editorial Lecture Step ----------
  if (element.type === 'step') {
    const isNeutral = token.name === 'ink' || token.name === 'slate';
    const stripeColor = isNeutral ? '#3279F9' : token.hex;
    const badgeBg =
      token.name === 'ink'
        ? '#121317'
        : token.name === 'blue'
        ? '#3279F9'
        : token.name === 'slate'
        ? '#EFF2F7'
        : token.softBg;
    const badgeColor =
      token.name === 'ink' || token.name === 'blue'
        ? '#FFFFFF'
        : token.name === 'slate'
        ? '#121317'
        : token.text;

    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        onDoubleClick={enterEdit}
        style={{
          ...commonStyle,
          padding: '14px 18px',
          border: '1px solid rgba(18, 19, 23, 0.07)',
          borderLeft: `3px solid ${stripeColor}`,
          borderRadius: 14,
          background: selected ? 'rgba(50, 121, 249, 0.05)' : '#F8FAFC',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              padding: '2.5px 9px',
              borderRadius: 9999,
              background: badgeBg,
              color: badgeColor,
              flexShrink: 0,
            }}
          >
            {element.indexLabel}
          </span>
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 16,
              fontWeight: 600,
              color: '#0F1115',
              letterSpacing: '-0.01em',
              lineHeight: 1.38,
            }}
          >
            <InlineRichText text={element.title} />
          </span>
        </div>

        {editing ? (
          <textarea
            autoFocus
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onBlur={commitEdit}
            onPointerDown={(e) => e.stopPropagation()}
            rows={3}
            style={{
              width: '100%',
              border: '1px solid rgba(50, 121, 249, 0.35)',
              borderRadius: 10,
              padding: 7,
              outline: 'none',
              fontFamily: 'inherit',
              fontSize: 14.5,
              lineHeight: 1.68,
              color: '#0F1115',
              background: '#FFFFFF',
            }}
          />
        ) : (
          <MarkdownView content={element.body} streaming={isStreamingTarget} compact />
        )}
        {lockedByHuman && <LockPill floating />}
      </div>
    );
  }

  // ---------- 2. Sculptural Product Nodes (Box & Ellipse) ----------
  if (element.type === 'box' || element.type === 'ellipse') {
    const isSolid = element.fillStyle === 'solid';
    const isNone = element.fillStyle === 'none';
    const showAccentDot = !isSolid && !isNone && token.name !== 'ink' && token.name !== 'slate';

    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        onDoubleClick={enterEdit}
        style={{
          ...commonStyle,
          borderRadius: element.type === 'ellipse' ? '999px' : element.radius ?? 16,
          background: isSolid ? token.hex : isNone ? 'transparent' : token.softBg,
          border: isSolid
            ? '1px solid rgba(255, 255, 255, 0.08)'
            : isNone
            ? '1px solid rgba(33, 34, 38, 0.16)'
            : `1px solid ${token.border}`,
          boxShadow: isSolid
            ? 'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px rgba(18, 19, 23, 0.08)'
            : isNone
            ? 'none'
            : 'var(--shadow-node)',
          color: isSolid ? '#FFFFFF' : '#121317',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
          padding: '12px 20px',
          textAlign: 'center',
          fontWeight: 500,
          fontSize: 15,
          lineHeight: 1.42,
          letterSpacing: '-0.005em',
          wordBreak: 'break-word',
          textWrap: 'pretty',
        }}
      >
        {editing ? (
          <input
            autoFocus
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onBlur={commitEdit}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitEdit();
              if (e.key === 'Escape') {
                cancelEdit();
              }
            }}
            style={{
              width: '100%',
              textAlign: 'center',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: 'inherit',
              font: 'inherit',
            }}
          />
        ) : (
          <>
            {showAccentDot && (
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: token.hex,
                  flexShrink: 0,
                }}
              />
            )}
            <span>
              <InlineRichText text={element.label} />
            </span>
          </>
        )}
        {lockedByHuman && <LockPill floating />}
      </div>
    );
  }

  // ---------- 3. Structured Editorial Card ----------
  if (element.type === 'card') {
    const showAccentDot = token.name !== 'ink' && token.name !== 'slate';
    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        onDoubleClick={enterEdit}
        style={{
          ...commonStyle,
          borderRadius: 20,
          background: '#FFFFFF',
          border: '1px solid rgba(33, 34, 38, 0.075)',
          boxShadow: 'var(--shadow-card)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '13px 18px 11px',
            background: '#F8F9FC',
            borderBottom: '1px solid rgba(33, 34, 38, 0.055)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 15,
              fontWeight: 600,
              color: '#0F1115',
              letterSpacing: '-0.008em',
            }}
          >
            <InlineRichText text={element.title} />
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {lockedByHuman && <LockPill />}
            {showAccentDot && (
              <span
                style={{
                  width: 6.5,
                  height: 6.5,
                  borderRadius: 999,
                  background: token.hex,
                  flexShrink: 0,
                }}
              />
            )}
          </div>
        </div>
        <div style={{ padding: '14px 18px 16px' }}>
          {editing ? (
            <textarea
              autoFocus
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onBlur={commitEdit}
              onPointerDown={(e) => e.stopPropagation()}
              rows={4}
              style={{
                width: '100%',
                border: '1px solid rgba(50, 121, 249, 0.35)',
                borderRadius: 10,
                padding: 7,
                outline: 'none',
                fontFamily: 'inherit',
                fontSize: 13.5,
                lineHeight: 1.68,
                color: '#121317',
              }}
            />
          ) : (
            <MarkdownView content={element.body} compact />
          )}
        </div>
      </div>
    );
  }

  // ---------- 4. Frame, Editorial Doc Sheet & Direct Prose Reply ----------
  if (element.type === 'frame') {
    const isDoc = element.kind === 'doc';
    const isReply = element.kind === 'reply';
    const isSheet = isDoc || isReply;
    const hasReplyTitle = isReply && Boolean(element.title?.trim());

    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        style={{
          ...commonStyle,
          borderRadius: isReply ? 20 : 24,
          background: isSheet ? '#FFFFFF' : 'rgba(248, 249, 252, 0.84)',
          border: isDoc
            ? '1px solid rgba(33, 34, 38, 0.08)'
            : '1px solid rgba(33, 34, 38, 0.065)',
          boxShadow: isDoc ? 'var(--shadow-card)' : isReply ? 'var(--shadow-sm)' : 'none',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          cursor: 'default',
        }}
      >
        {/* Drag Header Bar */}
        <div
          onPointerDown={handleLeftPointerDown}
          style={{
            padding: isReply
              ? hasReplyTitle
                ? '16px 20px 4px 24px'
                : '8px 14px 0 24px'
              : isDoc
              ? '14px 20px'
              : '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            borderBottom: isDoc ? '1px solid rgba(33, 34, 38, 0.055)' : 'none',
            background: isDoc ? '#F8F9FC' : 'transparent',
            cursor: interactive ? (isDragging ? 'grabbing' : 'grab') : 'default',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
            {isDoc && <FileText size={15} color="#45474D" style={{ flexShrink: 0 }} />}
            {(!isReply || hasReplyTitle) && (
              <span
                style={{
                  fontFamily: isSheet ? 'var(--font-display)' : undefined,
                  fontSize: isReply ? 16 : isDoc ? 15 : 11.5,
                  fontWeight: 600,
                  color: isSheet ? '#0F1115' : '#45474D',
                  letterSpacing: isSheet ? '-0.01em' : '0.04em',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {element.title}
              </span>
            )}
          </div>

          {(interactive || lockedByHuman) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              {lockedByHuman && <LockPill />}
              {interactive && isSheet && element.markdown && (
                <button
                  type="button"
                  className="con-btn"
                  title="复制 Markdown"
                  style={{ padding: 5, borderRadius: 9999 }}
                  onPointerDown={(e) => {
                    if (e.button === 0) e.stopPropagation();
                  }}
                  onClick={() => {
                    void navigator.clipboard.writeText(element.markdown || '');
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check size={13} color="#188038" /> : <Copy size={13} color="#45474D" />}
                </button>
              )}
              {interactive && (
                <button
                  type="button"
                  className="con-btn"
                  title="删除此区"
                  style={{ padding: 5, borderRadius: 9999 }}
                  onPointerDown={(e) => {
                    if (e.button === 0) e.stopPropagation();
                  }}
                  onClick={() => onDelete(element.id)}
                >
                  <Trash2 size={13} color="#717580" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Scrollable Rich Markdown Body for Doc / Reply Sheet */}
        {isSheet && (
          <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div
              ref={docScrollRef}
              data-scrollable="true"
              onScroll={syncDocScrollState}
              onWheel={(e) => {
                if (isStreamingTarget && e.deltaY < 0) {
                  userScrolledDocRef.current = true;
                }
              }}
              onDoubleClick={enterEdit}
              style={{
                flex: 1,
                minHeight: 0,
                padding: isReply ? '4px 24px 20px' : '18px 22px 22px',
                overflowY: 'auto',
                overscrollBehavior: 'contain',
              }}
            >
              {editing ? (
                <textarea
                  autoFocus
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onBlur={commitEdit}
                  onPointerDown={(e) => e.stopPropagation()}
                  style={{
                    width: '100%',
                    height: '100%',
                    minHeight: 220,
                    border: 'none',
                    outline: 'none',
                    resize: 'none',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12.5,
                    lineHeight: 1.6,
                    color: 'var(--text-primary)',
                  }}
                />
              ) : (
                <MarkdownView content={element.markdown || ''} streaming={isStreamingTarget} />
              )}
            </div>
            {docScrollState.canScrollUp && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 22,
                  background: 'linear-gradient(to bottom, rgba(255, 255, 255, 0.94), rgba(255, 255, 255, 0))',
                  pointerEvents: 'none',
                }}
              />
            )}
            {docScrollState.canScrollDown && (
              <div
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  height: 28,
                  background: 'linear-gradient(to top, rgba(255, 255, 255, 0.96), rgba(255, 255, 255, 0))',
                  pointerEvents: 'none',
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'center',
                  paddingBottom: 5,
                }}
              >
                {!isStreamingTarget && !docScrollState.canScrollUp && (
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 500,
                      color: '#717580',
                      background: 'rgba(248, 249, 252, 0.92)',
                      border: '1px solid rgba(33, 34, 38, 0.08)',
                      borderRadius: 9999,
                      padding: '1px 8px',
                    }}
                  >
                    向下滚动查看完整内容
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Resize corner handle */}
        {interactive && (
          <div
            onPointerDown={startResize}
            style={{
              position: 'absolute',
              right: 4,
              bottom: 4,
              width: 16,
              height: 16,
              cursor: 'nwse-resize',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: 0.4,
            }}
          >
            <svg width="10" height="10" viewBox="0 0 10 10">
              <path d="M9 1L1 9M9 5L5 9" stroke="#86868B" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          </div>
        )}
      </div>
    );
  }

  // ---------- 5. Pasted / Imported Image with Native Spotlight Mask & Crop ----------
  if (element.type === 'image') {
    const src =
      element.dataUrl || (element.blobHash ? `${apiBase}/api/blobs/${boardId}/${element.blobHash}` : '');
    const revealMask = element.masks?.find((m) => m.mode === 'reveal');
    const dimMasks = element.masks?.filter((m) => m.mode === 'dim') ?? [];

    const isSvgThumb = Boolean(element.sourceUrl && /\.svg(?:\.png)?(?:\?|$)/i.test(element.sourceUrl));
    const isCutoutFormat = isSvgThumb || Boolean(element.blobHash && /\.(?:png|webp)$/i.test(element.blobHash));
    const captionBarH = element.caption ? 30 : 0;
    const imgBoxH = Math.max(48, h - captionBarH);
    const boxRatio = w / imgBoxH;
    const natRatio = naturalDims && naturalDims.h > 0 ? naturalDims.w / naturalDims.h : null;
    const ratioDiff = natRatio ? Math.max(natRatio / boxRatio, boxRatio / natRatio) : 1;
    const useStudioContain = Boolean(src) && (isSvgThumb || (isCutoutFormat && ratioDiff > 1.15) || ratioDiff > 1.42);

    const imgNode = (
      <img
        src={src}
        alt={element.caption || 'Pasted image'}
        draggable={false}
        onLoad={(e) => {
          const nw = e.currentTarget.naturalWidth;
          const nh = e.currentTarget.naturalHeight;
          if (nw > 0 && nh > 0) {
            setNaturalDims({ w: nw, h: nh });
          }
        }}
        style={
          useStudioContain
            ? {
                maxWidth: '100%',
                maxHeight: '100%',
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                display: 'block',
              }
            : {
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: natRatio && natRatio < 0.9 ? 'center 20%' : 'center',
                display: 'block',
              }
        }
      />
    );

    return (
      <div
        className="board-node"
        data-board-element-id={element.id}
        data-dragging={isDragging ? 'true' : undefined}
        data-locked={lockedByHuman ? 'human' : undefined}
        data-selected={selected ? 'true' : undefined}
        data-ai-fresh={freshAi ? 'true' : undefined}
        onPointerDown={handleLeftPointerDown}
        style={{
          ...commonStyle,
          borderRadius: 14,
          background: '#FFFFFF',
          border: '1px solid rgba(0, 0, 0, 0.085)',
          boxShadow: 'var(--shadow-card)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            overflow: 'hidden',
            display: useStudioContain ? 'flex' : undefined,
            flexDirection: useStudioContain ? 'column' : undefined,
          }}
          onDoubleClick={(e) => {
            if (!src || !onInspectMedia) return;
            e.stopPropagation();
            onInspectMedia(element);
          }}
        >
          {src ? (
            useStudioContain ? (
              <div
                style={{
                  position: 'relative',
                  flex: 1,
                  minHeight: 0,
                  background: '#F8F9FC',
                  padding: '8px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                }}
              >
                {imgNode}
              </div>
            ) : (
              imgNode
            )
          ) : element.loadStatus === 'error' ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                padding: 16,
                background: '#F8F9FC',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  fontSize: 12.5,
                  color: '#D93025',
                  fontWeight: 500,
                  lineHeight: 1.45,
                  maxWidth: '90%',
                  wordBreak: 'break-word',
                }}
              >
                {element.loadError || '图片加载失败'}
              </div>
              {onRetryImage && (
                <button
                  type="button"
                  className="con-btn con-pill-secondary"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetryImage(element.id);
                  }}
                  style={{
                    padding: '5px 12px',
                    fontSize: 12,
                    fontWeight: 500,
                    background: '#FFFFFF',
                  }}
                >
                  <RotateCcw size={12} />
                  <span>重试</span>
                </button>
              )}
            </div>
          ) : (
            <div
              className="con-skeleton-surface"
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                padding: 12,
                background: '#F8F9FC',
              }}
            >
              <div className="con-skeleton-bar" style={{ width: '52%', height: 12, borderRadius: 9999 }} />
              <div style={{ fontSize: 12, color: '#717580', textAlign: 'center' }}>
                正在加载图片…
              </div>
            </div>
          )}

          {(lockedByHuman || (src && onInspectMedia)) && (
            <div
              style={{
                position: 'absolute',
                top: 8,
                right: 8,
                zIndex: 3,
                display: 'flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              {lockedByHuman && <LockPill />}
              {src && onInspectMedia && (
                <button
                  type="button"
                  className="con-btn"
                  title="放大查看图片"
                  aria-label="放大查看图片"
                  onPointerDown={(e) => {
                    if (e.button === 0) e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspectMedia(element);
                  }}
                  style={{
                    width: 26,
                    height: 26,
                    padding: 0,
                    borderRadius: 9999,
                    background: 'rgba(255, 255, 255, 0.88)',
                    backdropFilter: 'blur(10px)',
                    border: '1px solid rgba(33, 34, 38, 0.08)',
                    color: '#45474D',
                  }}
                >
                  <Maximize2 size={12.5} />
                </button>
              )}
            </div>
          )}

          {/* AI Spotlight Reveal Mask */}
          {revealMask && (
            <svg
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <mask id={`reveal-${element.id}`}>
                  <rect width={w} height={h} fill="white" />
                  <rect
                    x={revealMask.x}
                    y={revealMask.y}
                    width={revealMask.w}
                    height={revealMask.h}
                    rx={revealMask.r ?? 12}
                    fill="black"
                  />
                </mask>
              </defs>
              <rect width={w} height={h} fill="rgba(15, 23, 42, 0.44)" mask={`url(#reveal-${element.id})`} />
              <rect
                x={revealMask.x}
                y={revealMask.y}
                width={revealMask.w}
                height={revealMask.h}
                rx={revealMask.r ?? 12}
                fill="none"
                stroke="#0071E3"
                strokeWidth={2}
              />
            </svg>
          )}

          {/* Dimmed/Redacted Masks */}
          {dimMasks.map((dm, idx) => (
            <div
              key={idx}
              style={{
                position: 'absolute',
                left: dm.x,
                top: dm.y,
                width: dm.w,
                height: dm.h,
                borderRadius: dm.r ?? 10,
                background: 'rgba(15, 23, 42, 0.5)',
                backdropFilter: 'blur(6px)',
                pointerEvents: 'none',
              }}
            />
          ))}

          {element.caption &&
            (useStudioContain ? (
              <div
                title={element.caption}
                style={{
                  height: 30,
                  flexShrink: 0,
                  padding: '0 10px',
                  display: 'flex',
                  alignItems: 'center',
                  background: '#FFFFFF',
                  borderTop: '1px solid rgba(33, 34, 38, 0.06)',
                  fontSize: 12,
                  fontWeight: 500,
                  color: '#121317',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {element.caption}
                </span>
              </div>
            ) : (
              <div
                title={element.caption}
                style={{
                  position: 'absolute',
                  left: 10,
                  bottom: 10,
                  maxWidth: 'calc(100% - 20px)',
                  padding: '4px 10px',
                  borderRadius: 8,
                  background: 'rgba(255, 255, 255, 0.90)',
                  backdropFilter: 'blur(12px)',
                  border: '1px solid rgba(0, 0, 0, 0.08)',
                  fontSize: 12,
                  fontWeight: 500,
                  color: 'var(--text-primary)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {element.caption}
              </div>
            ))}
          {interactive && (
            <div
              onPointerDown={startResize}
              style={{
                position: 'absolute',
                right: 6,
                bottom: 6,
                width: 16,
                height: 16,
                cursor: 'nwse-resize',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                opacity: 0.45,
                zIndex: 3,
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10">
                <path d="M9 1L1 9M9 5L5 9" stroke="#717580" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
            </div>
          )}
        </div>
      </div>
    );
  }

  return null;
};
