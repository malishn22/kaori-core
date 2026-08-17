import type { CanvasElement, Point, Viewport } from './types.js';
import { boundsOfMany } from './geometry.js';

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function screenToScene(vp: Viewport, sx: number, sy: number): Point {
  return { x: vp.x + sx / vp.zoom, y: vp.y + sy / vp.zoom };
}

export function sceneToScreen(vp: Viewport, x: number, y: number): Point {
  return { x: (x - vp.x) * vp.zoom, y: (y - vp.y) * vp.zoom };
}

// Zooms about a fixed screen point (the cursor / pinch focal point): the scene point
// currently under it stays under it afterwards, which is what makes trackpad zoom feel
// anchored rather than drifting toward the origin.
export function zoomAt(vp: Viewport, screen: Point, factor: number): Viewport {
  const zoom = clampZoom(vp.zoom * factor);
  if (zoom === vp.zoom) return vp;
  const anchor = screenToScene(vp, screen.x, screen.y);
  return {
    zoom,
    x: anchor.x - screen.x / zoom,
    y: anchor.y - screen.y / zoom,
  };
}

// Pan by a *screen*-space delta. Callers hand over raw wheel/gesture deltas; dividing by
// zoom here keeps the content moving 1:1 with the pointer at every zoom level.
export function panByScreen(vp: Viewport, dx: number, dy: number): Viewport {
  return { ...vp, x: vp.x + dx / vp.zoom, y: vp.y + dy / vp.zoom };
}

export function fitToContent(
  elements: CanvasElement[],
  viewW: number,
  viewH: number,
  padding = 64,
): Viewport {
  const bounds = boundsOfMany(elements);
  if (!bounds || bounds.w === 0 || bounds.h === 0) {
    // Nothing to fit (or a single zero-extent element) — center on it at 1:1 rather than
    // dividing by a zero span.
    const cx = bounds ? bounds.x : 0;
    const cy = bounds ? bounds.y : 0;
    return { zoom: 1, x: cx - viewW / 2, y: cy - viewH / 2 };
  }
  const zoom = clampZoom(
    Math.min((viewW - padding * 2) / bounds.w, (viewH - padding * 2) / bounds.h),
  );
  return {
    zoom,
    x: bounds.x + bounds.w / 2 - viewW / 2 / zoom,
    y: bounds.y + bounds.h / 2 - viewH / 2 / zoom,
  };
}
