import React, { useState } from 'react';
import { Code2, Download, FileJson, FileText, Image as ImageIcon, LayoutGrid, Upload } from 'lucide-react';
import type { BoardState, HistoryCard } from '@syncspace/protocol';
import {
  downloadMarkdownFile,
  downloadProjectJsonFile,
  downloadSvgFile,
  exportBoardToPng,
} from '../utils/export-board';

interface ExportMenuPopoverProps {
  menuRef: React.RefObject<HTMLDivElement | null>;
  open: boolean;
  state: BoardState;
  history: HistoryCard[];
  apiBase: string;
  onToggleOpen: () => void;
  onClose: () => void;
  onTidyLayout: () => void;
  onRequestImport: () => void;
  onToast: (level: 'info' | 'success' | 'warn' | 'error', text: string) => void;
}

export const ExportMenuPopover: React.FC<ExportMenuPopoverProps> = ({
  menuRef,
  open,
  state,
  history,
  apiBase,
  onToggleOpen,
  onClose,
  onTidyLayout,
  onRequestImport,
  onToast,
}) => {
  const [exportingPng, setExportingPng] = useState(false);
  const [exportingSvg, setExportingSvg] = useState(false);
  const [exportingProject, setExportingProject] = useState(false);

  return (
    <div
      ref={menuRef}
      style={{ position: 'relative', display: 'flex', alignItems: 'center' }}
    >
      <div
        className="glass-island"
        style={{
          height: 38,
          borderRadius: 9999,
          padding: '0 5px',
          display: 'flex',
          alignItems: 'center',
          gap: 2,
        }}
      >
        <button
          type="button"
          className="con-btn"
          onClick={() => {
            onClose();
            onTidyLayout();
          }}
          title="整齐排布画板元素"
          style={{
            height: 30,
            padding: '0 10px',
            borderRadius: 9999,
            fontSize: 12,
            fontWeight: 500,
            color: '#121317',
            gap: 5,
          }}
        >
          <LayoutGrid size={13.5} color="#45474D" />
          <span>整齐排布</span>
        </button>

        <div style={{ width: 1, height: 14, background: 'rgba(33, 34, 38, 0.08)' }} />

        <button
          type="button"
          className="con-btn"
          data-active={open ? 'true' : 'false'}
          onClick={onToggleOpen}
          title="导出画板讲义或图片"
          style={{
            height: 30,
            padding: '0 10px',
            borderRadius: 9999,
            fontSize: 12,
            fontWeight: 500,
            color: '#121317',
            gap: 5,
          }}
        >
          <Download size={13.5} color="#45474D" />
          <span>导出</span>
        </button>
      </div>

      {open && (
        <div
          className="glass-panel popover-enter"
          style={{
            position: 'absolute',
            top: 44,
            right: 0,
            width: 248,
            borderRadius: 16,
            padding: 5,
            zIndex: 90,
            transformOrigin: 'top right',
          }}
        >
          <button
            type="button"
            className="con-menu-item"
            onClick={() => {
              onClose();
              downloadMarkdownFile(state);
              onToast('success', '已导出 Markdown 讲义');
            }}
            style={{ borderRadius: 10, color: '#121317' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
              <FileText size={14} color="#45474D" />
              <span>导出 Markdown 讲义</span>
            </span>
          </button>
          <button
            type="button"
            className="con-menu-item"
            disabled={exportingPng}
            onClick={async () => {
              onClose();
              setExportingPng(true);
              try {
                const ok = await exportBoardToPng(state, apiBase);
                if (ok) {
                  onToast('success', '已导出高清图片 (PNG)');
                } else {
                  onToast('error', '导出 PNG 图片失败');
                }
              } catch {
                onToast('error', '导出 PNG 图片失败');
              } finally {
                setExportingPng(false);
              }
            }}
            style={{ borderRadius: 10, color: '#121317' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
              <ImageIcon size={14} color="#45474D" />
              <span>{exportingPng ? '正在生成 PNG...' : '导出高清图片 (PNG)'}</span>
            </span>
          </button>
          <button
            type="button"
            className="con-menu-item"
            disabled={exportingSvg}
            onClick={async () => {
              onClose();
              setExportingSvg(true);
              try {
                const ok = await downloadSvgFile(state, apiBase);
                if (ok) {
                  onToast('success', '已导出矢量图 (SVG)');
                } else {
                  onToast('warn', '已复制 SVG 代码至剪贴板');
                }
              } catch {
                onToast('error', '导出 SVG 矢量图失败');
              } finally {
                setExportingSvg(false);
              }
            }}
            style={{ borderRadius: 10, color: '#121317' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
              <Code2 size={14} color="#45474D" />
              <span>{exportingSvg ? '正在生成 SVG...' : '导出矢量图 (SVG)'}</span>
            </span>
          </button>
          <button
            type="button"
            className="con-menu-item"
            disabled={exportingProject}
            onClick={async () => {
              onClose();
              setExportingProject(true);
              try {
                const ok = await downloadProjectJsonFile(state, history, apiBase);
                if (ok) {
                  onToast('success', '已导出工程文件 (.syncspace.json)');
                } else {
                  onToast('warn', '已复制工程文件 JSON 至剪贴板');
                }
              } catch {
                onToast('error', '导出工程文件失败');
              } finally {
                setExportingProject(false);
              }
            }}
            style={{ borderRadius: 10, color: '#121317' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
              <FileJson size={14} color="#45474D" />
              <span>{exportingProject ? '正在打包工程...' : '导出工程文件 (.syncspace.json)'}</span>
            </span>
          </button>
          <div style={{ height: 1, background: 'rgba(33, 34, 38, 0.06)', margin: '4px 6px' }} />
          <button
            type="button"
            className="con-menu-item"
            onClick={() => {
              onClose();
              onRequestImport();
            }}
            style={{ borderRadius: 10, color: '#121317' }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
              <Upload size={14} color="#45474D" />
              <span>导入工程文件 (.syncspace.json)</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
