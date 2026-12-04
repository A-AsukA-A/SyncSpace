import React, { useEffect, useRef } from 'react';
import type { RasterLayerElement } from '@syncspace/protocol';
import { renderRasterLayerToCanvas } from '../utils/raster-renderer';

export const RasterLayerView: React.FC<{ layer: RasterLayerElement }> = React.memo(({ layer }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderRasterLayerToCanvas(canvas, layer);
  }, [layer, layer.ops.length, layer.updatedAt]);

  return (
    <canvas
      ref={canvasRef}
      width={Math.max(1, Math.round(layer.w))}
      height={Math.max(1, Math.round(layer.h))}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: layer.w,
        height: layer.h,
        transform: `translate3d(${layer.x}px, ${layer.y}px, 0)`,
        opacity: layer.opacity,
        pointerEvents: 'none',
        zIndex: layer.layerPosition === 'above' ? 35 : 1,
      }}
    />
  );
});
