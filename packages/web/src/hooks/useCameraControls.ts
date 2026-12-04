import { useCallback, useEffect, useRef, useState } from 'react';
import type { Point, Rect, ViewportCamera } from '@syncspace/protocol';

export type InputDeviceMode = 'auto' | 'trackpad' | 'mouse';

export interface ContextMenuTrigger {
  clientX: number;
  clientY: number;
  worldPoint: Point;
  targetElementId: string | null;
}

interface UseCameraControlsOptions {
  viewportRef: React.RefObject<HTMLDivElement | null>;
  stageRect?: Rect;
  onContextMenuTrigger?: (info: ContextMenuTrigger) => void;
  onAnyCameraMove?: () => void;
}

interface WebKitGestureEvent extends UIEvent {
  scale: number;
  rotation: number;
  clientX: number;
  clientY: number;
}

const MIN_ZOOM = 0.28;
const MAX_ZOOM = 2.8;
const RIGHT_DRAG_THRESHOLD = 5;
const STORAGE_KEY = 'syncspace:input-mode';

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

function readStoredInputMode(): InputDeviceMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto' || raw === 'trackpad' || raw === 'mouse') return raw;
  } catch {
    // Sandboxed iframe (MCP App) may block localStorage
  }
  return 'auto';
}

function writeStoredInputMode(mode: InputDeviceMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors in sandboxed iframes
  }
}

function computeInitialFitCamera(stageW = 1440, stageH = 900): ViewportCamera {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const padX = vw < 700 ? 32 : 76;
  const padY = vh < 600 ? 84 : 132;
  const fitZoom = Math.min(1, Math.max(0.45, Math.min((vw - padX) / stageW, (vh - padY) / stageH)));
  return {
    panX: Math.round((vw - stageW * fitZoom) / 2),
    panY: Math.round((vh - stageH * fitZoom) / 2),
    zoom: Number(fitZoom.toFixed(3)),
  };
}

/**
 * Detects whether a WheelEvent originates from a discrete physical mouse scroll wheel
 * versus a continuous macOS/precision trackpad.
 */
function isPhysicalMouseWheel(e: WheelEvent, mode: InputDeviceMode): boolean {
  if (mode === 'mouse') return true;
  if (mode === 'trackpad') return false;
  return (
    e.deltaMode !== 0 ||
    (e.deltaX === 0 && Math.abs(e.deltaY) >= 48 && Math.abs(e.deltaY) % 1 === 0)
  );
}

/**
 * Checks whether the event originated inside a scrollable inner container
 * (such as an explanation markdown frame or history drawer) that can scroll vertically.
 */
