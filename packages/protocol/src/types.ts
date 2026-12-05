export type Author = 'human' | 'ai';

export interface Point {
  x: number;
  y: number;
  p?: number; // optional pressure 0..1
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PositionSpec {
  kind: 'abs' | 'rel' | 'in' | 'auto';
  x?: number;
  y?: number;
  dir?: 'right' | 'left' | 'below' | 'above' | 'near';
  refId?: string;
  gap?: number;
}

export interface BaseElement {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  color: string;
  opacity: number;
  parentFrameId?: string;
  author: Author;
  batchId?: string;
  createdAt: number;
  updatedAt: number;
}

export type ElementType =
  | 'text'
  | 'card'
  | 'frame'
  | 'box'
  | 'ellipse'
  | 'path'
  | 'connector'
  | 'annotation'
  | 'image'
  | 'raster'
  | 'formula'
  | 'svg'
  | 'step'
  | 'widget';

export interface TextElement extends BaseElement {
  type: 'text';
  text: string;
  size: 's' | 'm' | 'l';
  variant: 'plain' | 'pill' | 'callout' | 'margin';
  anchorId?: string;
}

export interface CardElement extends BaseElement {
  type: 'card';
  title: string;
  body: string;
  tags?: string[];
}

export interface FrameElement extends BaseElement {
  type: 'frame';
  title: string;
  kind: 'doc' | 'stage' | 'group' | 'reply';
  markdown?: string;
}

export interface BoxElement extends BaseElement {
  type: 'box';
  label: string;
  fillStyle: 'soft' | 'solid' | 'none';
  strokeWidth: number;
  radius?: number;
}

export interface EllipseElement extends BaseElement {
  type: 'ellipse';
  label: string;
  fillStyle: 'soft' | 'solid' | 'none';
  strokeWidth: number;
}

export interface PathElement extends BaseElement {
  type: 'path';
  points: Point[]; // relative to (x, y)
  strokeWidth: number;
  smooth: boolean;
  closed: boolean;
}

export interface ConnectorElement extends BaseElement {
  type: 'connector';
  fromId: string;
  toId: string;
  label?: string;
  lineStyle: 'solid' | 'dash';
  bidirectional: boolean;
}

export interface AnnotationElement extends BaseElement {
  type: 'annotation';
  kind: 'circle' | 'underline' | 'highlight';
  targetId?: string;
  label?: string;
  radius?: number;
}

export interface ImageMask {
  mode: 'reveal' | 'dim';
  x: number;
  y: number;
  w: number;
  h: number;
  r?: number;
}

export interface ImageElement extends BaseElement {
  type: 'image';
  blobHash?: string;
  dataUrl?: string;
  sourceUrl?: string;
  query?: string;
  loadStatus?: 'loading' | 'ready' | 'error';
  loadError?: string;
  naturalW: number;
  naturalH: number;
  crop?: Rect;
  masks?: ImageMask[];
  caption?: string;
}

export type RasterBrushKind =
  | 'pencil'
  | 'marker'
  | 'highlighter'
  | 'airbrush'
  | 'watercolor'
  | 'chalk'
  | 'eraser';

export type RasterOp =
  | {
      kind: 'brush';
      brush: RasterBrushKind;
      color: string;
      width: number;
      alpha: number;
      points: Point[]; // local to raster layer (0..w, 0..h)
    }
  | {
      kind: 'grad';
      mode: 'linear' | 'radial';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      c1: string;
      c2: string;
      alpha: number;
    }
  | {
      kind: 'heat';
      spots: Array<{ x: number; y: number; r: number; v: number }>;
      alpha: number;
    }
  | {
      kind: 'fill';
      x: number;
      y: number;
      color: string;
      tolerance: number;
    }
  | {
      kind: 'erase';
      width: number;
      points: Point[];
    };

export interface RasterLayerElement extends BaseElement {
  type: 'raster';
  ops: RasterOp[];
  blobHash?: string;
  layerPosition: 'below' | 'above';
}

export interface FormulaElement extends BaseElement {
  type: 'formula';
  tex: string;
  caption?: string;
  display?: 'block' | 'inline';
}

export interface SvgElement extends BaseElement {
  type: 'svg';
  title?: string;
  markup: string;
}

export interface StepElement extends BaseElement {
  type: 'step';
  indexLabel: string;
  title: string;
  body: string;
}

export type WidgetKind = 'plot' | 'table' | 'stepper';

export interface WidgetParamSpec {
  name: string;
  label?: string;
  min: number;
  max: number;
  step?: number;
  defaultValue: number;
}

export interface PlotCurveSpec {
  id?: string;
  label?: string;
  expr: string;
  color?: string;
  dashed?: boolean;
}

export interface PlotWidgetSpec {
  kind: 'plot';
  xLabel?: string;
  yLabel?: string;
  xRange: [number, number];
  yRange?: [number, number];
  params: WidgetParamSpec[];
  curves: PlotCurveSpec[];
  marker?: {
    xExpr: string;
    yExpr: string;
    label?: string;
    color?: string;
  };
  caption?: string;
}

export interface TableColumnSpec {
  key: string;
  label: string;
  align?: 'left' | 'center' | 'right';
  numeric?: boolean;
}

export interface TableWidgetSpec {
  kind: 'table';
  columns: TableColumnSpec[];
  rows: Array<Record<string, string | number | boolean>>;
  searchable?: boolean;
  defaultSortKey?: string;
  defaultSortDir?: 'asc' | 'desc';
  caption?: string;
}

export interface StepperStageSpec {
  label?: string;
  title: string;
  body: string;
  formula?: string;
  highlights?: Array<{ key: string; value: string }>;
}

export interface StepperWidgetSpec {
  kind: 'stepper';
  steps: StepperStageSpec[];
  caption?: string;
}

export type WidgetSpec = PlotWidgetSpec | TableWidgetSpec | StepperWidgetSpec;

export interface WidgetInteractiveState {
  params?: Record<string, number>;
  sortKey?: string;
  sortDir?: 'asc' | 'desc';
  filterQuery?: string;
  stepIndex?: number;
}

export interface WidgetElement extends BaseElement {
  type: 'widget';
  title: string;
  widgetKind: WidgetKind;
  spec: WidgetSpec;
  state: WidgetInteractiveState;
}

export type BoardElement =
  | TextElement
  | CardElement
  | FrameElement
  | BoxElement
  | EllipseElement
  | PathElement
  | ConnectorElement
  | AnnotationElement
  | ImageElement
  | RasterLayerElement
  | FormulaElement
  | SvgElement
  | StepElement
  | WidgetElement;

export interface EphemeralPointer {
  id: string;
  x: number;
  y: number;
  targetId?: string;
  label?: string;
  color: string;
  expiresAt: number;
}

export interface ViewportCamera {
  panX: number;
  panY: number;
  zoom: number;
}

export interface HistoryCard {
  id: string;
  boardId: string;
  kind: 'full_board' | 'snippet';
  title: string;
  summary: string;
  tags: string[];
  author: Author;
  createdAt: number;
  elementCount: number;
  elements: BoardElement[];
  thumbnailHash?: string;
  thumbnailDataUrl?: string;
  archivedIds?: string[];
}

export interface BoardState {
  id: string;
  title: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  stageRect: Rect;
  elements: Record<string, BoardElement>;
  order: string[];
  pointers: EphemeralPointer[];
  locks: Record<string, Author>;
  lastBatchIds: string[];
}

export interface BoardSummary {
  id: string;
  title: string;
  elementCount: number;
  historyCount: number;
  updatedAt: number;
}

export interface SyncSpaceProjectFile {
  format: 'syncspace-board';
  schemaVersion: 1;
  exportedAt: number;
  board: {
    title: string;
    stageRect: Rect;
    elements: Record<string, BoardElement>;
    order: string[];
  };
  history?: HistoryCard[];
}

// ---------- SyncDSL Operations ----------

export type BoardOp =
  | {
      op: 'text';
      id: string;
      text: string;
      pos: PositionSpec;
      color?: string;
      size?: 's' | 'm' | 'l';
      variant?: 'plain' | 'pill' | 'callout' | 'margin';
      anchorId?: string;
    }
  | {
      op: 'formula';
      id: string;
      tex: string;
      caption?: string;
      pos: PositionSpec;
      color?: string;
      w?: number;
    }
  | {
      op: 'svg';
      id: string;
      title?: string;
      markup: string;
      append?: boolean;
      pos: PositionSpec;
      w?: number;
      h?: number;
      color?: string;
    }
  | {
      op: 'widget';
      id: string;
      widgetKind: WidgetKind;
      title: string;
      spec: WidgetSpec;
      state?: WidgetInteractiveState;
      pos: PositionSpec;
      w?: number;
      h?: number;
      color?: string;
    }
  | {
      op: 'step';
      id: string;
      indexLabel: string;
      title: string;
      body: string;
      pos: PositionSpec;
      w?: number;
      color?: string;
    }
  | {
      op: 'card';
      id: string;
      title: string;
      body: string;
      pos: PositionSpec;
      w?: number;
      color?: string;
    }
  | {
      op: 'frame';
      id: string;
      title: string;
      pos: PositionSpec;
      w?: number;
      h?: number;
      kind?: 'doc' | 'stage' | 'group' | 'reply';
      color?: string;
    }
  | {
      op: 'doc';
      id: string; // frame id or doc id
      frameId?: string;
      markdown: string;
      append?: boolean;
    }
  | {
      op: 'box';
      id: string;
      label: string;
      pos: PositionSpec;
      w?: number;
      h?: number;
      color?: string;
      fillStyle?: 'soft' | 'solid' | 'none';
    }
  | {
      op: 'ellipse';
      id: string;
      label: string;
      pos: PositionSpec;
      w?: number;
      h?: number;
      color?: string;
      fillStyle?: 'soft' | 'solid' | 'none';
    }
  | {
      op: 'path';
      id: string;
      pos: PositionSpec;
      points: Point[];
      color?: string;
      strokeWidth?: number;
      smooth?: boolean;
      closed?: boolean;
    }
  | {
      op: 'connect';
      id?: string;
      fromId: string;
      toId: string;
      label?: string;
      lineStyle?: 'solid' | 'dash';
      color?: string;
      bidirectional?: boolean;
    }
  | {
      op: 'annotate';
      id?: string;
      kind: 'circle' | 'underline' | 'highlight';
      targetId?: string;
      pos?: PositionSpec;
      radius?: number;
      color?: string;
      label?: string;
    }
  | {
      op: 'pointer';
      targetId?: string;
      pos?: PositionSpec;
      label?: string;
      ttlMs?: number;
      color?: string;
    }
  | {
      op: 'focus';
      targetId: string;
    }
  | {
      op: 'rlayer';
      id: string;
      pos: PositionSpec;
      w?: number;
      h?: number;
      layerPosition?: 'below' | 'above';
    }
  | {
      op: 'raster_op';
      layerId: string;
      rasterOp: RasterOp;
    }
  | {
      op: 'mask';
      imageId: string;
      mask: ImageMask;
    }
  | {
      op: 'crop';
      imageId: string;
      rect: Rect;
    }
  | {
      op: 'image';
      id: string;
      src: string;
      pos: PositionSpec;
      w?: number;
      h?: number;
      caption?: string;
      color?: string;
    }
  | {
      op: 'move';
      id: string;
      pos: PositionSpec;
    }
  | {
      op: 'style';
      id: string;
      color?: string;
      opacity?: number;
      w?: number;
      h?: number;
    }
  | {
      op: 'txt';
      id: string;
      text: string;
      append?: boolean;
    }
  | {
      op: 'remove';
      ids: string[];
    }
  | {
      op: 'layout';
      ids: string[];
      mode: 'row' | 'col' | 'grid' | 'tree';
      gap?: number;
    }
  | {
      op: 'snap';
      title: string;
      summary?: string;
      tags?: string[];
    }
  | {
      op: 'archive';
      ids: string[];
      title: string;
      summary?: string;
      clear?: boolean;
    };

// ---------- Perception, AI Status & Telemetry ----------

export interface UserActionEvent {
  id: string;
  timestamp: number;
  kind:
    | 'quick_inject'
    | 'text_add'
    | 'text_edit'
    | 'move'
    | 'circle'
    | 'arrow'
    | 'freehand'
    | 'raster_paint'
    | 'image_paste'
    | 'delete';
  summary: string;
  elementIds: string[];
  targetIds?: string[];
  text?: string;
  bounds?: Rect;
  needsVisionRoi?: boolean;
}

export interface PerceptionPacket {
  boardId: string;
  boardVersion: number;
  compactBoardState: string;
  recentActions: UserActionEvent[];
  lockedIds: string[];
  midFlightInjection?: string;
  roiImageBase64?: string;
  roiBounds?: Rect;
}

export type AIStatusPhase =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'drawing'
  | 'replanning'
  | 'reviewing'
  | 'archiving'
  | 'error';

export interface AICursorState {
  visible: boolean;
  x: number;
  y: number;
  label?: string;
  accent?: string;
  phase: AIStatusPhase;
}

export interface TokenTelemetry {
  lastInputTokens: number;
  lastOutputTokens: number;
  lastOpsCount: number;
  lastTtftMs: number;
  sessionTotalTokens: number;
  sessionTotalOps: number;
  provider: string;
  model: string;
  lastSelfCheckRan?: boolean;
  lastSelfCheckDurationMs?: number;
  lastSelfCheckInputTokens?: number;
  lastSelfCheckOutputTokens?: number;
  lastSelfCheckOpsCount?: number;
}

export type ModelEffort = 'off' | 'low' | 'medium' | 'high' | 'xhigh';

export interface LocalModelFamily {
  id: string;
  label: string;
  badge?: string;
  providerGroup: 'google' | 'claude' | 'orchestrator' | 'other';
  efforts: ModelEffort[];
  slugsByEffort: Partial<Record<ModelEffort, string>>;
  defaultSlug: string;
}

export interface LocalModelCatalog {
  available: boolean;
  source: 'agy' | 'fallback';
  agyPath?: string;
  families: LocalModelFamily[];
  defaultModelId: string;
  defaultEffort: ModelEffort;
}

export interface HostConnectionStatus {
  mcpConnected: boolean;
  mcpClientName?: string;
  mcpSupportsSampling: boolean;
  mcpAppBridgeConnected?: boolean;
  activeWatchers: number;
  antigravityApiAvailable: boolean;
  agyAvailable?: boolean;
  agyWarm?: boolean;
  agyModelSlug?: string;
}

export interface ProviderConfig {
  provider: 'host' | 'gemini' | 'openai' | 'anthropic' | 'ollama' | 'demo';
  model: string;
  effort?: ModelEffort;
  hostMessageTarget?: 'background' | 'current';
  apiKey?: string;
  baseUrl?: string;
  webSearch?: boolean;
  visualSelfCheck?: boolean;
  autoRespond: boolean;
  debounceMs: number;
}

// ---------- WebSocket Protocol ----------

export type WsServerMessage =
  | {
      type: 'init';
      state: BoardState;
      history: HistoryCard[];
      boards: BoardSummary[];
      config: Omit<ProviderConfig, 'apiKey'> & { hasApiKey: boolean };
      telemetry: TokenTelemetry;
      hostStatus: HostConnectionStatus;
      localModels?: LocalModelCatalog;
    }
  | { type: 'state_patch'; state: BoardState; opsApplied?: BoardOp[]; batchId?: string; focusTargetId?: string }
  | { type: 'ai_cursor'; cursor: AICursorState }
  | { type: 'ai_status'; phase: AIStatusPhase; message?: string }
  | {
      type: 'ai_stream_token';
      active: boolean;
      targetId?: string;
      kind?: 'thinking' | 'doc' | 'svg' | 'formula' | 'step' | 'text' | 'diagram';
      previewText?: string;
      tokenCount: number;
    }
  | { type: 'history_updated'; history: HistoryCard[] }
  | { type: 'boards_updated'; boards: BoardSummary[] }
  | { type: 'telemetry'; telemetry: TokenTelemetry }
  | { type: 'host_status'; hostStatus: HostConnectionStatus }
  | { type: 'models_updated'; localModels: LocalModelCatalog }
  | {
      type: 'host_dispatch';
      dispatchId: string;
      prompt: string;
      effort: ModelEffort;
      compactContext: string;
      urgent: boolean;
      target: 'background' | 'current';
    }
  | { type: 'request_roi'; requestId: string; rect: Rect }
  | { type: 'toast'; level: 'info' | 'success' | 'warn' | 'error'; text: string };

export type WsClientMessage =
  | { type: 'human_ops'; ops: BoardOp[]; action?: Omit<UserActionEvent, 'id' | 'timestamp'>; triggerAi?: boolean }
  | { type: 'upsert_element'; element: BoardElement; action?: Omit<UserActionEvent, 'id' | 'timestamp'>; triggerAi?: boolean }
  | { type: 'delete_elements'; ids: string[]; triggerAi?: boolean }
  | { type: 'clear_board' }
  | { type: 'raster_stroke'; layerId: string; rasterOp: RasterOp; bounds?: Rect; createIfMissing?: boolean; triggerAi?: boolean }
  | { type: 'paste_image'; dataUrl: string; x: number; y: number; w: number; h: number; naturalW: number; naturalH: number; caption?: string; triggerAi?: boolean }
  | { type: 'quick_inject'; text: string; nearId?: string; pos?: Point; roiImageBase64?: string; effort?: ModelEffort }
  | { type: 'lock'; ids: string[] }
  | { type: 'unlock'; ids: string[] }
  | { type: 'undo' }
  | { type: 'undo_ai_batch' }
  | { type: 'redo' }
  | { type: 'ai_stop' }
  | { type: 'ai_trigger'; prompt?: string; roiImageBase64?: string; effort?: ModelEffort }
  | {
      type: 'ui_hello';
      isMcpApp: boolean;
      canSendMessage: boolean;
      canUpdateModelContext: boolean;
    }
  | {
      type: 'host_bridge_ack';
      dispatchId: string;
      delivered: boolean;
      channel: 'mcp_app_message' | 'mcp_app_context' | 'none';
      clientLabel?: string;
      error?: string;
    }
  | { type: 'history_snap'; title: string; summary?: string; thumbnailDataUrl?: string }
  | { type: 'history_restore'; cardId: string }
  | { type: 'history_pull'; cardId: string; offsetX?: number; offsetY?: number }
  | { type: 'board_switch'; boardId: string }
  | { type: 'board_create'; title: string }
  | { type: 'board_rename'; boardId: string; title: string }
  | { type: 'board_delete'; boardId: string }
  | { type: 'board_import'; project: SyncSpaceProjectFile }
  | { type: 'roi_response'; requestId: string; dataUrl: string }
  | { type: 'retry_image'; id: string }
  | { type: 'tidy_layout' };
