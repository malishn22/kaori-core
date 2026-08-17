import type {
  ArrowElement,
  ArrowRoute,
  CanvasElement,
  ColorToken,
  DashStyle,
  DrawElement,
  EllipseElement,
  ElementKind,
  FrameElement,
  ImageElement,
  LineElement,
  Point,
  RectElement,
  TextAlign,
  TextElement,
  VerticalAlign,
} from './types.js';
import { TEXT_LINE_HEIGHT } from './types.js';

// Deliberately NOT the `createId()` used for Note/Task/Routine (`Date.now().toString()`).
// Entities are created one user action at a time; elements are not — duplicate, paste,
// or two fast taps land in the same millisecond, and an id collision inside a scene
// silently merges or drops elements rather than producing a visible duplicate.
let counter = 0;
export function nextElementId(): string {
  counter += 1;
  return `${Date.now().toString(36)}-${counter}`;
}

export type ElementStyle = {
  stroke: ColorToken;
  fill: ColorToken | null;
  strokeWidth: number;
  dash: DashStyle;
  route: ArrowRoute;
  fontSize: number;
  fontFamily: 'sans' | 'hand';
  align: TextAlign;
  verticalAlign: VerticalAlign;
};

export const DEFAULT_STYLE: ElementStyle = {
  stroke: 'ink',
  fill: null,
  strokeWidth: 2,
  dash: 'solid',
  route: 'straight',
  fontSize: 20,
  // Kalam everywhere: the app's handwritten face is the whole visual identity, and a
  // per-element font switcher isn't exposed in the toolbar on purpose.
  fontFamily: 'hand',
  align: 'left',
  verticalAlign: 'middle',
};

// Which style fields each element kind actually honors. Without this, restyling a mixed
// selection writes a fontSize onto a rectangle — a junk field that then gets serialized
// into the scene and persisted forever.
const STYLE_FIELDS: Record<ElementKind, (keyof ElementStyle)[]> = {
  rect: ['stroke', 'fill', 'strokeWidth', 'dash'],
  ellipse: ['stroke', 'fill', 'strokeWidth', 'dash'],
  line: ['stroke', 'strokeWidth', 'dash'],
  // `route` is arrow-only: a plain line has no head, so bending it through right angles
  // would just be a shape you'd draw with the line tool anyway.
  arrow: ['stroke', 'strokeWidth', 'dash', 'route'],
  // Freehand deliberately has no dash (a dashed scribble is illegible) and no fill.
  draw: ['stroke', 'strokeWidth'],
  // Text draws its glyphs with the stroke color and ignores stroke width entirely.
  // The two align fields are declared here but only *shown* for text inside a shape —
  // standalone text auto-grows to its longest line, so there's no box to align within.
  text: ['stroke', 'fontSize', 'fontFamily', 'align', 'verticalAlign'],
  // An image draws its own pixels — none of the stroke/fill vocabulary applies to it.
  image: [],
  // A frame is chrome, not artwork: its border is drawn in a fixed muted tone so it
  // stays legible as a boundary rather than competing with the work inside it.
  frame: [],
};

export function styleFieldsFor(kind: ElementKind): (keyof ElementStyle)[] {
  return STYLE_FIELDS[kind];
}

// Narrows a style change to the keys the given element honors. Returns an empty object
// when nothing applies, which callers use to skip the element entirely.
export function stylePatchFor(
  el: CanvasElement,
  patch: Partial<ElementStyle>,
): Partial<ElementStyle> {
  const out: Partial<ElementStyle> = {};
  for (const key of STYLE_FIELDS[el.kind]) {
    if (patch[key] !== undefined) {
      // Each key lines up with its own value type; the assignment is only opaque to TS
      // because the key is a union here.
      (out as Record<string, unknown>)[key] = patch[key];
    }
  }
  return out;
}

export const DEFAULT_TEXT_WIDTH = 220;

function base(style: ElementStyle, at: Point) {
  return {
    id: nextElementId(),
    x: at.x,
    y: at.y,
    w: 0,
    h: 0,
    stroke: style.stroke,
    fill: style.fill,
    strokeWidth: style.strokeWidth,
    dash: style.dash,
    opacity: 1,
    updatedAt: Date.now(),
  };
}

