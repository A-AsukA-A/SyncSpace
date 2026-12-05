import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  Code2,
  Download,
  FileJson,
  FileText,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Mouse,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BoardElement,
  BoardOp,
  BoardState,
  ModelEffort,
  PathElement,
  Point,
  RasterBrushKind,
  RasterLayerElement,
  Rect,
  TextElement,
  WsClientMessage,
} from '@syncspace/protocol';
import { useBoardSocket } from './hooks/useBoardSocket';
import { useCameraControls, type InputDeviceMode } from './hooks/useCameraControls';
import { RasterLayerView } from './components/RasterLayerView';
import {
  VectorOverlaySvg,
  type DragOffsetOverride,
  type LiveStrokePreview,
  type SnapGuideLine,
} from './components/VectorOverlaySvg';
import { AICursorOverlay } from './components/AICursorOverlay';
import { AmbientParticlesCanvas } from './components/AmbientParticlesCanvas';
import { BoardNodeCard } from './components/BoardNodeCard';
import { CardErrorBoundary } from './components/ErrorBoundary';
import { CanvasSkeletonOverlay } from './components/CanvasSkeletonOverlay';
import { HistoryDrawer } from './components/HistoryDrawer';
import { SettingsPopover } from './components/SettingsPopover';
import { ThinkingBar } from './components/ThinkingBar';
import { ToolDock, type ActiveTool } from './components/ToolDock';
import { ContextMenu, type ContextMenuState } from './components/ContextMenu';
import { SelectionToolbar } from './components/SelectionToolbar';
import { LightboxModal } from './components/LightboxModal';
import {
  downloadMarkdownFile,
  downloadProjectJsonFile,
  downloadSvgFile,
  exportBoardToPng,
  parseSyncSpaceProjectFile,
} from './utils/export-board';

export interface SyncSpaceBridge {
  getState: () => BoardState | null;
  send: (msg: WsClientMessage) => void;
  fitToView: () => void;
  resetZoom100: () => void;
  openInject: () => void;
}

export interface AppProps {
  embedded?: boolean;
  onMcpBridgeReady?: (bridge: SyncSpaceBridge) => void;
}

const STARTER_CHIPS = [
  '像老师上课一样讲清楚：什么是梯度下降与学习率',
  '画图拆解 Transformer Self-Attention 的核心直觉与公式',
  '拆解高并发系统的缓存架构与瓶颈',
];

const SNAP_THRESHOLD = 6;

