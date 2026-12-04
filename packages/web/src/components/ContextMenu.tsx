import React, { useEffect, useRef } from 'react';
import {
  Archive,
  CircleDot,
  Copy,
  Maximize2,
  Scan,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';
import type { Point } from '@syncspace/protocol';

export interface ContextMenuState {
  clientX: number;
  clientY: number;
  worldPoint: Point;
  targetElementId: string | null;
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  selectedCount: number;
  hasElements?: boolean;
  onClose: () => void;
  onAiExplain: (targetId: string) => void;
  onCircleHighlight: (targetId: string) => void;
  onDuplicate: (targetId: string) => void;
  onArchive: (targetId: string) => void;
  onDelete: (targetId: string) => void;
  onAddTextAt: (worldPoint: Point) => void;
  onOpenInjectAt: (worldPoint: Point) => void;
  onResetZoom100: () => void;
  onFitView: () => void;
  onClearBoard?: () => void;
}

interface MenuItemDef {
  id: string;
  label: string;
  icon: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  accent?: string;
  onSelect: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  selectedCount,
  hasElements,
  onClose,
  onAiExplain,
  onCircleHighlight,
  onDuplicate,
  onArchive,
  onDelete,
  onAddTextAt,
  onOpenInjectAt,
  onResetZoom100,
  onFitView,
  onClearBoard,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const isElementMenu = Boolean(menu.targetElementId);
  const countSuffix = selectedCount > 1 ? ` (${selectedCount})` : '';

  const estimatedWidth = 212;
  const estimatedHeight = isElementMenu ? 220 : 172;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

  const flipX = menu.clientX + estimatedWidth > vw - 12;
  const flipY = menu.clientY + estimatedHeight > vh - 12;

  const left = flipX
    ? Math.max(12, menu.clientX - estimatedWidth)
    : Math.min(vw - estimatedWidth - 12, Math.max(12, menu.clientX));
  const top = flipY
    ? Math.max(12, menu.clientY - estimatedHeight)
    : Math.min(vh - estimatedHeight - 12, Math.max(12, menu.clientY));

  const transformOrigin = `${flipY ? 'bottom' : 'top'} ${flipX ? 'right' : 'left'}`;

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  const groups: MenuItemDef[][] = isElementMenu && menu.targetElementId
    ? [
        [
          {
            id: 'ai-explain',
            label: '让 AI 聚焦解释',
            icon: <Sparkles size={14} color="#3279F9" />,
            accent: '#3279F9',
            onSelect: () => run(() => onAiExplain(menu.targetElementId!)),
          },
          {
            id: 'circle',
            label: '圈出重点',
            icon: <CircleDot size={14} color="#45474D" />,
            onSelect: () => run(() => onCircleHighlight(menu.targetElementId!)),
          },
        ],
        [
          {
            id: 'duplicate',
            label: `复制${countSuffix}`,
            icon: <Copy size={14} color="#45474D" />,
            shortcut: '⌘D',
            onSelect: () => run(() => onDuplicate(menu.targetElementId!)),
          },
          {
            id: 'archive',
            label: `归档到历史${countSuffix}`,
            icon: <Archive size={14} color="#45474D" />,
            onSelect: () => run(() => onArchive(menu.targetElementId!)),
          },
        ],
        [
          {
            id: 'delete',
            label: `删除${countSuffix}`,
            icon: <Trash2 size={14} color="#D93025" />,
            shortcut: '⌫',
            danger: true,
            onSelect: () => run(() => onDelete(menu.targetElementId!)),
          },
        ],
      ]
    : [
        [
          {
            id: 'add-text',
            label: '在此处写字',
            icon: <Type size={14} color="#45474D" />,
            onSelect: () => run(() => onAddTextAt(menu.worldPoint)),
          },
          {
            id: 'inject',
            label: '中途插话',
            icon: <Sparkles size={14} color="#3279F9" />,
            shortcut: 'Space',
            accent: '#3279F9',
            onSelect: () => run(() => onOpenInjectAt(menu.worldPoint)),
          },
        ],
        [
          {
            id: 'reset-100',
            label: '重置视角 (100%)',
            icon: <Maximize2 size={14} color="#45474D" />,
            shortcut: '⌘0',
            onSelect: () => run(onResetZoom100),
          },
          {
            id: 'fit-view',
            label: '全览适配',
            icon: <Scan size={14} color="#45474D" />,
            shortcut: '⌘1',
            onSelect: () => run(onFitView),
          },
        ],
        ...(hasElements && onClearBoard
          ? [
              [
                {
                  id: 'clear-board',
                  label: '清空当前画板',
                  icon: <Trash2 size={14} color="#D93025" />,
                  danger: true,
                  onSelect: () => run(onClearBoard),
                },
              ],
            ]
          : []),
      ];

  return (
    <div
      ref={menuRef}
      role="menu"
      data-ui-chrome="true"
      className="glass-panel context-menu-pop"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        left,
        top,
        width: estimatedWidth,
        borderRadius: 16,
        padding: 5,
        zIndex: 120,
        transformOrigin,
      }}
    >
      {groups.map((group, gIdx) => (
        <React.Fragment key={gIdx}>
          {gIdx > 0 && (
            <div
              style={{
                height: 1,
                background: 'rgba(33, 34, 38, 0.065)',
                margin: '4px 6px',
              }}
            />
          )}
          {group.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`con-menu-item${item.danger ? ' con-menu-item-danger' : ''}`}
              onClick={item.onSelect}
              style={{
                borderRadius: 10,
                color: item.danger ? '#D93025' : item.accent ?? '#121317',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.shortcut && (
                <span
                  style={{
                    fontSize: 11,
                    color: item.danger ? 'rgba(217, 48, 37, 0.65)' : '#717580',
                    fontWeight: 500,
                    letterSpacing: '0.01em',
                  }}
                >
                  {item.shortcut}
                </span>
              )}
            </button>
          ))}
        </React.Fragment>
      ))}
    </div>
  );
};
