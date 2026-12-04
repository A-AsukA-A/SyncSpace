import React, { useEffect, useMemo } from 'react';
import { X } from 'lucide-react';
import type { BoardElement } from '@syncspace/protocol';
import { sanitizeSvgMarkup } from '../utils/svg-sanitize';

export interface LightboxModalProps {
  element: BoardElement | null;
  boardId: string;
  apiBase?: string;
  onClose: () => void;
}

export const LightboxModal: React.FC<LightboxModalProps> = ({
  element,
  boardId,
  apiBase = '',
  onClose,
}) => {
  const isMedia = element !== null && (element.type === 'image' || element.type === 'svg');

  useEffect(() => {
    if (!isMedia) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isMedia, onClose]);

  const sanitizedSvg = useMemo(() => {
    if (!element || element.type !== 'svg') return '';
    return sanitizeSvgMarkup(element.markup, Math.max(240, element.w), Math.max(180, element.h));
  }, [element]);

  if (!element || !isMedia) return null;

  const normalizedApiBase = apiBase.replace(/\/+$/, '');
  const imageSrc =
    element.type === 'image'
      ? element.dataUrl || (element.blobHash ? `${normalizedApiBase}/api/blobs/${boardId}/${element.blobHash}` : '')
      : '';

  const titleText =
    element.type === 'svg'
      ? element.title || '矢量图示'
      : element.caption || element.query || '高清图片';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
      data-ui-chrome="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        background: 'rgba(15, 17, 21, 0.54)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        className="glass-panel popover-enter"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(1040px, 90vw)',
          maxHeight: '82vh',
          background: '#FFFFFF',
          borderRadius: 20,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            height: 50,
            padding: '0 16px 0 20px',
            background: '#F8F9FC',
            borderBottom: '1px solid rgba(33, 34, 38, 0.065)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexShrink: 0,
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 14.5,
              fontWeight: 600,
              color: '#0F1115',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {titleText}
          </span>

          <button
            type="button"
            className="con-btn con-icon-btn"
            aria-label="关闭"
            title="关闭 (Esc)"
            onClick={onClose}
            style={{ flexShrink: 0 }}
          >
            <X size={16} color="#45474D" />
          </button>
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            padding: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'auto',
            background: '#FFFFFF',
          }}
        >
          {element.type === 'svg' ? (
            sanitizedSvg ? (
              <div
                className="con-svg-stage"
                style={{
                  width: '100%',
                  height: 'min(calc(82vh - 96px), 680px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
              />
            ) : (
              <div style={{ fontSize: 13.5, color: '#717580' }}>无法渲染该 SVG 图示</div>
            )
          ) : imageSrc ? (
            <img
              src={imageSrc}
              alt={titleText}
              style={{
                maxWidth: '100%',
                maxHeight: 'calc(82vh - 96px)',
                objectFit: 'contain',
                borderRadius: 10,
                display: 'block',
              }}
            />
          ) : (
            <div style={{ fontSize: 13.5, color: '#717580' }}>图片暂不可用</div>
          )}
        </div>
      </div>
    </div>
  );
};