function genId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 6)}`;
}

function isSpatialElement(el: BoardElement): boolean {
  return (
    el.type !== 'connector' &&
    el.type !== 'path' &&
    el.type !== 'annotation' &&
    el.type !== 'raster'
  );
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

function computeSnapGuides(
  moving: Rect,
  others: Rect[],
  stageW: number,
  stageH: number,
  disabled: boolean
): { snapDx: number; snapDy: number; guides: SnapGuideLine[] } {
  if (disabled) return { snapDx: 0, snapDy: 0, guides: [] };

  const movX = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const movY = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];

  type AxisCandidate = { target: number; spanStart: number; spanEnd: number };
  const xTargets: AxisCandidate[] = [
    { target: stageW / 2, spanStart: 0, spanEnd: stageH },
  ];
  const yTargets: AxisCandidate[] = [
    { target: stageH / 2, spanStart: 0, spanEnd: stageW },
  ];

  for (const r of others) {
    xTargets.push(
      { target: r.x, spanStart: r.y, spanEnd: r.y + r.h },
      { target: r.x + r.w / 2, spanStart: r.y, spanEnd: r.y + r.h },
      { target: r.x + r.w, spanStart: r.y, spanEnd: r.y + r.h }
    );
    yTargets.push(
      { target: r.y, spanStart: r.x, spanEnd: r.x + r.w },
      { target: r.y + r.h / 2, spanStart: r.x, spanEnd: r.x + r.w },
      { target: r.y + r.h, spanStart: r.x, spanEnd: r.x + r.w }
    );
  }

  let bestDx = 0;
  let bestXDist = SNAP_THRESHOLD + 0.001;
  for (const mx of movX) {
    for (const c of xTargets) {
      const diff = c.target - mx;
      const dist = Math.abs(diff);
      if (dist < bestXDist) {
        bestXDist = dist;
        bestDx = diff;
      }
    }
  }

  let bestDy = 0;
  let bestYDist = SNAP_THRESHOLD + 0.001;
  for (const my of movY) {
    for (const c of yTargets) {
      const diff = c.target - my;
      const dist = Math.abs(diff);
      if (dist < bestYDist) {
        bestYDist = dist;
        bestDy = diff;
      }
    }
  }

  const guides: SnapGuideLine[] = [];
  const snappedX = moving.x + (bestXDist <= SNAP_THRESHOLD ? bestDx : 0);
  const snappedY = moving.y + (bestYDist <= SNAP_THRESHOLD ? bestDy : 0);

  if (bestXDist <= SNAP_THRESHOLD) {
    const snappedMovX = [snappedX, snappedX + moving.w / 2, snappedX + moving.w];
    const seen = new Set<number>();
    for (const mx of snappedMovX) {
      for (const c of xTargets) {
        if (Math.abs(c.target - mx) < 0.75) {
          const rounded = Math.round(c.target * 2) / 2;
          if (!seen.has(rounded)) {
            seen.add(rounded);
            guides.push({
              orientation: 'v',
              position: c.target,
              start: Math.min(snappedY, c.spanStart) - 18,
              end: Math.max(snappedY + moving.h, c.spanEnd) + 18,
            });
          }
        }
      }
    }
  } else {
    bestDx = 0;
  }

  if (bestYDist <= SNAP_THRESHOLD) {
    const snappedMovY = [snappedY, snappedY + moving.h / 2, snappedY + moving.h];
    const seen = new Set<number>();
    for (const my of snappedMovY) {
      for (const c of yTargets) {
        if (Math.abs(c.target - my) < 0.75) {
          const rounded = Math.round(c.target * 2) / 2;
          if (!seen.has(rounded)) {
            seen.add(rounded);
            guides.push({
              orientation: 'h',
              position: c.target,
              start: Math.min(snappedX, c.spanStart) - 18,
              end: Math.max(snappedX + moving.w, c.spanEnd) + 18,
            });
          }
        }
      }
    }
  } else {
    bestDy = 0;
  }

  return { snapDx: bestDx, snapDy: bestDy, guides };
}

/** Crisp minimalist Apple Trackpad icon */
const TrackpadIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
    <rect x="1.5" y="2.5" width="13" height="11" rx="2.6" stroke="currentColor" strokeWidth="1.35" />
    <line x1="2.2" y1="10.2" x2="13.8" y2="10.2" stroke="currentColor" strokeWidth="1.1" opacity="0.65" />
    <line x1="8" y1="10.2" x2="8" y2="13.1" stroke="currentColor" strokeWidth="1.1" opacity="0.65" />
  </svg>
);

export const App: React.FC<AppProps> = ({ embedded: embeddedProp, onMcpBridgeReady } = {}) => {
  const isEmbedded = useMemo(() => {
    if (embeddedProp) return true;
    if (typeof window === 'undefined') return false;
    try {
      return (
        Boolean(window.__SYNCSPACE_MCP__) ||
        new URLSearchParams(window.location.search).get('embed') === '1'
      );
    } catch {
      return Boolean(window.__SYNCSPACE_MCP__);
    }
  }, [embeddedProp]);

  const {
    connected,
    apiBase,
    state,
    history,
    boards,
    config,
    localModels,
    hostStatus,
    mcpCapabilities,
    telemetry,
    aiStatus,
    aiCursor,
    streamToken,
    freshAiIds,
    focusTargetId,
    toasts,
    send,
    saveConfig,
    refreshLocalModels,
    syncHostModelContext,
    pushToast,
    refreshStateFromHttp,
  } = useBoardSocket({ embedded: isEmbedded });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const boardsMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const thinkingInputRef = useRef<HTMLInputElement | null>(null);

  const [tool, setTool] = useState<ActiveTool>('select');
  const [color, setColor] = useState('blue');
  const [brushKind, setBrushKind] = useState<RasterBrushKind>('watercolor');
  const [strokeWidth, setStrokeWidth] = useState(14);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [activeDrag, setActiveDrag] = useState<DragOffsetOverride | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuideLine[]>([]);
  const [marqueeRect, setMarqueeRect] = useState<Rect | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [liveStroke, setLiveStroke] = useState<LiveStrokePreview | null>(null);
  const [inlineInput, setInlineInput] = useState<{ x: number; y: number; text: string } | null>(null);
  const [spacePanning, setSpacePanning] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [boardsMenuOpen, setBoardsMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [exportingSvg, setExportingSvg] = useState(false);
  const [exportingProject, setExportingProject] = useState(false);
  const [inspectedMediaId, setInspectedMediaId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [renameBoardTitle, setRenameBoardTitle] = useState('');
  const [confirmDeleteBoardId, setConfirmDeleteBoardId] = useState<string | null>(null);
  const [recentAiPulse, setRecentAiPulse] = useState(false);

  const stateRef = useRef(state);
  stateRef.current = state;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const spacePanActiveRef = useRef(false);
  const spaceDraggedRef = useRef(false);

  const primarySelectedId = useMemo(() => {
    for (const id of selectedIds) return id;
    return null;
  }, [selectedIds]);

  const primarySelectedLabel = useMemo(() => {
    if (!primarySelectedId || !state?.elements[primarySelectedId]) return null;
    const el = state.elements[primarySelectedId];
    if (el.type === 'box' || el.type === 'ellipse') return el.label.slice(0, 14);
    if (el.type === 'card' || el.type === 'frame' || el.type === 'step' || el.type === 'widget') return el.title.slice(0, 14);
    if (el.type === 'svg') return (el.title || '板书图示').slice(0, 14);
    if (el.type === 'formula') return (el.caption || el.tex).slice(0, 14);
    if (el.type === 'text') return el.text.slice(0, 14);
    return el.id;
  }, [primarySelectedId, state]);

  const isAiActive =
    aiStatus.phase === 'thinking' ||
    aiStatus.phase === 'drawing' ||
    aiStatus.phase === 'replanning' ||
    aiStatus.phase === 'reviewing' ||
    aiStatus.phase === 'archiving';

  const isAiActiveRef = useRef(isAiActive);
  isAiActiveRef.current = isAiActive;
  const userMovedCameraDuringTurnRef = useRef(false);
  const lastManualCameraMoveAtRef = useRef(0);
  const prevAiActiveForFitRef = useRef(false);
  const turnHadAdditionsRef = useRef(false);
  const midStreamFittedRef = useRef(false);
  const mcpBurstCountRef = useRef<number | null>(null);
  const autoFitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track which elements existed at the start of the active AI turn so skeletons dissolve zone-by-zone
  const [turnStartSnapshot, setTurnStartSnapshot] = useState<{
    empty: boolean;
    existingIds: Set<string>;
  }>({ empty: true, existingIds: new Set() });

  const wasAiActiveRef = useRef(false);
  useEffect(() => {
    if (isAiActive) {
      if (!wasAiActiveRef.current) {
        const order = stateRef.current?.order ?? [];
        setTurnStartSnapshot({
          empty: order.length === 0,
          existingIds: new Set(order),
        });
      }
      wasAiActiveRef.current = true;
      setRecentAiPulse(true);
      return;
    }
    if (wasAiActiveRef.current) {
      wasAiActiveRef.current = false;
      const timer = setTimeout(() => setRecentAiPulse(false), 4200);
      return () => clearTimeout(timer);
    }
  }, [isAiActive]);

  const newIdsInTurn = useMemo(() => {
    if (!isAiActive || !state) return new Set<string>();
    const set = new Set<string>();
    for (const id of state.order) {
      if (!turnStartSnapshot.existingIds.has(id)) {
        set.add(id);
      }
    }
    return set;
  }, [isAiActive, state, turnStartSnapshot.existingIds]);

  const handleContextMenuTrigger = useCallback((info: ContextMenuState) => {
    setBoardsMenuOpen(false);
    setExportMenuOpen(false);
    if (info.targetElementId) {
      setSelectedIds((prev) => (prev.has(info.targetElementId!) ? prev : new Set([info.targetElementId!])));
    }
    setContextMenu(info);
  }, []);

  const {
    camera,
    cameraRef,
    inputMode,
    cycleInputMode,
    detectedDevice,
    isPanning,
    screenToWorld,
    fitToRect,
    resetZoom100,
    focusOnWorldPoint,
    zoomByStep,
    beginLeftPan,
  } = useCameraControls({
    viewportRef,
    stageRect: state?.stageRect,
    onContextMenuTrigger: handleContextMenuTrigger,
    onAnyCameraMove: () => {
      setContextMenu(null);
      lastManualCameraMoveAtRef.current = Date.now();
      if (isAiActiveRef.current) {
        userMovedCameraDuringTurnRef.current = true;
      }
    },
  });

  const stageW = state?.stageRect.w ?? 1440;
  const stageH = state?.stageRect.h ?? 900;

  const orderedElements = useMemo(() => {
    if (!state) return [];
    return state.order
      .map((id) => state.elements[id])
      .filter((e): e is BoardElement => Boolean(e));
  }, [state]);

  const rasterBelow = useMemo(
    () =>
      orderedElements.filter(
        (e): e is RasterLayerElement => e.type === 'raster' && e.layerPosition !== 'above'
      ),
    [orderedElements]
  );

  const rasterAbove = useMemo(
    () =>
      orderedElements.filter(
        (e): e is RasterLayerElement => e.type === 'raster' && e.layerPosition === 'above'
      ),
    [orderedElements]
  );

  const getContentBounds = useCallback((curr: BoardState | null): Rect | null => {
    if (!curr || curr.order.length === 0) return null;
    const spatial = curr.order
      .map((id) => curr.elements[id])
      .filter((e): e is BoardElement => Boolean(e) && e.type !== 'connector');
    const nonRaster = spatial.filter((e) => e.type !== 'raster');
    const targets = nonRaster.length > 0 ? nonRaster : spatial;
    if (targets.length === 0) return null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of targets) {
      if (el.x < minX) minX = el.x;
      if (el.y < minY) minY = el.y;
      if (el.x + el.w > maxX) maxX = el.x + el.w;
      if (el.y + el.h > maxY) maxY = el.y + el.h;
    }
    if (!Number.isFinite(minX)) return null;
    return {
      x: minX,
      y: minY,
      w: Math.max(320, maxX - minX),
      h: Math.max(220, maxY - minY),
    };
  }, []);

  const fitContentSmooth = useCallback(
    (opts?: { maxZoom?: number; speed?: number }) => {
      const bounds = getContentBounds(stateRef.current);
      if (bounds) fitToRect(bounds, true, opts);
    },
    [fitToRect, getContentBounds]
  );

  const handleFitView = useCallback(() => {
    const bounds = getContentBounds(stateRef.current);
    if (!bounds) {
      fitToRect({ x: 0, y: 0, w: stageW, h: stageH }, true);
      return;
    }
    fitToRect(bounds, true);
  }, [fitToRect, getContentBounds, stageH, stageW]);

  const focusThinkingBar = useCallback(() => {
    setContextMenu(null);
    thinkingInputRef.current?.focus();
  }, []);

  // Expose optional bridge for MCP App host integration
  useEffect(() => {
    if (!onMcpBridgeReady) return;
    onMcpBridgeReady({
      getState: () => stateRef.current,
      send,
      fitToView: handleFitView,
      resetZoom100: () => resetZoom100(),
      openInject: focusThinkingBar,
    });
  }, [focusThinkingBar, handleFitView, onMcpBridgeReady, resetZoom100, send]);

  // Reset MCP burst tracking cleanly when switching boards
  useEffect(() => {
    mcpBurstCountRef.current = state ? state.order.length : null;
  }, [state?.id]);

  // Turn lifecycle auto-centering: track start/finish and smoothly fit the completed composition
  useEffect(() => {
    const wasActive = prevAiActiveForFitRef.current;
    prevAiActiveForFitRef.current = isAiActive;

    if (!wasActive && isAiActive) {
      userMovedCameraDuringTurnRef.current = false;
      turnHadAdditionsRef.current = false;
      midStreamFittedRef.current = false;
      return;
    }

    if (wasActive && !isAiActive) {
      if (turnHadAdditionsRef.current && !userMovedCameraDuringTurnRef.current) {
        if (autoFitTimerRef.current) clearTimeout(autoFitTimerRef.current);
        autoFitTimerRef.current = setTimeout(() => {
          fitContentSmooth({ maxZoom: 1.05, speed: 7.5 });
        }, 160);
      }
    }
  }, [fitContentSmooth, isAiActive]);

  // Mid-stream adaptive camera check during AI drawing
  const orderLen = state?.order.length ?? 0;
  useEffect(() => {
    if (!isAiActive || !state) return;
    if (newIdsInTurn.size > 0) {
      turnHadAdditionsRef.current = true;
    }
    if (userMovedCameraDuringTurnRef.current || orderLen < 3) return;

    if (autoFitTimerRef.current) clearTimeout(autoFitTimerRef.current);
    autoFitTimerRef.current = setTimeout(() => {
      if (userMovedCameraDuringTurnRef.current) return;
      const bounds = getContentBounds(stateRef.current);
      if (!bounds) return;

      const rect = viewportRef.current?.getBoundingClientRect();
      const vw = rect?.width || window.innerWidth;
      const vh = rect?.height || window.innerHeight;
      const insetLeft = vw >= 700 ? 88 : 36;
      const insetRight = vw >= 700 ? 48 : 24;
      const insetTop = vh >= 600 ? 64 : 52;
      const insetBottom = vh >= 600 ? 92 : 76;
      const c = cameraRef.current;
      const sx1 = bounds.x * c.zoom + c.panX;
      const sy1 = bounds.y * c.zoom + c.panY;
      const sx2 = (bounds.x + bounds.w) * c.zoom + c.panX;
      const sy2 = (bounds.y + bounds.h) * c.zoom + c.panY;
      const outOfViewport =
        sx1 < insetLeft ||
        sy1 < insetTop ||
        sx2 > vw - insetRight ||
        sy2 > vh - insetBottom;

      if ((turnStartSnapshot.empty && !midStreamFittedRef.current) || outOfViewport) {
        midStreamFittedRef.current = true;
        fitContentSmooth({ maxZoom: 1.0, speed: 7 });
      }
    }, 360);
  }, [cameraRef, fitContentSmooth, getContentBounds, isAiActive, newIdsInTurn.size, orderLen, state, turnStartSnapshot.empty]);

  // Auto-center after direct MCP `board_ops` bursts (when `isAiActive` is not running)
  useEffect(() => {
    if (!state) return;
    const prev = mcpBurstCountRef.current;
    mcpBurstCountRef.current = orderLen;
    if (prev === null) return;
    if (!isAiActive && orderLen > prev && Date.now() - lastManualCameraMoveAtRef.current > 2500) {
      if (autoFitTimerRef.current) clearTimeout(autoFitTimerRef.current);
      autoFitTimerRef.current = setTimeout(() => {
        if (Date.now() - lastManualCameraMoveAtRef.current > 2500) {
          fitContentSmooth({ maxZoom: 1.05, speed: 7.5 });
        }
      }, 550);
    }
  }, [fitContentSmooth, isAiActive, orderLen, state]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if ((stateRef.current?.order.length ?? 0) === 0) {
        fitToRect({ x: 0, y: 0, w: stageW, h: stageH }, false);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitToRect, stageH, stageW]);

  // Smoothly focus camera when AI emits `focus <targetId>`
  useEffect(() => {
    if (!focusTargetId || !state?.elements[focusTargetId]) return;
    const el = state.elements[focusTargetId];
    focusOnWorldPoint(el.x + el.w / 2, el.y + el.h / 2);
  }, [focusOnWorldPoint, focusTargetId, state]);

  // Dismiss boards menu on outside click
  useEffect(() => {
    if (!boardsMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (boardsMenuRef.current && boardsMenuRef.current.contains(e.target as Node)) return;
      setBoardsMenuOpen(false);
      setCreatingBoard(false);
      setRenamingBoardId(null);
      setConfirmDeleteBoardId(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [boardsMenuOpen]);

  // Dismiss export menu on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (exportMenuRef.current && exportMenuRef.current.contains(e.target as Node)) return;
      setExportMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [exportMenuOpen]);

  const handleImportProjectFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const project = parseSyncSpaceProjectFile(text);
        if (!project) {
          pushToast('error', '工程文件格式无效，请选择 .syncspace.json 文件');
          return;
        }
        send({ type: 'board_import', project });
        setSelectedIds(new Set());
        setInspectedMediaId(null);
      } catch {
        pushToast('error', '读取工程文件失败');
      }
    },
    [pushToast, send]
  );

  // Helper: duplicate one or more selected elements cleanly
  const duplicateElements = useCallback(
    (fallbackId?: string) => {
      const curr = stateRef.current;
      if (!curr) return;
      const sourceIds =
        selectedIdsRef.current.size > 0
          ? Array.from(selectedIdsRef.current)
          : fallbackId
          ? [fallbackId]
          : [];
      const createdIds: string[] = [];
      const now = Date.now();
      for (const id of sourceIds) {
        const orig = curr.elements[id];
        if (!orig || !isSpatialElement(orig)) continue;
        const cloneId = genId('cp');
        const clone: BoardElement = {
          ...orig,
          id: cloneId,
          x: Math.round(orig.x + 24),
          y: Math.round(orig.y + 24),
          author: 'human',
          createdAt: now,
          updatedAt: now,
        };
        createdIds.push(cloneId);
        send({ type: 'upsert_element', element: clone, triggerAi: false });
      }
      if (createdIds.length > 0) {
        setSelectedIds(new Set(createdIds));
        pushToast('info', `已复制 ${createdIds.length} 个元素`);
      }
    },
    [pushToast, send]
  );

  // Helper: archive selected element(s) to semantic history drawer
  const archiveElements = useCallback(
    (fallbackId?: string) => {
      const curr = stateRef.current;
      if (!curr) return;
      const ids =
        selectedIdsRef.current.size > 0
          ? Array.from(selectedIdsRef.current)
          : fallbackId
          ? [fallbackId]
          : [];
      if (ids.length === 0) return;

      const first = curr.elements[ids[0]];
      const label =
        first?.type === 'card' || first?.type === 'frame' || first?.type === 'step' || first?.type === 'widget'
          ? first.title
          : first?.type === 'svg'
          ? first.title || '板书图示'
          : first?.type === 'formula'
          ? first.caption || '数学公式'
          : first?.type === 'box' || first?.type === 'ellipse'
          ? first.label
          : first?.type === 'text'
          ? first.text.slice(0, 18)
          : '画板片段';

      send({
        type: 'human_ops',
        ops: [
          {
            op: 'archive',
            ids,
            title: ids.length > 1 ? `${label} 等 ${ids.length} 项` : label,
            summary: `用户手动归档的 ${ids.length} 个画板元素`,
            clear: true,
          },
        ],
        triggerAi: false,
      });
      setSelectedIds(new Set());
      pushToast('success', '已归档到历史卡片');
      setTimeout(() => void refreshStateFromHttp(), 180);
    },
    [pushToast, refreshStateFromHttp, send]
  );

  // Helper: delete selected element(s)
  const deleteSelection = useCallback(
    (fallbackId?: string) => {
      const ids =
        selectedIdsRef.current.size > 0
          ? Array.from(selectedIdsRef.current)
          : fallbackId
          ? [fallbackId]
          : [];
      if (ids.length === 0) return;
      send({ type: 'delete_elements', ids, triggerAi: false });
      setSelectedIds(new Set());
    },
    [send]
  );

  // Global keyboard shortcuts (zero lag + arrow key precision nudge!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusThinkingBar();
        return;
      }

      if (inInput) return;

      if (e.key === '/') {
        e.preventDefault();
        focusThinkingBar();
        return;
      }

      // Figma/Freeform style: hold Space + drag to pan from any tool; quick tap Space focuses ThinkingBar
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          spacePanActiveRef.current = true;
          spaceDraggedRef.current = false;
          setSpacePanning(true);
        }
        return;
      }

      if (e.key === 'Escape') {
        setContextMenu(null);
        setSettingsOpen(false);
        setBoardsMenuOpen(false);
        setExportMenuOpen(false);
        setInspectedMediaId(null);
        setCreatingBoard(false);
        setInlineInput(null);
        setSelectedIds(new Set());
        setTool('select');
        return;
      }

      // Undo / Redo
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) send({ type: 'redo' });
        else send({ type: 'undo' });
        return;
      }

      // Select All (⌘A)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const curr = stateRef.current;
        if (!curr) return;
        const allSpatial = curr.order.filter((id) => {
          const el = curr.elements[id];
          return el && isSpatialElement(el);
        });
        setSelectedIds(new Set(allSpatial));
        return;
      }

      // Duplicate (⌘D)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        if (selectedIdsRef.current.size > 0) {
          e.preventDefault();
          duplicateElements();
        }
        return;
      }

      // Zoom shortcuts: ⌘0 (100%), ⌘1 (Fit), ⌘= / ⌘-
      if (e.metaKey || e.ctrlKey) {
        if (e.key === '0') {
          e.preventDefault();
          resetZoom100();
          return;
        }
        if (e.key === '1') {
          e.preventDefault();
          handleFitView();
          return;
        }
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          zoomByStep('in');
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          zoomByStep('out');
          return;
        }
      }

      // Group Delete (Backspace / Delete)
      if ((e.key === 'Backspace' || e.key === 'Delete') && selectedIdsRef.current.size > 0) {
        e.preventDefault();
        deleteSelection();
        return;
      }

      // Precision Arrow Key Nudge (2px; Shift+Arrow 12px)
      if (
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        selectedIdsRef.current.size > 0
      ) {
        const curr = stateRef.current;
        if (!curr) return;
        e.preventDefault();
        const step = e.shiftKey ? 12 : 2;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const ops: BoardOp[] = [];
        for (const id of selectedIdsRef.current) {
          const el = curr.elements[id];
          if (!el || !isSpatialElement(el)) continue;
          ops.push({
            op: 'move',
            id: el.id,
            pos: { kind: 'abs', x: Math.round(el.x + dx), y: Math.round(el.y + dy) },
          });
        }
        if (ops.length > 0) {
          send({ type: 'human_ops', ops, triggerAi: false });
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'v') setTool('select');
      else if (k === 'c') setTool('circle');
      else if (k === 'p') setTool('pen');
      else if (k === 'b') setTool('brush');
      else if (k === 'e') setTool('eraser');
      else if (k === 't') setTool('text');
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spacePanActiveRef.current) {
        const dragged = spaceDraggedRef.current;
        spacePanActiveRef.current = false;
        spaceDraggedRef.current = false;
        setSpacePanning(false);
        if (!dragged) {
          focusThinkingBar();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [deleteSelection, duplicateElements, focusThinkingBar, handleFitView, resetZoom100, send, zoomByStep]);

  // Clipboard image paste (⌘V) -> native board image element
  const handleImageBlob = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const img = new Image();
        img.onload = () => {
          const maxW = 420;
          const scale = Math.min(1, maxW / img.naturalWidth);
          const w = Math.round(img.naturalWidth * scale);
          const h = Math.round(img.naturalHeight * scale);
          const center = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
          send({
            type: 'paste_image',
            dataUrl,
            x: Math.round(center.x - w / 2),
            y: Math.round(center.y - h / 2),
            w,
            h,
            naturalW: img.naturalWidth,
            naturalH: img.naturalHeight,
            caption: file.name && file.name !== 'image.png' ? file.name : undefined,
            triggerAi: true,
          });
          pushToast('info', '图片已贴入画板，可直接在上面圈点或涂画');
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    },
    [pushToast, screenToWorld, send]
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            handleImageBlob(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleImageBlob]);

  // Precision Node Select + Group Drag + Smart Hairline Alignment Snapping
  const handleNodePointerDown = useCallback(
    (el: BoardElement, e: React.PointerEvent<HTMLElement>) => {
      const curr = stateRef.current;
      if (!curr) return;
      setContextMenu(null);
      setBoardsMenuOpen(false);
      setExportMenuOpen(false);

      const prevSel = selectedIdsRef.current;
      let dragSet: Set<string>;
      let shouldNarrowOnClickRelease = false;

      if (e.shiftKey) {
        const next = new Set(prevSel);
        if (next.has(el.id)) {
          next.delete(el.id);
          setSelectedIds(next);
          return;
        }
        next.add(el.id);
        setSelectedIds(next);
        dragSet = next;
      } else if (prevSel.has(el.id)) {
        dragSet = new Set(prevSel);
        shouldNarrowOnClickRelease = prevSel.size > 1;
      } else {
        dragSet = new Set([el.id]);
        setSelectedIds(dragSet);
      }

      const dragIds = Array.from(dragSet).filter((id) => {
        const item = curr.elements[id];
        return item && isSpatialElement(item);
      });
      if (dragIds.length === 0) return;

      // Bounding box of the dragged group at start
      let gMinX = Infinity;
      let gMinY = Infinity;
      let gMaxX = -Infinity;
      let gMaxY = -Infinity;
      for (const id of dragIds) {
        const item = curr.elements[id];
        if (!item) continue;
        if (item.x < gMinX) gMinX = item.x;
        if (item.y < gMinY) gMinY = item.y;
        if (item.x + item.w > gMaxX) gMaxX = item.x + item.w;
        if (item.y + item.h > gMaxY) gMaxY = item.y + item.h;
      }
      const groupStartRect: Rect = {
        x: gMinX,
        y: gMinY,
        w: gMaxX - gMinX,
        h: gMaxY - gMinY,
      };

      const otherRects: Rect[] = curr.order
        .filter((id) => !dragSet.has(id))
        .map((id) => curr.elements[id])
        .filter((item): item is BoardElement => Boolean(item) && isSpatialElement(item))
        .map((item) => ({ x: item.x, y: item.y, w: item.w, h: item.h }));

      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);
      send({ type: 'lock', ids: dragIds });

      const startClientX = e.clientX;
      const startClientY = e.clientY;
      let moved = false;
      let finalDx = 0;
      let finalDy = 0;

      const onMove = (mv: PointerEvent) => {
        const rawDx = (mv.clientX - startClientX) / camera.zoom;
        const rawDy = (mv.clientY - startClientY) / camera.zoom;
        if (!moved && Math.hypot(rawDx, rawDy) > 2) moved = true;
        if (!moved) return;

        const proposed: Rect = {
          x: groupStartRect.x + rawDx,
          y: groupStartRect.y + rawDy,
          w: groupStartRect.w,
          h: groupStartRect.h,
        };
        const { snapDx, snapDy, guides } = computeSnapGuides(
          proposed,
          otherRects,
          stageW,
          stageH,
          mv.altKey
        );
        finalDx = rawDx + snapDx;
        finalDy = rawDy + snapDy;
        setActiveDrag({ ids: dragSet, dx: finalDx, dy: finalDy });
        setSnapGuides(guides);
      };

      const onEnd = () => {
        target.removeEventListener('pointermove', onMove);
        target.removeEventListener('pointerup', onEnd);
        target.removeEventListener('pointercancel', onEnd);
        setActiveDrag(null);
        setSnapGuides([]);
        send({ type: 'unlock', ids: dragIds });

        if (moved) {
          const ops: BoardOp[] = [];
          for (const id of dragIds) {
            const item = curr.elements[id];
            if (!item) continue;
            ops.push({
              op: 'move',
              id: item.id,
              pos: {
                kind: 'abs',
                x: Math.round(item.x + finalDx),
                y: Math.round(item.y + finalDy),
              },
            });
          }
          if (ops.length > 0) {
            send({
              type: 'human_ops',
              ops,
              action: {
                kind: 'move',
                summary:
                  dragIds.length > 1
                    ? `用户批量移动了 ${dragIds.length} 个元素`
                    : `用户将 ${el.id} 移动到 (@${Math.round(el.x + finalDx)},${Math.round(el.y + finalDy)})`,
                elementIds: dragIds,
              },
              triggerAi: false,
            });
          }
        } else if (shouldNarrowOnClickRelease) {
          setSelectedIds(new Set([el.id]));
        }
      };

      target.addEventListener('pointermove', onMove);
      target.addEventListener('pointerup', onEnd);
      target.addEventListener('pointercancel', onEnd);
    },
    [camera.zoom, send, stageH, stageW]
  );

  // Canvas Pointer Down (Left-drag pan OR Shift+Left-drag Marquee OR Draw/Circle/Text)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Middle/Right button handled globally by useCameraControls
    if (e.button !== 0) return;
    const rawTarget = e.target as HTMLElement | null;
    if (rawTarget && rawTarget.closest('[data-ui-chrome="true"]')) return;

    setContextMenu(null);
    setBoardsMenuOpen(false);
    setExportMenuOpen(false);
    setCreatingBoard(false);

    // Space + Left-drag pans smoothly from ANY active tool
    if (spacePanActiveRef.current) {
      spaceDraggedRef.current = true;
      beginLeftPan(e);
      return;
    }

    // Text mode -> inline direct typing at click point
    if (tool === 'text') {
      const pt = screenToWorld(e.clientX, e.clientY);
      setInlineInput({ x: Math.round(pt.x), y: Math.round(pt.y), text: '' });
      return;
    }

    // Select mode on empty canvas:
    // - Shift + Left-drag => Translucent Apple Blue Marquee multi-select!
    // - Left-drag => Effortless 1:1 canvas pan!
    if (tool === 'select') {
      if (e.shiftKey) {
        const target = e.currentTarget;
        target.setPointerCapture(e.pointerId);
        const startPt = screenToWorld(e.clientX, e.clientY);
        const baseSelection = new Set(selectedIdsRef.current);

        const onMove = (mv: PointerEvent) => {
          const cur = screenToWorld(mv.clientX, mv.clientY);
          const rect: Rect = {
            x: Math.min(startPt.x, cur.x),
            y: Math.min(startPt.y, cur.y),
            w: Math.abs(cur.x - startPt.x),
            h: Math.abs(cur.y - startPt.y),
          };
          setMarqueeRect(rect);

          const currState = stateRef.current;
          if (!currState) return;
          const next = new Set(baseSelection);
          for (const id of currState.order) {
            const item = currState.elements[id];
            if (!item || !isSpatialElement(item)) continue;
            if (rectsOverlap(rect, { x: item.x, y: item.y, w: item.w, h: item.h })) {
              next.add(id);
            }
          }
          setSelectedIds(next);
        };

        const onEnd = () => {
          setMarqueeRect(null);
          target.removeEventListener('pointermove', onMove);
          target.removeEventListener('pointerup', onEnd);
          target.removeEventListener('pointercancel', onEnd);
        };

        target.addEventListener('pointermove', onMove);
        target.addEventListener('pointerup', onEnd);
        target.addEventListener('pointercancel', onEnd);
        return;
      }

      setSelectedIds(new Set());
      beginLeftPan(e);
      return;
    }

    // Drawing modes: Circle ('circle'), Vector Pen ('pen'), Native Raster Brush ('brush'), Eraser ('eraser')
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const startPt = screenToWorld(e.clientX, e.clientY);
    const collected: Point[] = [{ x: startPt.x, y: startPt.y, p: e.pressure || 0.7 }];
    const strokeColor = tool === 'circle' ? color || 'blue' : tool === 'eraser' ? 'slate' : color;
    const width =
      tool === 'circle' ? 3 : tool === 'pen' ? Math.max(2, Math.min(8, strokeWidth * 0.35)) : strokeWidth;

    setLiveStroke({ points: [...collected], color: strokeColor, width, dashed: tool === 'eraser' });

    const onMove = (mv: PointerEvent) => {
      const pt = screenToWorld(mv.clientX, mv.clientY);
      const last = collected[collected.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
        collected.push({ x: pt.x, y: pt.y, p: mv.pressure || 0.7 });
        setLiveStroke({ points: [...collected], color: strokeColor, width, dashed: tool === 'eraser' });
      }
    };

    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      setLiveStroke(null);
      if (collected.length < 2) return;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of collected) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }

      if (tool === 'brush' || tool === 'eraser') {
        const layerId = 'human_raster';
        const op =
          tool === 'eraser'
            ? {
                kind: 'erase' as const,
                width: Math.max(16, strokeWidth * 1.4),
                points: collected,
              }
            : {
                kind: 'brush' as const,
                brush: brushKind,
                color: strokeColor,
                width: strokeWidth,
                alpha: brushKind === 'highlighter' ? 0.36 : brushKind === 'watercolor' ? 0.48 : 0.88,
                points: collected,
              };
        send({
          type: 'raster_stroke',
          layerId,
          rasterOp: op,
          bounds: { x: minX, y: minY, w: Math.max(20, maxX - minX), h: Math.max(20, maxY - minY) },
          createIfMissing: true,
          triggerAi: tool === 'brush',
        });
      } else {
        const relPts = collected.map((p) => ({
          x: Number((p.x - minX).toFixed(1)),
          y: Number((p.y - minY).toFixed(1)),
        }));
        const now = Date.now();
        const pathEl: PathElement = {
          id: genId('u'),
          type: 'path',
          points: relPts,
          strokeWidth: width,
          smooth: true,
          closed: false,
          x: Math.round(minX),
          y: Math.round(minY),
          w: Math.max(12, Math.round(maxX - minX)),
          h: Math.max(12, Math.round(maxY - minY)),
          z: 32,
          color: strokeColor,
          opacity: 0.92,
          author: 'human',
          createdAt: now,
          updatedAt: now,
        };
        send({ type: 'upsert_element', element: pathEl, triggerAi: true });
      }
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  // Double-click anywhere on empty canvas -> instant direct text placement
  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rawTarget = e.target as HTMLElement | null;
    if (rawTarget && rawTarget.closest('[data-ui-chrome="true"]')) return;
    if (rawTarget && rawTarget.closest('[data-board-element-id]')) return;
    if (tool !== 'select' && tool !== 'text') return;
    const pt = screenToWorld(e.clientX, e.clientY);
    setInlineInput({ x: Math.round(pt.x), y: Math.round(pt.y), text: '' });
  };

  const commitInlineInput = () => {
    if (!inlineInput) return;
    const text = inlineInput.text.trim();
    const { x, y } = inlineInput;
    setInlineInput(null);
    if (!text) return;

    const now = Date.now();
    const id = genId('ut');
    const el: TextElement = {
      id,
      type: 'text',
      text,
      size: 'm',
      variant: 'callout',
      x,
      y,
      w: Math.min(340, Math.max(120, text.length * 14 + 34)),
      h: 40,
      z: 24,
      color: 'ink',
      opacity: 1,
      author: 'human',
      createdAt: now,
      updatedAt: now,
    };
    send({
      type: 'upsert_element',
      element: el,
      action: {
        kind: 'text_add',
        summary: `用户在 (@${x},${y}) 直接写下文字: "${text}"`,
        elementIds: [id],
        text,
      },
      triggerAi: true,
    });
  };

  const effort: ModelEffort = config.effort ?? 'medium';

  // Keep embedded MCP App host model context silently updated when selection changes
  useEffect(() => {
    if (!mcpCapabilities.connected || !mcpCapabilities.canUpdateModelContext || !state) return;
    if (selectedIds.size === 0) {
      syncHostModelContext('');
      return;
    }
    const items = [...selectedIds]
      .map((id) => state.elements[id])
      .filter((e): e is BoardElement => Boolean(e))
      .slice(0, 6)
      .map((e) => {
        const txt =
          e.type === 'text'
            ? e.text
            : e.type === 'box' || e.type === 'ellipse'
            ? e.label
            : e.type === 'card' || e.type === 'frame' || e.type === 'step' || e.type === 'widget'
            ? e.title
            : e.type === 'svg'
            ? e.title || 'illustration'
            : e.type === 'formula'
            ? e.tex
            : e.type;
        return `${e.id}(${e.type}): ${txt.slice(0, 40)}`;
      });
    if (items.length > 0) {
      syncHostModelContext(`用户在 SyncSpace 画板选中了: ${items.join(' | ')}`);
    }
  }, [mcpCapabilities.connected, mcpCapabilities.canUpdateModelContext, selectedIds, state, syncHostModelContext]);

  const handleThinkingSubmit = useCallback(
    (promptText: string) => {
      const clean = promptText.trim();
      if (!clean) return;
      send({
        type: 'quick_inject',
        text: clean,
        nearId: primarySelectedId ?? undefined,
        effort,
      });
    },
    [effort, primarySelectedId, send]
  );

  const handleCycleInputMode = () => {
    const next: InputDeviceMode = cycleInputMode();
    const label =
      next === 'auto'
        ? '自动识别触控板与鼠标'
        : next === 'trackpad'
        ? '触控板模式：双指平移 · 双指捏合缩放'
        : '鼠标模式：滚轮缩放 · Shift+滚轮横移 · 右键拖拽平移';
    pushToast('info', label);
  };

  const isBoardEmpty = Boolean(state && state.order.length === 0);

  const statusLabel =
    aiStatus.phase === 'thinking'
      ? '思考中...'
      : aiStatus.phase === 'drawing'
      ? aiStatus.message || '实时绘制中...'
      : aiStatus.phase === 'replanning'
      ? '热注入重规划...'
      : aiStatus.phase === 'reviewing'
      ? aiStatus.message || '视觉自检中...'
      : aiStatus.phase === 'archiving'
      ? aiStatus.message || '归档历史中...'
      : aiStatus.phase === 'listening'
      ? '感知画板...'
      : aiStatus.phase === 'error'
      ? '引擎提示'
      : '已完成';

  const showLiveStatusPill = !connected || isAiActive || recentAiPulse;

  const selectionToolbarData = useMemo(() => {
    if (
      !state ||
      selectedIds.size === 0 ||
      activeDrag ||
      marqueeRect ||
      contextMenu ||
      inlineInput ||
      editingNodeId ||
      inspectedMediaId
    ) {
      return null;
    }
    const primaryEl = primarySelectedId ? state.elements[primarySelectedId] : undefined;
    if (!primaryEl || !isSpatialElement(primaryEl)) return null;
    const anchorX = (primaryEl.x + primaryEl.w / 2) * camera.zoom + camera.panX;
    const anchorY = primaryEl.y * camera.zoom + camera.panY - 14;
    const spatialIds = Array.from(selectedIds).filter((id) => {
      const el = state.elements[id];
      return el && isSpatialElement(el);
    });
    if (spatialIds.length === 0) return null;
    const lockedByHuman = spatialIds.every((id) => state.locks[id] === 'human');
    return {
      anchorX,
      anchorY,
      primaryEl,
      spatialIds,
      lockedByHuman,
    };
  }, [
    activeDrag,
    camera.panX,
    camera.panY,
    camera.zoom,
    contextMenu,
    editingNodeId,
    inlineInput,
    inspectedMediaId,
    marqueeRect,
    primarySelectedId,
    selectedIds,
    state,
  ]);
  const effectiveInputDevice = inputMode === 'auto' ? detectedDevice : inputMode;
  const inputModeTitle =
    inputMode === 'auto'
      ? `输入模式：自动（当前识别为${detectedDevice === 'mouse' ? '鼠标' : '触控板'}，点击切换）`
      : inputMode === 'trackpad'
      ? '输入模式：触控板（双指平移 · 捏合缩放，点击切换）'
      : '输入模式：鼠标（滚轮缩放 · Shift+滚轮横移 · 右键拖拽平移，点击切换）';

  // Micro-dot grid step scales cleanly with zoom without moire clutter
  const rawGridStep = 24 * camera.zoom;
  const gridStep = rawGridStep < 14 ? rawGridStep * 2 : rawGridStep;
  const tickStroke = Math.max(0.75, 1 / Math.max(0.35, camera.zoom));

  const edgePadTop = isEmbedded ? 10 : 14;
  const edgePadSide = isEmbedded ? 12 : 16;
  const edgePadBottom = isEmbedded ? 12 : 18;

  return (
    <div
      ref={viewportRef}
      className="con-viewport"
      onPointerDown={handleCanvasPointerDown}
      onDoubleClick={handleDoubleClick}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files?.[0];
        if (file && file.type.startsWith('image/')) handleImageBlob(file);
      }}
      style={{
        cursor: isPanning
          ? 'grabbing'
          : spacePanning
          ? 'grab'
          : tool === 'select'
          ? 'default'
          : tool === 'text'
          ? 'text'
          : 'crosshair',
      }}
    >
      {/* Full-Bleed Pure-White Whisper Micro-Dot Matrix */}
      <div
        className="con-dot-grid"
        style={{
          backgroundSize: `${gridStep.toFixed(2)}px ${gridStep.toFixed(2)}px`,
          backgroundPosition: `${camera.panX.toFixed(1)}px ${camera.panY.toFixed(1)}px`,
        }}
      />

      {/* Ambient Kinetic Cobalt Micro-Dash Field on Empty Stage */}
      <AmbientParticlesCanvas active={isBoardEmpty && !isAiActive} />

      {/* Quiet Antigravity Gradient Streaming Hairline */}
      <div className="con-stream-line" data-active={isAiActive ? 'true' : 'false'} />

      {/* Top-Left Toolbar Pill: Status Dot + Board Switcher + Quiet Live Status */}
      <div
        ref={boardsMenuRef}
        data-ui-chrome="true"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: edgePadTop,
          left: edgePadSide,
          zIndex: 75,
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <div
          className="glass-island"
          style={{
            height: 38,
            borderRadius: 9999,
            padding: '0 10px 0 13px',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            maxWidth: 'calc(100vw - 160px)',
          }}
        >
          <span className="con-status-dot" data-active={isAiActive ? 'true' : 'false'} />

          <button
            type="button"
            className="con-btn"
            onClick={() => {
              setBoardsMenuOpen((v) => !v);
              setCreatingBoard(false);
              setRenamingBoardId(null);
              setConfirmDeleteBoardId(null);
            }}
            style={{
              padding: '4px 8px',
              borderRadius: 9999,
              fontWeight: 600,
              fontSize: 13,
              letterSpacing: 0,
              color: '#121317',
            }}
          >
            <span style={{ maxWidth: 168, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {state?.title || 'SyncSpace'}
            </span>
            <ChevronDown size={13} color="#717580" />
          </button>

          {/* Calm at rest; only expands while AI is actively working, briefly after a turn, or reconnecting */}
          {showLiveStatusPill && (
            <>
              <div style={{ width: 1, height: 14, background: 'rgba(33, 34, 38, 0.08)' }} />
              <span
                title={
                  telemetry.lastOutputTokens > 0
                    ? `本轮输出 ${telemetry.lastOutputTokens} tokens · 执行 ${telemetry.lastOpsCount} 条原语 · 首字 ${telemetry.lastTtftMs}ms${
                        telemetry.lastSelfCheckRan
                          ? ` ｜ 视觉自检 ${telemetry.lastSelfCheckDurationMs ?? 0}ms · ${(telemetry.lastSelfCheckInputTokens ?? 0) + (telemetry.lastSelfCheckOutputTokens ?? 0)} tokens`
                          : ''
                      }`
                    : undefined
                }
                style={{
                  fontSize: 12,
                  whiteSpace: 'nowrap',
                  paddingRight: 4,
                  fontWeight: isAiActive ? 600 : 500,
                  color: !connected ? '#D93025' : isAiActive ? '#3279F9' : '#45474D',
                }}
              >
                {connected ? statusLabel : '重连中...'}
              </span>
            </>
          )}
        </div>

        {/* Origin-Anchored Board Switcher Dropdown */}
        {boardsMenuOpen && (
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
                const isActive = b.id === state?.id;
                if (renamingBoardId === b.id) {
                  return (
                    <form
                      key={b.id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const clean = renameBoardTitle.trim().slice(0, 80);
                        if (clean) {
                          send({ type: 'board_rename', boardId: b.id, title: clean });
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
                          send({ type: 'board_delete', boardId: b.id });
                          if (isActive) {
                            setSelectedIds(new Set());
                            setInspectedMediaId(null);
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
                        send({ type: 'board_switch', boardId: b.id });
                        setSelectedIds(new Set());
                        setInspectedMediaId(null);
                        setBoardsMenuOpen(false);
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
                  send({ type: 'board_create', title: clean });
                  setNewBoardTitle('');
                  setInspectedMediaId(null);
                  setCreatingBoard(false);
                  setBoardsMenuOpen(false);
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
                setBoardsMenuOpen(false);
                importFileInputRef.current?.click();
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
                  send({ type: 'clear_board' });
                  setSelectedIds(new Set());
                  setInspectedMediaId(null);
                  setBoardsMenuOpen(false);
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
        )}
      </div>

      {/* Top-Right Toolbar Pill: Contextual Undo AI + History & Settings */}
      <div
        data-ui-chrome="true"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: edgePadTop,
          right: edgePadSide,
          zIndex: 75,
          display: 'flex',
          alignItems: 'center',
          gap: 7,
        }}
      >
        {state && state.lastBatchIds.length > 0 && (
          <button
            type="button"
            className="con-btn glass-island popover-enter"
            onClick={() => send({ type: 'undo_ai_batch' })}
            title="一键撤销 AI 上一批修改"
            style={{
              height: 38,
              padding: '0 13px',
              borderRadius: 9999,
              fontSize: 12,
              fontWeight: 500,
              color: '#121317',
            }}
          >
            <Undo2 size={13} />
            <span>撤销 AI</span>
          </button>
        )}

        {!isBoardEmpty && state && (
          <div
            ref={exportMenuRef}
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
                  setExportMenuOpen(false);
                  send({ type: 'tidy_layout' });
                  pushToast('info', '已触发画板整齐排布');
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
                data-active={exportMenuOpen ? 'true' : 'false'}
                onClick={() => {
                  setExportMenuOpen((v) => !v);
                  setHistoryOpen(false);
                  setSettingsOpen(false);
                }}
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

            {exportMenuOpen && (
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
                    setExportMenuOpen(false);
                    downloadMarkdownFile(state);
                    pushToast('success', '已导出 Markdown 讲义');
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
                    setExportMenuOpen(false);
                    setExportingPng(true);
                    try {
                      const ok = await exportBoardToPng(state, apiBase);
                      if (ok) {
                        pushToast('success', '已导出高清图片 (PNG)');
                      } else {
                        pushToast('error', '导出 PNG 图片失败');
                      }
                    } catch {
                      pushToast('error', '导出 PNG 图片失败');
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
                    setExportMenuOpen(false);
                    setExportingSvg(true);
                    try {
                      const ok = await downloadSvgFile(state, apiBase);
                      if (ok) {
                        pushToast('success', '已导出矢量图 (SVG)');
                      } else {
                        pushToast('warn', '已复制 SVG 代码至剪贴板');
                      }
                    } catch {
                      pushToast('error', '导出 SVG 矢量图失败');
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
                    setExportMenuOpen(false);
                    setExportingProject(true);
                    try {
                      const ok = await downloadProjectJsonFile(state, history, apiBase);
                      if (ok) {
                        pushToast('success', '已导出工程文件 (.syncspace.json)');
                      } else {
                        pushToast('warn', '已复制工程文件 JSON 至剪贴板');
                      }
                    } catch {
                      pushToast('error', '导出工程文件失败');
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
                    setExportMenuOpen(false);
                    importFileInputRef.current?.click();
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
        )}

        {/* Two Clean Icon Buttons: History & Settings */}
        <div
          className="glass-island"
          style={{
            height: 38,
            borderRadius: 9999,
            padding: '0 5px',
            display: 'flex',
            alignItems: 'center',
            gap: 3,
          }}
        >
          <button
            type="button"
            className="con-btn con-icon-btn"
            data-active={historyOpen ? 'true' : 'false'}
            onClick={() => {
              setHistoryOpen((v) => !v);
              setSettingsOpen(false);
            }}
            title={history.length > 0 ? `语义历史 (${history.length} 张卡片)` : '语义历史'}
            aria-label="历史"
          >
            <Clock size={15} />
            {history.length > 0 && !historyOpen && (
              <span
                style={{
                  position: 'absolute',
                  top: 4,
                  right: 4,
                  width: 5.5,
                  height: 5.5,
                  borderRadius: 999,
                  background: '#3279F9',
                  boxShadow: '0 0 0 1.5px #FFFFFF',
                }}
              />
            )}
          </button>

          <button
            type="button"
            className="con-btn con-icon-btn"
            data-active={settingsOpen ? 'true' : 'false'}
            onClick={() => {
              setSettingsOpen((v) => !v);
              setHistoryOpen(false);
            }}
            title="偏好与连接设置"
            aria-label="设置"
          >
            <SlidersHorizontal size={15} />
            {!settingsOpen && (
              <span
                style={{
                  position: 'absolute',
                  top: 4,
                  right: 4,
                  width: 5.5,
                  height: 5.5,
                  borderRadius: 999,
                  background: !connected
                    ? '#D93025'
                    : config.provider === 'host'
                    ? hostStatus.agyAvailable ||
                      mcpCapabilities.connected ||
                      hostStatus.mcpAppBridgeConnected ||
                      hostStatus.mcpConnected
                      ? '#188038'
                      : '#3279F9'
                    : config.provider === 'demo'
                    ? '#717580'
                    : config.hasApiKey
                    ? '#188038'
                    : '#B06000',
                  boxShadow: '0 0 0 1.5px #FFFFFF',
                }}
              />
            )}
          </button>
        </div>
      </div>

      {/* Camera-Synchronized Spatial World */}
      <div
        className="con-camera-world"
        style={{
          transform: `translate3d(${camera.panX}px, ${camera.panY}px, 0) scale(${camera.zoom})`,
        }}
      >
        {/* Ultra-Faint Corner Registration Ticks for the 1440×900 Primary Focus Zone (No Box Border!) */}
        <svg
          width={stageW}
          height={stageH}
          viewBox={`0 0 ${stageW} ${stageH}`}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            overflow: 'visible',
            pointerEvents: 'none',
            zIndex: 0,
          }}
        >
          <g stroke="rgba(29, 29, 31, 0.09)" strokeWidth={tickStroke} fill="none" strokeLinecap="round">
            {/* Top-Left */}
            <path d="M 0 12 L 0 0 L 12 0" />
            {/* Top-Right */}
            <path d={`M ${stageW - 12} 0 L ${stageW} 0 L ${stageW} 12`} />
            {/* Bottom-Left */}
            <path d={`M 0 ${stageH - 12} L 0 ${stageH} L 12 ${stageH}`} />
            {/* Bottom-Right */}
            <path d={`M ${stageW - 12} ${stageH} L ${stageW} ${stageH} L ${stageW} ${stageH - 12}`} />
          </g>
        </svg>

        {/* Layer 1A: Native Raster / Bitmap Layers Below Diagrams */}
        {rasterBelow.map((layer) => (
          <RasterLayerView key={layer.id} layer={layer} />
        ))}

        {/* Live Spatial Skeleton Placeholders (dissolve zone-by-zone as real elements land) */}
        <CanvasSkeletonOverlay
          active={isAiActive}
          phase={aiStatus.phase}
          isEmptyAtTurnStart={turnStartSnapshot.empty}
          newIdsInTurn={newIdsInTurn}
          state={state}
          anchorElementId={primarySelectedId}
          statusMessage={aiStatus.message}
        />

        {/* Layer 3: Omnimodal Spatial Elements */}
        {state &&
          orderedElements.map((el) => (
            <CardErrorBoundary
              key={el.id}
              element={el}
              onDelete={(id) => {
                send({ type: 'delete_elements', ids: [id], triggerAi: false });
                setSelectedIds((prev) => {
                  const next = new Set(prev);
                  next.delete(id);
                  return next;
                });
              }}
            >
              <BoardNodeCard
                element={el}
                boardId={state.id}
                apiBase={apiBase}
                zoom={camera.zoom}
                selected={selectedIds.has(el.id)}
                lockedByHuman={state.locks[el.id] === 'human'}
                freshAi={freshAiIds.has(el.id)}
                isStreamingTarget={isAiActive && streamToken.targetId === el.id}
                interactive={tool === 'select'}
                activeDragDelta={activeDrag && activeDrag.ids.has(el.id) ? activeDrag : null}
                onNodePointerDown={handleNodePointerDown}
                onLockStart={(id) => send({ type: 'lock', ids: [id] })}
                onLockEnd={(id) => send({ type: 'unlock', ids: [id] })}
                onResizeCommit={(elem, nextW, nextH) =>
                  send({
                    type: 'upsert_element',
                    element: { ...elem, w: nextW, h: nextH },
                    triggerAi: false,
                  })
                }
                onTextCommit={(elem, nextText) => {
                  let updated: BoardElement = elem;
                  if (elem.type === 'text') updated = { ...elem, text: nextText };
                  else if (elem.type === 'box' || elem.type === 'ellipse') updated = { ...elem, label: nextText };
                  else if (elem.type === 'card' || elem.type === 'step') updated = { ...elem, body: nextText };
                  else if (elem.type === 'formula') updated = { ...elem, tex: nextText };
                  else if (elem.type === 'frame') updated = { ...elem, markdown: nextText };
                  send({
                    type: 'upsert_element',
                    element: updated,
                    action: {
                      kind: 'text_edit',
                      summary: `用户修改了 ${elem.id} 的文字内容`,
                      elementIds: [elem.id],
                      targetIds: [elem.id],
                      text: nextText,
                    },
                    triggerAi: true,
                  });
                }}
                onDelete={(id) => {
                  send({ type: 'delete_elements', ids: [id], triggerAi: false });
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    next.delete(id);
                    return next;
                  });
                }}
                onRetryImage={(id) => send({ type: 'retry_image', id })}
                onInspectMedia={(item) => setInspectedMediaId(item.id)}
                onEditingChange={(id, isEditing) =>
                  setEditingNodeId((prev) => (isEditing ? id : prev === id ? null : prev))
                }
                onWidgetStateCommit={(elem, nextState) => {
                  if (elem.type !== 'widget') return;
                  send({
                    type: 'upsert_element',
                    element: { ...elem, state: nextState },
                    triggerAi: false,
                  });
                }}
              />
            </CardErrorBoundary>
          ))}

        {/* Layer 1B: Native Raster / Bitmap Layers Above Diagrams */}
        {rasterAbove.map((layer) => (
          <RasterLayerView key={layer.id} layer={layer} />
        ))}

        {/* Layer 2: Crisp Vector Connectors, Freehand Paths, Annotations, Snap Guides & Marquee */}
        {state && (
          <VectorOverlaySvg
            state={state}
            zoom={camera.zoom}
            liveStroke={liveStroke}
            dragOffsets={activeDrag}
            snapGuides={snapGuides}
            marqueeRect={marqueeRect}
          />
        )}

        {/* Inline Direct Typing Input (Double-click anywhere or Right-click "在此处写字") */}
        {inlineInput && (
          <div
            data-ui-chrome="true"
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              transform: `translate3d(${inlineInput.x}px, ${inlineInput.y}px, 0)`,
              zIndex: 62,
            }}
          >
            <input
              autoFocus
              value={inlineInput.text}
              onChange={(e) => setInlineInput({ ...inlineInput, text: e.target.value })}
              onBlur={commitInlineInput}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitInlineInput();
                if (e.key === 'Escape') setInlineInput(null);
              }}
              placeholder="直接写下想法，回车落板..."
              style={{
                minWidth: 230,
                padding: '9px 13px',
                borderRadius: 10,
                border: '1.5px solid #0071E3',
                background: '#FFFFFF',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.08), 0 0 0 3px rgba(0, 113, 227, 0.12)',
                fontSize: 14.5,
                color: '#121317',
                outline: 'none',
                fontFamily: 'inherit',
              }}
            />
          </div>
        )}

        {/* Layer 4: ChatGPT-Style Spring Token Orb & Ephemeral Pointers */}
        <AICursorOverlay cursor={aiCursor} pointers={state?.pointers ?? []} streamToken={streamToken} />
      </div>

      {/* Editorial Antigravity-Style Empty Stage */}
      {isBoardEmpty && !isAiActive && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            paddingBottom: 92,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            zIndex: 45,
          }}
        >
          <div
            data-ui-chrome="true"
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            style={{
              pointerEvents: 'auto',
              width: 'min(680px, calc(100vw - 96px))',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 20,
              animation: 'node-materialize 280ms var(--ease-out) both',
            }}
          >
            {/* Brand Lockup */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
              <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <rect x="2.5" y="4.5" width="23" height="19" rx="6" fill="#FFFFFF" stroke="#121317" strokeWidth="1.6" />
                <path d="M8.5 17.5 L14 8.5 L19.5 17.5" stroke="#121317" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="14" cy="15.5" r="2.3" fill="#3279F9" />
              </svg>
              <span
                style={{
                  fontSize: 15.5,
                  fontWeight: 600,
                  color: '#121317',
                  letterSpacing: '-0.01em',
                }}
              >
                SyncSpace
              </span>
            </div>

            <div>
              <h1
                style={{
                  margin: 0,
                  fontFamily: 'var(--font-display)',
                  fontSize: 'clamp(28px, 3.4vw, 40px)',
                  fontWeight: 600,
                  letterSpacing: '-0.015em',
                  lineHeight: 1.22,
                  color: '#121317',
                  textWrap: 'balance',
                }}
              >
                和 AI 共用一块会思考的白板
              </h1>
              <p
                style={{
                  margin: '12px auto 0',
                  maxWidth: 460,
                  fontSize: 15,
                  color: '#45474D',
                  lineHeight: 1.65,
                  letterSpacing: 0,
                  textWrap: 'pretty',
                }}
              >
                在下方直接输入、在左侧圈选涂画，或双击空白处写字——AI 实时把推导、图示与结构铺在画板上。
              </p>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 4 }}>
              {STARTER_CHIPS.map((chip, idx) => (
                <button
                  key={chip}
                  type="button"
                  className={`con-btn ${idx === 0 ? 'con-pill-primary' : 'con-pill-secondary'}`}
                  onClick={() => handleThinkingSubmit(chip)}
                  style={{
                    padding: '9px 16px',
                    fontSize: 13,
                    fontWeight: 500,
                    letterSpacing: 0,
                  }}
                >
                  <span>{chip}</span>
                  {idx === 0 && <ArrowUpRight size={14} />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Left-Edge Minimal Vertical Tool Rail */}
      <ToolDock
        tool={tool}
        color={color}
        brushKind={brushKind}
        strokeWidth={strokeWidth}
        embedded={isEmbedded}
        onToolChange={setTool}
        onColorChange={setColor}
        onBrushKindChange={setBrushKind}
        onStrokeWidthChange={setStrokeWidth}
        onImageFile={handleImageBlob}
      />

      {/* Always-Available Unified Bottom Thinking Composer + Native Model & Effort Picker */}
      <ThinkingBar
        inputRef={thinkingInputRef}
        aiPhase={aiStatus.phase}
        config={config}
        localModels={localModels}
        hostStatus={hostStatus}
        selectedCount={selectedIds.size}
        selectedLabel={primarySelectedLabel}
        embedded={isEmbedded}
        onClearSelection={() => setSelectedIds(new Set())}
        onSelectModelAndEffort={(partial) => saveConfig(partial, { silent: true })}
        onRefreshModels={() => refreshLocalModels(true)}
        onOpenAdvancedSettings={() => {
          setSettingsOpen(true);
          setHistoryOpen(false);
        }}
        onStopAi={() => send({ type: 'ai_stop' })}
        onSubmit={handleThinkingSubmit}
      />

      {/* Bottom-Right Zoom & Trackpad/Mouse Mode Pill */}
      <div
        data-ui-chrome="true"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="glass-island con-zoom-pill"
        style={{
          position: 'fixed',
          right: edgePadSide,
          bottom: edgePadBottom,
          zIndex: 72,
          height: 36,
          borderRadius: 9999,
          padding: '0 6px',
          display: 'flex',
          alignItems: 'center',
          gap: 2,
        }}
      >
        <button
          type="button"
          className="con-btn"
          onClick={handleFitView}
          onDoubleClick={(e) => {
            e.stopPropagation();
            resetZoom100();
          }}
          title="单击：全览适配 · 双击：重置 100%"
          style={{
            height: 28,
            padding: '0 9px',
            borderRadius: 9999,
            fontSize: 11.5,
            fontWeight: 500,
            color: '#45474D',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {Math.round(camera.zoom * 100)}%
        </button>

        <div style={{ width: 1, height: 14, background: 'rgba(33, 34, 38, 0.08)' }} />

        <button
          type="button"
          className="con-btn"
          onClick={handleCycleInputMode}
          title={inputModeTitle}
          aria-label={inputModeTitle}
          style={{
            height: 28,
            padding: '0 9px',
            borderRadius: 9999,
            fontSize: 11,
            fontWeight: 500,
            color: inputMode === 'auto' ? '#717580' : '#121317',
            gap: 4,
          }}
        >
          {effectiveInputDevice === 'mouse' ? <Mouse size={13.5} /> : <TrackpadIcon size={13.5} />}
          <span>{inputMode === 'auto' ? '自动' : inputMode === 'trackpad' ? '触控板' : '鼠标'}</span>
        </button>
      </div>

      {/* Floating Selection Toolbar */}
      {selectionToolbarData && (
        <SelectionToolbar
          x={selectionToolbarData.anchorX}
          y={selectionToolbarData.anchorY}
          selectedCount={selectionToolbarData.spatialIds.length}
          lockedByHuman={selectionToolbarData.lockedByHuman}
          activeColor={selectionToolbarData.primaryEl.color}
          onAiExplain={() =>
            send({
              type: 'quick_inject',
              text:
                selectionToolbarData.spatialIds.length > 1
                  ? `请聚焦详细解释这 ${selectionToolbarData.spatialIds.length} 个选中元素及其关联机制`
                  : '请聚焦详细解释这个元素及其上下游关键机制',
              nearId: selectionToolbarData.primaryEl.id,
              effort,
            })
          }
          onColorChange={(nextColor) => {
            const ops: BoardOp[] = selectionToolbarData.spatialIds.map((id) => ({
              op: 'style',
              id,
              color: nextColor,
            }));
            if (ops.length > 0) {
              send({ type: 'human_ops', ops, triggerAi: false });
            }
          }}
          onToggleLock={() => {
            const ids = selectionToolbarData.spatialIds;
            if (ids.length === 0) return;
            if (selectionToolbarData.lockedByHuman) {
              send({ type: 'unlock', ids });
              pushToast('info', '已解除防改锁定');
            } else {
              send({ type: 'lock', ids });
              pushToast('info', '已锁定防改，AI 不会修改选中内容');
            }
          }}
          onDuplicate={() => duplicateElements(selectionToolbarData.primaryEl.id)}
          onDelete={() => deleteSelection(selectionToolbarData.primaryEl.id)}
        />
      )}

      {/* High-Res Media / SVG Lightbox Modal */}
      <LightboxModal
        element={inspectedMediaId ? state?.elements[inspectedMediaId] ?? null : null}
        boardId={state?.id ?? 'default'}
        apiBase={apiBase}
        onClose={() => setInspectedMediaId(null)}
      />

      {/* Right-Click Tap Apple Frosted Glass Context Menu */}
      <ContextMenu
        menu={contextMenu}
        selectedCount={selectedIds.size}
        hasElements={!isBoardEmpty}
        onClose={() => setContextMenu(null)}
        onAiExplain={(targetId) =>
          send({
            type: 'quick_inject',
            text: '请聚焦详细解释这个元素及其上下游关键机制',
            nearId: targetId,
            effort,
          })
        }
        onCircleHighlight={(targetId) =>
          send({
            type: 'human_ops',
            ops: [
              {
                op: 'annotate',
                kind: 'circle',
                targetId,
                color: 'blue',
                label: '重点',
              },
            ],
            action: {
              kind: 'circle',
              summary: `用户圈出了 ${targetId} 作为重点`,
              elementIds: [targetId],
              targetIds: [targetId],
            },
            triggerAi: true,
          })
        }
        onDuplicate={(targetId) => duplicateElements(targetId)}
        onArchive={(targetId) => archiveElements(targetId)}
        onDelete={(targetId) => deleteSelection(targetId)}
        onAddTextAt={(worldPt) =>
          setInlineInput({ x: Math.round(worldPt.x), y: Math.round(worldPt.y), text: '' })
        }
        onOpenInjectAt={() => focusThinkingBar()}
        onResetZoom100={() => resetZoom100()}
        onFitView={handleFitView}
        onClearBoard={() => {
          send({ type: 'clear_board' });
          setSelectedIds(new Set());
        }}
      />

      {/* Right Translucent AI Semantic History Drawer */}
      <HistoryDrawer
        open={historyOpen}
        history={history}
        embedded={isEmbedded}
        onClose={() => setHistoryOpen(false)}
        onManualSnap={(title) => send({ type: 'history_snap', title })}
        onRestore={(cardId) => send({ type: 'history_restore', cardId })}
        onPull={(cardId) => send({ type: 'history_pull', cardId })}
      />

      {/* Gemini Live Engine & Local Plugin Settings Popover */}
      <SettingsPopover
        open={settingsOpen}
        config={config}
        telemetry={telemetry}
        hostStatus={hostStatus}
        mcpCapabilities={mcpCapabilities}
        apiBase={apiBase}
        embedded={isEmbedded}
        onClose={() => setSettingsOpen(false)}
        onSave={saveConfig}
        onToast={pushToast}
      />

      {/* Subtle Floating Toasts */}
      <div
        style={{
          position: 'fixed',
          top: isEmbedded ? 54 : 60,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 95,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
          pointerEvents: 'none',
        }}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="glass-island popover-enter"
            style={{
              padding: '6px 13px',
              borderRadius: 12,
              fontSize: 12,
              fontWeight: 500,
              color: t.level === 'error' ? '#D70015' : t.level === 'success' ? '#1B6B2F' : '#121317',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {t.level === 'success' ? (
              <Check size={12.5} color="#248A3D" />
            ) : t.level === 'info' ? (
              <Info size={12.5} color="#0071E3" />
            ) : (
              <RotateCcw size={12.5} />
            )}
            <span>{t.text}</span>
          </div>
        ))}
      </div>

      <input
        ref={importFileInputRef}
        type="file"
        accept=".json,.syncspace.json,application/json"
        style={{ display: 'none' }}
        onChange={handleImportProjectFile}
      />
    </div>
  );
};