export function createRect(style: ElementStyle, at: Point): RectElement {
  return { ...base(style, at), kind: 'rect', radius: 4 };
}

export function createEllipse(style: ElementStyle, at: Point): EllipseElement {
  return { ...base(style, at), kind: 'ellipse' };
}

export function createLine(style: ElementStyle, at: Point): LineElement {
  return { ...base(style, at), kind: 'line', points: [0, 0, 0, 0] };
}

export function createArrow(style: ElementStyle, at: Point): ArrowElement {
  return { ...base(style, at), kind: 'arrow', points: [0, 0, 0, 0], head: 'end', route: style.route };
}

export function createDraw(style: ElementStyle, at: Point): DrawElement {
  // Fill is never meaningful on a freehand stroke — a self-intersecting path filled with
  // the theme's paper color reads as an accidental blob, not a shape. Dash is forced off
  // for the same reason it isn't offered for freehand: a dashed scribble is illegible,
  // and without this a stroke drawn while `dashed` is the active default inherits it.
  return { ...base(style, at), kind: 'draw', fill: null, dash: 'solid', points: [0, 0] };
}

// Starts empty and zero-width: the platform layer measures the typed text and commits
// real `w`/`h`/`lines` through COMMIT_TEXT. `h` is seeded to one line so the element is
// hit-testable (and visible as a caret box) before anything is typed.
export function createText(style: ElementStyle, at: Point): TextElement {
  return {
    ...base(style, at),
    kind: 'text',
    fill: null,
    w: 0,
    h: style.fontSize * TEXT_LINE_HEIGHT,
    text: '',
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    align: style.align,
    lines: [],
  };
}

// A label inside a shape. Seeded to the container's inner box so it's already positioned
// and hit-shaped before anything is typed; the platform commits the measured layout
// (and any container growth) through COMMIT_TEXT.
export function createBoundText(
  style: ElementStyle,
  containerId: string,
  box: { x: number; y: number; w: number },
): TextElement {
  return {
    ...createText(style, { x: box.x, y: box.y }),
    w: box.w,
    containerId,
    // Centered is the right default for a labelled box; the panel exposes top/bottom.
    verticalAlign: style.verticalAlign,
    // A label centered in its shape is what people expect from a diagram box, regardless
    // of what the free-text default happens to be set to.
    align: 'center',
  };
}

// Placed at its natural size, scaled down to fit `maxSize` so dropping a 4000px photo
// doesn't fill the whole scene. Centred on the drop point, since that's where the user
// aimed rather than where a corner should land.
export function createImage(
  style: ElementStyle,
  at: Point,
  file: { fileId: string; naturalW: number; naturalH: number },
  maxSize = 420,
): ImageElement {
  const scale = Math.min(1, maxSize / Math.max(file.naturalW, file.naturalH));
  const w = Math.max(file.naturalW * scale, 1);
  const h = Math.max(file.naturalH * scale, 1);
  return {
    ...base(style, { x: at.x - w / 2, y: at.y - h / 2 }),
    kind: 'image',
    fill: null,
    dash: 'solid',
    w,
    h,
    fileId: file.fileId,
    naturalW: file.naturalW,
    naturalH: file.naturalH,
  };
}

export function createFrame(style: ElementStyle, at: Point, index: number): FrameElement {
  return {
    ...base(style, at),
    kind: 'frame',
    fill: null,
    dash: 'solid',
    // Numbered on creation the way every design tool does it — an unnamed frame is
    // harder to talk about than a boringly-named one.
    name: `Frame ${index}`,
  };
}

// Used by the reducer's create-drag: which factory a tool maps to. Returns null for
// tools that don't create elements (select/hand).
export function createForTool(
  tool: string,
  style: ElementStyle,
  at: Point,
): CanvasElement | null {
  switch (tool) {
    case 'rect':
      return createRect(style, at);
    case 'ellipse':
      return createEllipse(style, at);
    case 'line':
      return createLine(style, at);
    case 'arrow':
      return createArrow(style, at);
    case 'draw':
      return createDraw(style, at);
    case 'text':
      return createText(style, at);
    default:
      return null;
  }
}
