import type { CanvasElement, ColorToken } from './types.js';
import { isBoundText, isContainer } from './types.js';

// Keeping a label readable on a light fill.
//
// The problem: stroke defaults to `ink`, which is near-white in every tone, and the fill
// palette contains one genuinely light colour. A white label on it is unreadable.
//
// Decided from the *token*, not from a resolved colour. That is what keeps this simple and
// keeps it working on both platforms: desktop resolves tokens to `var(--color-*)` and can't
// read the value back, so anything luminance-based there would need the concrete palette
// plumbed into the renderer. Choosing a different token instead needs none of that.
//
// Derived at render and never stored, so it fixes drawings that already exist and
// re-evaluates when the tone or accent changes.

// The fills pale enough to need dark text. The palette offers exactly one of these today
// (amber); cream is included because it is already a stroke option and is the pale end of
// every tone, so it would have the same problem the day it becomes a fill.
const LIGHT_FILLS: ColorToken[] = ['amber', 'cream'];

// `paper` is the darkest token in the palette after the backgrounds, and it is a real
// ColorToken — so the substitution stays inside the type and still re-colours with the theme.
export const LABEL_ON_LIGHT: ColorToken = 'paper';

export function isLightFill(fill: ColorToken | null | undefined): boolean {
  if (!fill) return false;
  if (fill.startsWith('custom:')) return isLightHex(fill.slice('custom:'.length));
  return LIGHT_FILLS.includes(fill);
}

// Custom colours aren't reachable from either toolbar yet, but ColorToken allows them, so a
// cheap luminance test keeps this honest rather than silently answering "dark" for a pale one.
function isLightHex(hex: string): boolean {
  const raw = hex.replace('#', '');
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  // Perceived brightness, not a true relative luminance — the green-weighted average is
  // plenty for a light/dark decision and avoids the gamma work for no visible gain.
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255 > 0.55;
}

// The token a label should actually be drawn in, or null to use its own stroke. Only applies
// to text bound inside a shape: a label sits *on* that fill, while free text sits on the
// canvas background and is judged against nothing.
export function labelStrokeFor(el: CanvasElement, elements: CanvasElement[]): ColorToken | null {
  if (!isBoundText(el) || !el.containerId) return null;
  const container = elements.find((c) => c.id === el.containerId);
  if (!container || !isContainer(container)) return null;
  return isLightFill(container.fill) ? LABEL_ON_LIGHT : null;
}
