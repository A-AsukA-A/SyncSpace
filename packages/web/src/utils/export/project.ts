import type {
  BoardElement,
  BoardState,
  HistoryCard,
  Rect,
  SyncSpaceProjectFile,
} from '@syncspace/protocol';
import {
  fetchAsDataUrl,
  isSandboxedContext,
  sanitizeFilename,
  triggerBlobDownload,
} from './shared';

export async function exportBoardToProjectJson(
  state: BoardState,
  history: HistoryCard[],
  apiBase = ''
): Promise<SyncSpaceProjectFile> {
  const normalizedApiBase = apiBase.replace(/\/+$/, '');
  const elements: Record<string, BoardElement> = {};

  for (const id of state.order) {
    const srcEl = state.elements[id];
    if (!srcEl) continue;
    const cloned = structuredClone(srcEl);
    if (cloned.type === 'image' && !cloned.dataUrl && cloned.blobHash) {
      const inlined = await fetchAsDataUrl(`${normalizedApiBase}/api/blobs/${state.id}/${cloned.blobHash}`);
      if (inlined) {
        cloned.dataUrl = inlined;
      }
    }
    elements[id] = cloned;
  }

  return {
    format: 'syncspace-board',
    schemaVersion: 1,
    exportedAt: Date.now(),
    board: {
      title: state.title,
      stageRect: structuredClone(state.stageRect),
      elements,
      order: [...state.order],
    },
    history: structuredClone(history),
  };
}

export async function downloadProjectJsonFile(
  state: BoardState,
  history: HistoryCard[],
  apiBase = ''
): Promise<boolean> {
  const project = await exportBoardToProjectJson(state, history, apiBase);
  const jsonText = `${JSON.stringify(project, null, 2)}\n`;
  const filename = `${sanitizeFilename(state.title)}.syncspace.json`;
  if (typeof document === 'undefined') return false;
  const sandboxed = isSandboxedContext();
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const ok = triggerBlobDownload(blob, filename);
  if ((!ok || sandboxed) && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(jsonText).catch(() => {});
  }
  return ok;
}

export function parseSyncSpaceProjectFile(rawText: string): SyncSpaceProjectFile | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    if (
      parsed.format === 'syncspace-board' &&
      parsed.schemaVersion === 1 &&
      parsed.board &&
      typeof parsed.board === 'object' &&
      !Array.isArray(parsed.board)
    ) {
      const board = parsed.board as Record<string, unknown>;
      if (
        typeof board.elements === 'object' &&
        board.elements !== null &&
        !Array.isArray(board.elements) &&
        Array.isArray(board.order)
      ) {
        return {
          format: 'syncspace-board',
          schemaVersion: 1,
          exportedAt: typeof parsed.exportedAt === 'number' ? parsed.exportedAt : Date.now(),
          board: {
            title: typeof board.title === 'string' && board.title.trim() ? board.title.trim() : '导入的看板',
            stageRect:
              board.stageRect && typeof board.stageRect === 'object'
                ? (board.stageRect as Rect)
                : { x: 0, y: 0, w: 1440, h: 900 },
            elements: board.elements as Record<string, BoardElement>,
            order: board.order.filter((id): id is string => typeof id === 'string'),
          },
          history: Array.isArray(parsed.history) ? (parsed.history as HistoryCard[]) : undefined,
        };
      }
    }

    // Legacy raw BoardState JSON fallback
    if (
      typeof parsed.elements === 'object' &&
      parsed.elements !== null &&
      !Array.isArray(parsed.elements) &&
      Array.isArray(parsed.order) &&
      typeof parsed.title === 'string'
    ) {
      return {
        format: 'syncspace-board',
        schemaVersion: 1,
        exportedAt: Date.now(),
        board: {
          title: parsed.title.trim() || '导入的看板',
          stageRect:
            parsed.stageRect && typeof parsed.stageRect === 'object'
              ? (parsed.stageRect as Rect)
              : { x: 0, y: 0, w: 1440, h: 900 },
          elements: parsed.elements as Record<string, BoardElement>,
          order: parsed.order.filter((id): id is string => typeof id === 'string'),
        },
      };
    }

    return null;
  } catch {
    return null;
  }
}