function isInsideScrollableTarget(target: EventTarget | null, deltaY: number): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('[data-ui-chrome="true"]')) return true;

  let el: HTMLElement | null = target;
  while (el) {
    if (el.dataset.scrollable === 'true') {
      const canScrollUp = el.scrollTop > 0;
      const canScrollDown = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      if ((deltaY < 0 && canScrollUp) || (deltaY > 0 && canScrollDown)) {
        return true;
      }
      if (el.scrollHeight > el.clientHeight + 2) {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Silky Apple-fluid camera controls supporting:
 * - Trackpad: 2-finger smooth pan + 2-finger pinch zoom (ctrlKey wheel AND Safari WebKit gesture events)
 * - Physical Mouse: smooth cursor-anchored wheel zoom + Shift+Wheel horizontal pan
 * - Universal Panning: Right-button drag (> 5px) OR Middle-button drag from anywhere on canvas
 * - Right-click Tap (< 5px): triggers custom glass ContextMenu while suppressing native menu
 * - Interruptible smooth camera transitions (fit, reset 100%, focus target)
 */
export function useCameraControls({
  viewportRef,
  stageRect,
  onContextMenuTrigger,
  onAnyCameraMove,
}: UseCameraControlsOptions) {
  const stageW = stageRect?.w ?? 1440;
  const stageH = stageRect?.h ?? 900;

  const [camera, setCamera] = useState<ViewportCamera>(() => computeInitialFitCamera(stageW, stageH));
  const [inputMode, setInputModeState] = useState<InputDeviceMode>(() => readStoredInputMode());
  const [detectedDevice, setDetectedDevice] = useState<'trackpad' | 'mouse'>('trackpad');
  const [isPanning, setIsPanning] = useState(false);

  const cameraRef = useRef<ViewportCamera>(camera);
  cameraRef.current = camera;

  const inputModeRef = useRef<InputDeviceMode>(inputMode);
  inputModeRef.current = inputMode;

  const onContextMenuRef = useRef(onContextMenuTrigger);
  onContextMenuRef.current = onContextMenuTrigger;

  const onAnyCameraMoveRef = useRef(onAnyCameraMove);
  onAnyCameraMoveRef.current = onAnyCameraMove;

  // Interruptible camera animation state (used by fit/reset/focus AND smooth mouse-wheel zoom)
  const animRef = useRef<{
    rafId: number;
    kind: 'none' | 'camera' | 'wheelZoom';
    targetCamera?: ViewportCamera;
    targetZoom?: number;
    animSpeed?: number;
    anchorSx?: number;
    anchorSy?: number;
    lastTs: number;
  }>({ rafId: 0, kind: 'none', lastTs: 0 });

  const stopCameraAnimation = useCallback(() => {
    const a = animRef.current;
    if (a.rafId) {
      cancelAnimationFrame(a.rafId);
      a.rafId = 0;
    }
    a.kind = 'none';
  }, []);

  const setInputMode = useCallback((next: InputDeviceMode) => {
    setInputModeState(next);
    inputModeRef.current = next;
    writeStoredInputMode(next);
  }, []);

  const cycleInputMode = useCallback((): InputDeviceMode => {
    const order: InputDeviceMode[] = ['auto', 'trackpad', 'mouse'];
    const idx = order.indexOf(inputModeRef.current);
    const next = order[(idx + 1) % order.length];
    setInputMode(next);
    return next;
  }, [setInputMode]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): Point => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const sx = clientX - (rect?.left ?? 0);
      const sy = clientY - (rect?.top ?? 0);
      const c = cameraRef.current;
      return {
        x: (sx - c.panX) / c.zoom,
        y: (sy - c.panY) / c.zoom,
      };
    },
    [viewportRef]
  );

  // Smooth, interruptible camera transition (exponential ease-out toward target)
  const animateCameraTo = useCallback(
    (target: ViewportCamera, speed = 13) => {
      stopCameraAnimation();
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) {
        setCamera(target);
        return;
      }

      const anim = animRef.current;
      anim.kind = 'camera';
      anim.targetCamera = target;
      anim.animSpeed = speed;
      anim.lastTs = performance.now();

      const step = (now: number) => {
        if (anim.kind !== 'camera' || !anim.targetCamera) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - anim.lastTs) / 1000));
        anim.lastTs = now;
        const t = 1 - Math.exp(-(anim.animSpeed ?? 13) * dt);
        const curr = cameraRef.current;
        const dest = anim.targetCamera;

        const nextPanX = curr.panX + (dest.panX - curr.panX) * t;
        const nextPanY = curr.panY + (dest.panY - curr.panY) * t;
        const nextZoom = curr.zoom + (dest.zoom - curr.zoom) * t;

        const done =
          Math.abs(dest.panX - nextPanX) < 0.35 &&
          Math.abs(dest.panY - nextPanY) < 0.35 &&
          Math.abs(dest.zoom - nextZoom) < 0.001;

        if (done) {
          setCamera(dest);
          anim.kind = 'none';
          anim.rafId = 0;
        } else {
          setCamera({ panX: nextPanX, panY: nextPanY, zoom: nextZoom });
          anim.rafId = requestAnimationFrame(step);
        }
      };

      anim.rafId = requestAnimationFrame(step);
    },
    [stopCameraAnimation]
  );

  // Instant cursor-anchored zoom (used for trackpad pinch & Safari gesture)
  const applyZoomAtClientPoint = useCallback(
    (nextZoomRaw: number, clientX: number, clientY: number) => {
      stopCameraAnimation();
      const rect = viewportRef.current?.getBoundingClientRect();
      const sx = clientX - (rect?.left ?? 0);
      const sy = clientY - (rect?.top ?? 0);
      const c = cameraRef.current;
      const nextZoom = clampZoom(nextZoomRaw);
      const wx = (sx - c.panX) / c.zoom;
      const wy = (sy - c.panY) / c.zoom;
      setCamera({
        zoom: nextZoom,
        panX: sx - wx * nextZoom,
        panY: sy - wy * nextZoom,
      });
    },
    [stopCameraAnimation, viewportRef]
  );

  // Smooth cursor-anchored zoom for discrete physical mouse wheel clicks
  const smoothZoomTowardCursor = useCallback(
    (factor: number, clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const sx = clientX - (rect?.left ?? 0);
      const sy = clientY - (rect?.top ?? 0);
      const anim = animRef.current;

      const baseZoom = anim.kind === 'wheelZoom' && anim.targetZoom ? anim.targetZoom : cameraRef.current.zoom;
      anim.targetZoom = clampZoom(baseZoom * factor);
      anim.anchorSx = sx;
      anim.anchorSy = sy;

      if (anim.kind === 'wheelZoom' && anim.rafId) return;

      stopCameraAnimation();
      anim.kind = 'wheelZoom';
      anim.targetZoom = clampZoom(baseZoom * factor);
      anim.anchorSx = sx;
      anim.anchorSy = sy;
      anim.lastTs = performance.now();

      const step = (now: number) => {
        if (anim.kind !== 'wheelZoom' || anim.targetZoom === undefined) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - anim.lastTs) / 1000));
        anim.lastTs = now;
        const curr = cameraRef.current;
        const destZoom = anim.targetZoom;
        const ax = anim.anchorSx ?? window.innerWidth / 2;
        const ay = anim.anchorSy ?? window.innerHeight / 2;

        const t = 1 - Math.exp(-22 * dt);
        const nextZoom = Math.abs(destZoom - curr.zoom) < 0.0012 ? destZoom : curr.zoom + (destZoom - curr.zoom) * t;
        const wx = (ax - curr.panX) / curr.zoom;
        const wy = (ay - curr.panY) / curr.zoom;

        setCamera({
          zoom: nextZoom,
          panX: ax - wx * nextZoom,
          panY: ay - wy * nextZoom,
        });

        if (nextZoom === destZoom) {
          anim.kind = 'none';
          anim.rafId = 0;
        } else {
          anim.rafId = requestAnimationFrame(step);
        }
      };

      anim.rafId = requestAnimationFrame(step);
    },
    [stopCameraAnimation, viewportRef]
  );

  const fitToRect = useCallback(
    (bounds?: Rect | null, animate = true, opts?: { maxZoom?: number; speed?: number }) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const vw = rect?.width || window.innerWidth;
      const vh = rect?.height || window.innerHeight;
      const target = bounds ?? { x: 0, y: 0, w: stageW, h: stageH };
      const insetLeft = vw >= 700 ? 88 : 36;
      const insetRight = vw >= 700 ? 48 : 24;
      const insetTop = vh >= 600 ? 64 : 52;
      const insetBottom = vh >= 600 ? 92 : 76;
      const usableW = Math.max(220, vw - insetLeft - insetRight);
      const usableH = Math.max(160, vh - insetTop - insetBottom);
      const centerX = insetLeft + usableW / 2;
      const centerY = insetTop + usableH / 2;
      const fitZoom = clampZoom(
        Math.min(
          opts?.maxZoom ?? 1.08,
          Math.min(usableW / Math.max(280, target.w), usableH / Math.max(200, target.h))
        )
      );
      const next: ViewportCamera = {
        zoom: Number(fitZoom.toFixed(3)),
        panX: Math.round(centerX - (target.x + target.w / 2) * fitZoom),
        panY: Math.round(centerY - (target.y + target.h / 2) * fitZoom),
      };
      if (animate) animateCameraTo(next, opts?.speed ?? 12);
      else setCamera(next);
    },
    [animateCameraTo, stageH, stageW, viewportRef]
  );

  const resetZoom100 = useCallback(
    (centerWorld?: Point, animate = true) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const vw = rect?.width || window.innerWidth;
      const vh = rect?.height || window.innerHeight;
      const cx = centerWorld?.x ?? stageW / 2;
      const cy = centerWorld?.y ?? stageH / 2;
      const next: ViewportCamera = {
        zoom: 1,
        panX: Math.round(vw / 2 - cx),
        panY: Math.round(vh / 2 - cy),
      };
      if (animate) animateCameraTo(next);
      else setCamera(next);
    },
    [animateCameraTo, stageH, stageW, viewportRef]
  );

  const focusOnWorldPoint = useCallback(
    (wx: number, wy: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const vw = rect?.width || window.innerWidth;
      const vh = rect?.height || window.innerHeight;
      const c = cameraRef.current;
      animateCameraTo({
        ...c,
        panX: Math.round(vw / 2 - wx * c.zoom),
        panY: Math.round(vh / 2 - wy * c.zoom),
      });
    },
    [animateCameraTo, viewportRef]
  );

  const zoomByStep = useCallback(
    (direction: 'in' | 'out') => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const cx = (rect?.left ?? 0) + (rect?.width ?? window.innerWidth) / 2;
      const cy = (rect?.top ?? 0) + (rect?.height ?? window.innerHeight) / 2;
      smoothZoomTowardCursor(direction === 'in' ? 1.22 : 1 / 1.22, cx, cy);
    },
    [smoothZoomTowardCursor, viewportRef]
  );

  // Native non-passive Wheel + Safari WebKit Gesture + Universal Right/Middle Pan + Context Menu
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    // 1) Wheel (Trackpad 2-finger pan, Trackpad pinch ctrlKey, Physical Mouse zoom & Shift+Wheel)
    const onWheel = (e: WheelEvent) => {
      // Allow UI chrome and scrollable doc frames to scroll naturally (except pinch zoom)
      if (!e.ctrlKey && !e.metaKey && isInsideScrollableTarget(e.target, e.deltaY)) {
        return;
      }

      e.preventDefault();
      onAnyCameraMoveRef.current?.();

      // Trackpad pinch-to-zoom (browsers synthesize ctrlKey on trackpad pinch) or Cmd+Scroll
      if (e.ctrlKey || e.metaKey) {
        if (inputModeRef.current === 'auto') setDetectedDevice('trackpad');
        const clampedDelta = Math.max(-80, Math.min(80, e.deltaY));
        const factor = Math.exp(-clampedDelta * 0.0085);
        applyZoomAtClientPoint(cameraRef.current.zoom * factor, e.clientX, e.clientY);
        return;
      }

      const mouseWheel = isPhysicalMouseWheel(e, inputModeRef.current);
      if (inputModeRef.current === 'auto') {
        setDetectedDevice(mouseWheel ? 'mouse' : 'trackpad');
      }

      if (mouseWheel) {
        // Normalize line/page wheel units to pixel equivalents
        const unitScale = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
        const dy = e.deltaY * unitScale;
        const dx = e.deltaX * unitScale;

        // Physical mouse: Shift+Wheel scrolls horizontally
        if (e.shiftKey) {
          stopCameraAnimation();
          const horiz = dx !== 0 ? dx : dy;
          setCamera((c) => ({ ...c, panX: c.panX - horiz * 0.85 }));
          return;
        }

        // Physical mouse: smooth cursor-anchored zoom
        const clamped = Math.max(-240, Math.min(240, dy));
        const factor = Math.exp(-clamped * 0.0016);
        smoothZoomTowardCursor(factor, e.clientX, e.clientY);
        return;
      }

      // Trackpad: silky 1:1 2-finger pan preserving native OS inertia
      stopCameraAnimation();
      setCamera((c) => ({
        ...c,
        panX: c.panX - e.deltaX,
        panY: c.panY - e.deltaY,
      }));
    };

    // 2) Safari WebKit native trackpad pinch events (gesturestart / gesturechange / gestureend)
    let gestureStartZoom = 1;
    const onGestureStart = (raw: Event) => {
      const e = raw as WebKitGestureEvent;
      if ((e.target as HTMLElement | null)?.closest('[data-ui-chrome="true"]')) return;
      e.preventDefault();
      stopCameraAnimation();
      gestureStartZoom = cameraRef.current.zoom;
      if (inputModeRef.current === 'auto') setDetectedDevice('trackpad');
      onAnyCameraMoveRef.current?.();
    };

    const onGestureChange = (raw: Event) => {
      const e = raw as WebKitGestureEvent;
      e.preventDefault();
      const cx = typeof e.clientX === 'number' && e.clientX > 0 ? e.clientX : window.innerWidth / 2;
      const cy = typeof e.clientY === 'number' && e.clientY > 0 ? e.clientY : window.innerHeight / 2;
      applyZoomAtClientPoint(gestureStartZoom * e.scale, cx, cy);
    };

    const onGestureEnd = (raw: Event) => {
      raw.preventDefault();
    };

    // 3) Universal Right-button drag (> 5px) OR Middle-button drag panning + Right-click tap Context Menu
    let activeRightPointerId: number | null = null;

    const onPointerDownCapture = (e: PointerEvent) => {
      if (e.button !== 1 && e.button !== 2) return;
      const rawTarget = e.target as HTMLElement | null;
      if (rawTarget?.closest('[data-ui-chrome="true"]')) return;

      // Middle mouse button: immediate pan from anywhere on canvas
      if (e.button === 1) {
        e.preventDefault();
        stopCameraAnimation();
        onAnyCameraMoveRef.current?.();
        setIsPanning(true);

        const startX = e.clientX;
        const startY = e.clientY;
        const startPanX = cameraRef.current.panX;
        const startPanY = cameraRef.current.panY;

        const onMove = (mv: PointerEvent) => {
          setCamera((c) => ({
            ...c,
            panX: startPanX + (mv.clientX - startX),
            panY: startPanY + (mv.clientY - startY),
          }));
        };
        const onEnd = () => {
          setIsPanning(false);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onEnd);
          window.removeEventListener('pointercancel', onEnd);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
        return;
      }

      // Right mouse button: pan if dragged > 5px, else open glass ContextMenu on tap release
      if (e.button === 2) {
        activeRightPointerId = e.pointerId;
        const startX = e.clientX;
        const startY = e.clientY;
        const startPanX = cameraRef.current.panX;
        const startPanY = cameraRef.current.panY;
        const hitEl = rawTarget?.closest<HTMLElement>('[data-board-element-id]');
        const targetElementId = hitEl?.dataset.boardElementId ?? null;
        let didPan = false;

        const onMove = (mv: PointerEvent) => {
          if (mv.pointerId !== e.pointerId) return;
          const dist = Math.hypot(mv.clientX - startX, mv.clientY - startY);
          if (!didPan && dist > RIGHT_DRAG_THRESHOLD) {
            didPan = true;
            stopCameraAnimation();
            onAnyCameraMoveRef.current?.();
            setIsPanning(true);
          }
          if (didPan) {
            setCamera((c) => ({
              ...c,
              panX: startPanX + (mv.clientX - startX),
              panY: startPanY + (mv.clientY - startY),
            }));
          }
        };

        const onEnd = (up: PointerEvent) => {
          if (up.pointerId !== e.pointerId) return;
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onEnd);
          window.removeEventListener('pointercancel', onEnd);
          setIsPanning(false);
          // Release marker asynchronously so any concurrent contextmenu event knows right-button handled it
          setTimeout(() => {
            if (activeRightPointerId === e.pointerId) activeRightPointerId = null;
          }, 80);

          if (!didPan && up.type === 'pointerup') {
            onContextMenuRef.current?.({
              clientX: up.clientX,
              clientY: up.clientY,
              worldPoint: screenToWorld(up.clientX, up.clientY),
              targetElementId,
            });
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
      }
    };

    // Suppress native browser menu on canvas; also handle macOS Ctrl+Click / keyboard contextmenu
    const onContextMenu = (e: MouseEvent) => {
      const rawTarget = e.target as HTMLElement | null;
      if (rawTarget?.closest('[data-ui-chrome="true"]')) return;
      e.preventDefault();

      // If triggered without right-button pointerdown (e.g. macOS Ctrl+Click), open custom menu here
      if (activeRightPointerId === null) {
        const hitEl = rawTarget?.closest<HTMLElement>('[data-board-element-id]');
        const targetElementId = hitEl?.dataset.boardElementId ?? null;
        onContextMenuRef.current?.({
          clientX: e.clientX,
          clientY: e.clientY,
          worldPoint: screenToWorld(e.clientX, e.clientY),
          targetElementId,
        });
      }
    };

    // Prevent browser autoscroll icon on middle mouse click
    const onAuxClick = (e: MouseEvent) => {
      if (e.button === 1) {
        const rawTarget = e.target as HTMLElement | null;
        if (!rawTarget?.closest('[data-ui-chrome="true"]')) {
          e.preventDefault();
        }
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false } as AddEventListenerOptions);
    el.addEventListener('gesturechange', onGestureChange, { passive: false } as AddEventListenerOptions);
    el.addEventListener('gestureend', onGestureEnd, { passive: false } as AddEventListenerOptions);
    el.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
    el.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('auxclick', onAuxClick);

    return () => {
      stopCameraAnimation();
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
      el.removeEventListener('pointerdown', onPointerDownCapture, { capture: true });
      el.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('auxclick', onAuxClick);
    };
  }, [applyZoomAtClientPoint, screenToWorld, smoothZoomTowardCursor, stopCameraAnimation, viewportRef]);

  // Helper to initiate a direct 1:1 left-button canvas pan from App.tsx (e.g. Select mode empty drag)
  const beginLeftPan = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, onDidMove?: () => void) => {
      stopCameraAnimation();
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const startPanX = cameraRef.current.panX;
      const startPanY = cameraRef.current.panY;
      let moved = false;

      const onMove = (mv: PointerEvent) => {
        const dx = mv.clientX - startX;
        const dy = mv.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 2) {
          moved = true;
          setIsPanning(true);
          onAnyCameraMoveRef.current?.();
          onDidMove?.();
        }
        if (moved) {
          setCamera((c) => ({
            ...c,
            panX: startPanX + dx,
            panY: startPanY + dy,
          }));
        }
      };

      const onUp = () => {
        setIsPanning(false);
        target.removeEventListener('pointermove', onMove);
        target.removeEventListener('pointerup', onUp);
        target.removeEventListener('pointercancel', onUp);
      };

      target.addEventListener('pointermove', onMove);
      target.addEventListener('pointerup', onUp);
      target.addEventListener('pointercancel', onUp);
    },
    [stopCameraAnimation]
  );

  return {
    camera,
    setCamera,
    cameraRef,
    inputMode,
    setInputMode,
    cycleInputMode,
    detectedDevice,
    isPanning,
    screenToWorld,
    fitToRect,
    resetZoom100,
    focusOnWorldPoint,
    zoomByStep,
    beginLeftPan,
  };
}
