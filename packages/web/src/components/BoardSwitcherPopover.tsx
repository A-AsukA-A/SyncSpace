import React, { useEffect, useState } from 'react';
import { Check, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import type { BoardSummary, WsClientMessage } from '@syncspace/protocol';

interface BoardSwitcherPopoverProps {
  open: boolean;
  boards: BoardSummary[];
  activeBoardId?: string;
  isBoardEmpty: boolean;
  onSend: (msg: WsClientMessage) => void;
  onClose: () => void;
  onClearSelection: () => void;
  onRequestImport: () => void;
}

export const BoardSwitcherPopover: React.FC<BoardSwitcherPopoverProps> = ({
  open,
  boards,
  activeBoardId,
  isBoardEmpty,
  onSend,
  onClose,
  onClearSelection,
  onRequestImport,
}) => {
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [renameBoardTitle, setRenameBoardTitle] = useState('');
  const [confirmDeleteBoardId, setConfirmDeleteBoardId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCreatingBoard(false);
      setRenamingBoardId(null);
      setConfirmDeleteBoardId(null);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="glass-panel popover-enter"
      style={{
        position: 'absolute',
        top: 44,
        left: 0,
        width: 276,
        borderRadius: 20,
        padding: 7,
        zIndex: 90,
        transformOrigin: 'top left',
      }}
    >
      <div style={{ fontSize: 11, fontWeight: 600, color: '#717580', padding: '5px 10px' }}>
        看板空间
      </div>
      <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {boards.map((b) => {
          const isActive = b.id === activeBoardId;
          if (renamingBoardId === b.id) {
            return (
              <form
                key={b.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = renameBoardTitle.trim().slice(0, 80);
                  if (clean) {
                    onSend({ type: 'board_rename', boardId: b.id, title: clean });
                  }
                  setRenamingBoardId(null);
                }}
                style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '3px 4px' }}
              >
                <input
                  autoFocus
                  value={renameBoardTitle}
                  onChange={(e) => setRenameBoardTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setRenamingBoardId(null);
                    }
                  }}
                  maxLength={80}
                  placeholder="输入看板名称"
                  className="con-input"
                  style={{ flex: 1, minWidth: 0, padding: '5px 9px', fontSize: 12.5, borderRadius: 8 }}
                />
                <button
                  type="submit"
                  className="con-btn con-board-action-btn"
                  aria-label="确认重命名"
                  title="确认"
                  style={{ color: '#1A5FD1', background: '#F3F7FF' }}
                >
                  <Check size={13} />
                </button>
                <button
                  type="button"
                  className="con-btn con-board-action-btn"
                  aria-label="取消重命名"
                  title="取消"
                  onClick={() => setRenamingBoardId(null)}
                >
                  <X size={13} />
                </button>
              </form>
            );
          }

          if (confirmDeleteBoardId === b.id) {
            return (
              <div
                key={b.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  padding: '6px 8px',
                  borderRadius: 10,
                  background: 'rgba(217, 48, 37, 0.06)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: '#B3261E',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    删除「{b.title}」？
                  </div>
                  {boards.length <= 1 && (
                    <div style={{ fontSize: 10.5, color: '#717580' }}>
                      删除后将自动新建空白看板
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="con-btn"
                  onClick={() => {
                    onSend({ type: 'board_delete', boardId: b.id });
                    if (isActive) {
                      onClearSelection();
                    }
                    setConfirmDeleteBoardId(null);
                  }}
                  style={{
                    padding: '4px 9px',
                    borderRadius: 7,
                    fontSize: 11.5,
                    fontWeight: 600,
                    background: '#D93025',
                    color: '#FFFFFF',
                    flexShrink: 0,
                  }}
                >
                  删除
                </button>
                <button
                  type="button"
                  className="con-btn con-board-action-btn"
                  aria-label="取消删除"
                  title="取消"
                  onClick={() => setConfirmDeleteBoardId(null)}
                >
                  <X size={13} />
                </button>
              </div>
            );
          }

          return (
            <div
              key={b.id}
              className="con-board-row"
              style={{
                background: isActive ? '#F3F7FF' : 'transparent',
              }}
            >
              <button
                type="button"
                className="con-btn"
                onClick={() => {
                  onSend({ type: 'board_switch', boardId: b.id });
                  onClearSelection();
                  onClose();
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  justifyContent: 'space-between',
                  padding: '7.5px 8px 7.5px 10px',
                  borderRadius: 10,
                  background: 'transparent',
                  color: isActive ? '#1A5FD1' : '#121317',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {b.title}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    color: '#717580',
                    fontVariantNumeric: 'tabular-nums',
                    flexShrink: 0,
                  }}
                >
                  {b.elementCount}
                </span>
              </button>
              <div className="con-board-row-actions">
                <button
                  type="button"
                  className="con-btn con-board-action-btn"
                  aria-label={`重命名 ${b.title}`}
                  title="重命名"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCreatingBoard(false);
                    setConfirmDeleteBoardId(null);
                    setRenamingBoardId(b.id);
                    setRenameBoardTitle(b.title);
                  }}
                >
                  <Pencil size={12} />
                </button>
                <button
                  type="button"
                  className="con-btn con-board-action-btn"
                  data-danger="true"
                  aria-label={`删除 ${b.title}`}
                  title="删除"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCreatingBoard(false);
                    setRenamingBoardId(null);
                    setConfirmDeleteBoardId(b.id);
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ height: 1, background: 'rgba(33, 34, 38, 0.06)', margin: '5px 6px' }} />

      {creatingBoard ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = newBoardTitle.trim() || `思考看板 ${boards.length + 1}`;
            onSend({ type: 'board_create', title: clean });
            setNewBoardTitle('');
            onClearSelection();
            setCreatingBoard(false);
            onClose();
          }}
          style={{ display: 'flex', gap: 5, padding: '2px 2px' }}
        >
          <input
            autoFocus
            value={newBoardTitle}
            onChange={(e) => setNewBoardTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setCreatingBoard(false);
            }}
            placeholder={`思考看板 ${boards.length + 1}`}
            className="con-input"
            style={{ padding: '6px 10px', fontSize: 12.5, borderRadius: 9999 }}
          />
          <button
            type="submit"
            className="con-btn con-pill-primary"
            style={{ padding: '6px 12px', fontSize: 12 }}
          >
            创建
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="con-btn"
          onClick={() => {
            setRenamingBoardId(null);
            setConfirmDeleteBoardId(null);
            setNewBoardTitle('');
            setCreatingBoard(true);
          }}
          style={{
            width: '100%',
            justifyContent: 'flex-start',
            padding: '7.5px 10px',
            borderRadius: 10,
            color: '#3279F9',
          }}
        >
          <Plus size={14} />
          新建空白看板
        </button>
      )}

      <button
        type="button"
        className="con-btn"
        onClick={() => {
          onClose();
          onRequestImport();
        }}
        style={{
          width: '100%',
          justifyContent: 'flex-start',
          padding: '7.5px 10px',
          borderRadius: 10,
          color: '#121317',
          marginTop: 2,
        }}
      >
        <Upload size={13.5} color="#45474D" />
        导入工程文件 (.syncspace.json)
      </button>

      {!isBoardEmpty && (
        <button
          type="button"
          className="con-btn"
          onClick={() => {
            onSend({ type: 'clear_board' });
            onClearSelection();
            onClose();
          }}
          style={{
            width: '100%',
            justifyContent: 'flex-start',
            padding: '7.5px 10px',
            borderRadius: 10,
            color: '#D93025',
            marginTop: 2,
          }}
        >
          <Trash2 size={13.5} />
          清空当前画板
        </button>
      )}
    </div>
  );
};
