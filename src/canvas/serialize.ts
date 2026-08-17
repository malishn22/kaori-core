import type { CanvasElement, CanvasScene, ElementKind } from './types.js';
import { SCENE_VERSION, isStrokeElement } from './types.js';
import { quantizePoints } from './simplify.js';
import { DEFAULT_VIEWPORT, clampZoom } from './viewport.js';

export function emptyScene(): CanvasScene {
  return { version: SCENE_VERSION, elements: [], viewport: { ...DEFAULT_VIEWPORT } };
}

const KNOWN_KINDS: ElementKind[] = ['rect', 'ellipse', 'line', 'arrow', 'draw', 'text', 'image', 'frame'];

function round(v: number, places: number): number {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}

function shrink(el: CanvasElement): CanvasElement {
  const out = {
    ...el,
    x: round(el.x, 2),
    y: round(el.y, 2),
    w: round(el.w, 2),
    h: round(el.h, 2),
  };
  return isStrokeElement(out) ? { ...out, points: quantizePoints(out.points) } : out;
}

export function serializeScene(scene: CanvasScene): string {
  return JSON.stringify({
    version: SCENE_VERSION,
    elements: scene.elements.map(shrink),
    viewport: {
      x: round(scene.viewport.x, 2),
      y: round(scene.viewport.y, 2),
      zoom: round(scene.viewport.zoom, 4),
    },
  });
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

// Structural validation rather than trust: a scene blob is the one place in this app
// where a single malformed record takes down a whole document, and the failure mode we
// want is "that element is gone", not "the canvas won't open".
function validElement(raw: unknown): raw is CanvasElement {
  if (typeof raw !== 'object' || raw === null) return false;
  const el = raw as Record<string, unknown>;
  if (typeof el.id !== 'string') return false;
  if (!KNOWN_KINDS.includes(el.kind as ElementKind)) return false;
  if (!isFiniteNumber(el.x) || !isFiniteNumber(el.y)) return false;
  if (!isFiniteNumber(el.w) || !isFiniteNumber(el.h)) return false;
  if (el.kind === 'line' || el.kind === 'arrow' || el.kind === 'draw') {
    if (!Array.isArray(el.points) || el.points.length % 2 !== 0) return false;
    if (!el.points.every(isFiniteNumber)) return false;
  }
  if (el.kind === 'text' && typeof el.text !== 'string') return false;
  // An image without its file reference can never render — drop it rather than leaving
  // an invisible, un-loadable rectangle in the scene.
  if (el.kind === 'image' && typeof el.fileId !== 'string') return false;
  if (el.kind === 'frame' && typeof el.name !== 'string') return false;
  return true;
}

// The real forward-compatibility lever is this function, not SQL: element-shape changes
// are upcast on read from the scene's own `version` field, so the storage column never
// needs a migration.
function upcast(scene: CanvasScene): CanvasScene {
  // version 1 is current — nothing to upcast yet. Future versions branch here before
  // falling through, and anything newer than we understand is left as-is (the validator
  // above has already dropped elements we can't render).
  return { ...scene, version: SCENE_VERSION };
}

export function parseScene(json: string | null | undefined): CanvasScene {
  if (!json) return emptyScene();
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return emptyScene();
  }
  if (typeof raw !== 'object' || raw === null) return emptyScene();

  const obj = raw as Record<string, unknown>;
  const elements = Array.isArray(obj.elements) ? obj.elements.filter(validElement) : [];

  const vpRaw = (typeof obj.viewport === 'object' && obj.viewport !== null
    ? obj.viewport
    : {}) as Record<string, unknown>;
  const viewport = {
    x: isFiniteNumber(vpRaw.x) ? vpRaw.x : DEFAULT_VIEWPORT.x,
    y: isFiniteNumber(vpRaw.y) ? vpRaw.y : DEFAULT_VIEWPORT.y,
    zoom: clampZoom(isFiniteNumber(vpRaw.zoom) ? vpRaw.zoom : DEFAULT_VIEWPORT.zoom),
  };

  return upcast({
    version: isFiniteNumber(obj.version) ? obj.version : SCENE_VERSION,
    elements,
    viewport,
  });
}
