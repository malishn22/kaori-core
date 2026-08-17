import type {
  CanvasElement,
  ContainerElement,
  TextAlign,
  TextElement,
  VerticalAlign,
} from './types.js';
import { CONTAINER_TEXT_PADDING, TEXT_LINE_HEIGHT, isContainer } from './types.js';
import type { MeasureText } from './text.js';
import { layoutText } from './text.js';
import type { Bounds } from './geometry.js';

// Text bound inside a shape — a label. The relationship lives entirely in this module so
// the reducer, hit-testing, and both renderers agree on it. Standalone text never passes
// through here: it keeps calling layoutText with maxWidth 0 and auto-grows as before.
// (The `isBoundText` predicate itself lives in types.ts, next to the other kind guards.)

export function boundTextOf(
  elements: CanvasElement[],
  containerId: string,
): TextElement | null {
  const found = elements.find((el) => el.kind === 'text' && el.containerId === containerId);
  return (found as TextElement | undefined) ?? null;
}

export function containerOf(
  elements: CanvasElement[],
  textId: string,
): ContainerElement | null {
  const text = elements.find((el) => el.id === textId);
  if (!text || text.kind !== 'text' || !text.containerId) return null;
  const container = elements.find((el) => el.id === text.containerId);
  return container && isContainer(container) ? container : null;
}

// The rectangle text is allowed to occupy inside a shape. An ellipse gets its inscribed
// rectangle (w/√2 x h/√2) rather than its bounding box — text laid out to the full width
// would poke through the curve at the top and bottom corners.
export function innerBoxOf(container: ContainerElement): Bounds {
  const pad = CONTAINER_TEXT_PADDING;
  if (container.kind === 'ellipse') {
    const w = container.w / Math.SQRT2;
    const h = container.h / Math.SQRT2;
    return {
      x: container.x + (container.w - w) / 2 + pad,
      y: container.y + (container.h - h) / 2 + pad,
      w: Math.max(w - pad * 2, 1),
      h: Math.max(h - pad * 2, 1),
    };
  }
  return {
    x: container.x + pad,
    y: container.y + pad,
    w: Math.max(container.w - pad * 2, 1),
    h: Math.max(container.h - pad * 2, 1),
  };
}

export type BoundTextLayout = {
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  // The container's height after fitting the text. Never smaller than the drawn height —
  // the shape grows to hold overflow but doesn't shrink back and swallow the geometry the
  // user actually drew.
  containerHeight: number;
};

export function layoutBoundText(
  container: ContainerElement,
  text: string,
  fontSize: number,
  align: TextAlign,
  verticalAlign: VerticalAlign,
  measure: MeasureText,
): BoundTextLayout {
  const box = innerBoxOf(container);
  // The one place layoutText gets a real maxWidth — this is what makes wrapping, and
  // therefore horizontal alignment, mean anything.
  const laid = layoutText(text, box.w, fontSize, measure);
  const textHeight = laid.lines.length * fontSize * TEXT_LINE_HEIGHT;

  // Overflow grows the container downward from its top edge. Computed against the *full*
  // container rather than the inner box so the padding (and, for an ellipse, the inset)
  // is preserved at the new size.
  const chromeH = container.h - box.h;
  const containerHeight = Math.max(container.h, textHeight + chromeH);
  const fittedBoxH = containerHeight - chromeH;

  let y = box.y;
  if (verticalAlign === 'middle') y = box.y + (fittedBoxH - textHeight) / 2;
  else if (verticalAlign === 'bottom') y = box.y + (fittedBoxH - textHeight);

  // x/w describe the *alignment box*, not the glyph extents: renderers anchor to its left
  // edge or midline, so a centered line centers within the shape rather than within its
  // own width.
  return { lines: laid.lines, x: box.x, y, w: box.w, h: textHeight, containerHeight };
}

// Re-lays a container's existing label after the container moved or resized. Returns null
// when there's nothing bound, so callers can skip without branching on the lookup.
export function relayoutBoundText(
  elements: CanvasElement[],
  container: ContainerElement,
  measure: (text: TextElement) => MeasureText,
): { text: TextElement; layout: BoundTextLayout } | null {
  const text = boundTextOf(elements, container.id);
  if (!text) return null;
  return {
    text,
    layout: layoutBoundText(
      container,
      text.text,
      text.fontSize,
      text.align,
      text.verticalAlign ?? 'middle',
      measure(text),
    ),
  };
}
