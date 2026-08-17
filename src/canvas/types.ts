// The scene graph for a Canvas. Kept apart from the `Canvas` entity in ../types.ts:
// that one is list metadata, this is the payload behind CanvasSceneStorage.
//
// Coordinate space: unbounded floats, y-down, 1 unit = 1 CSS px / 1 dp at zoom 1.
//   screen = (scene - viewport.{x,y}) * zoom
// Elements never store screen coordinates, so the same scene renders identically on
// desktop DOM SVG and react-native-svg.

export type Point = { x: number; y: number };

export type Viewport = {
  x: number; // scene coordinate sitting at the left edge of the surface
  y: number; // scene coordinate sitting at the top edge of the surface
  zoom: number;
};

// Colors are stored as *theme tokens*, not hex, so a canvas re-colors when the app tone/
// accent changes — same as every other surface in the app. The `custom:#hex` arm ships
// from day one so honoring an exact picked color later isn't a scene migration.
export type ColorToken =
  | 'ink'
  | 'ink2'
  | 'ink3'
  | 'ink4'
  | 'amber'
  | 'cream'
  | 'paper'
  | 'paper2'
  | `custom:#${string}`;

export type DashStyle = 'solid' | 'dashed' | 'dotted';

type Base = {
  id: string;
  // Scene-space axis-aligned bounding box. Always normalized (w/h >= 0) on commit —
  // dragging a rectangle up-and-left produces negative extents mid-drag only.
  x: number;
  y: number;
  w: number;
  h: number;
  stroke: ColorToken;
  fill: ColorToken | null;
  strokeWidth: number; // scene units
  // Clockwise radians about the element's own center. Stored as rotation rather than
  // baked into the geometry so the element stays axis-aligned in its local frame: every
  // existing bounds, wrap, and hit-test calculation keeps working untouched, and the
  // rotation is non-destructive (spin it back to 0 and nothing has degraded).
  angle?: number;
  // Optional so scenes written before dash existed still parse — absent reads as solid,
  // which means no upcast in serialize.ts and no schema version bump.
  dash?: DashStyle;
  // The frame this element belongs to, if any. Derived from position rather than set by
  // hand: an element is a frame's child when its centre sits inside the frame.
  frameId?: string | null;
  opacity: number; // 0..1
  updatedAt: number; // epoch ms — 8 bytes serialized vs 26 for an ISO string
};

// `boundTextId` points at a TextElement that lives inside this shape — a label. Optional
// on both sides so scenes written before binding existed parse unchanged.
export type RectElement = Base & { kind: 'rect'; radius: number; boundTextId?: string | null };
export type EllipseElement = Base & { kind: 'ellipse'; boundTextId?: string | null };

export type ContainerElement = RectElement | EllipseElement;

// A named region that owns what's inside it. Children move with it and are clipped to
// its edges. Frames never nest — a frame is never another frame's child.
export type FrameElement = Base & { kind: 'frame'; name: string };

// `points` are a flat [x0,y0,x1,y1,…] array *local to* x/y, so moving a 200-point
// stroke is a two-number edit rather than a full rewrite. Flat (not [x,y] pairs) saves
// two bracket characters per point once serialized.
export type LineElement = Base & { kind: 'line'; points: number[] };
export type ArrowRoute = 'straight' | 'elbow';

// Which shape an arrow end is attached to. Only the *identity* and an aim are stored —
// the actual endpoint is recomputed from the shape's current position, size, and rotation,
// so an attached arrow can never go stale no matter how its shape is manipulated.
//
// `dir` is where on the shape it attaches: a direction from the shape's center, in the
// shape's own unrotated frame, captured from where the end was dropped. It's what lets you
// pin an arrow to a specific side. Absent means auto-aim — the attachment point chases
// whatever direction the other end lies in.
export type ArrowBinding = {
  elementId: string;
  dir?: { x: number; y: number } | null;
};

// `route` changes how the same two endpoints are drawn, not what's stored: an elbow's
// corner waypoints are derived on the fly (see routing.ts), so toggling the style is
// instant and dragging an arrow out works identically either way. Optional, so arrows
// saved before elbows existed read as straight.
export type ArrowElement = Base & {
  kind: 'arrow';
  points: number[];
  head: 'end' | 'both';
  route?: ArrowRoute;
  startBinding?: ArrowBinding | null;
  endBinding?: ArrowBinding | null;
};
export type DrawElement = Base & { kind: 'draw'; points: number[] };

// `lines` is the cached wrap result. It's derived, but persisted anyway: SVG <text>
// does not auto-wrap on either platform, and hit-testing has to work on load without
// first running a measure pass.
export type TextElement = Base & {
  kind: 'text';
  text: string;
  fontSize: number;
  fontFamily: 'sans' | 'hand';
  align: 'left' | 'center';
  lines: string[];
  // Set when this text lives inside a shape. Standalone text leaves it absent and keeps
  // its original behavior: auto-grow to the longest line, no wrapping.
  containerId?: string | null;
  // Only meaningful for bound text — free text has no box to sit in.
  verticalAlign?: 'top' | 'middle' | 'bottom';
};

// The bytes live outside the scene, in their own store keyed by `fileId` — a scene is
// re-serialized on every debounced save, and inlining a multi-megabyte image would mean
// rewriting it on every stroke. `w`/`h` are the placed size; `naturalW`/`naturalH` are
// the source dimensions, kept so aspect ratio survives a resize.
export type ImageElement = Base & {
  kind: 'image';
  fileId: string;
  naturalW: number;
  naturalH: number;
};

export type CanvasElement =
  | RectElement
  | EllipseElement
  | LineElement
  | ArrowElement
  | DrawElement
  | TextElement
  | ImageElement
  | FrameElement;

export type ElementKind = CanvasElement['kind'];

// Elements carrying a `points` array — the ones a stroke-path renderer handles.
export type StrokeElement = LineElement | ArrowElement | DrawElement;

export function isStrokeElement(el: CanvasElement): el is StrokeElement {
  return el.kind === 'line' || el.kind === 'arrow' || el.kind === 'draw';
}

export const SCENE_VERSION = 1;

export type CanvasScene = {
  version: number; // blob schema version — the forward-compat lever, upcast in serialize.ts
  elements: CanvasElement[]; // array order == z-order; there is deliberately no `z` field
  viewport: Viewport; // last camera, restored when the canvas reopens
};

// Line height multiplier for text elements. Shared so desktop measurement and mobile's
// table-based estimate agree on element height.
export const TEXT_LINE_HEIGHT = 1.35;

export type TextAlign = TextElement['align'];
export type VerticalAlign = NonNullable<TextElement['verticalAlign']>;

// Breathing room between a shape's border and the text inside it, in scene units.
export const CONTAINER_TEXT_PADDING = 8;

// Discrete steps rather than a free numeric input: four sizes cover what a canvas needs,
// and they keep both platforms' toolbars to one segmented control. Shared so mobile
// lands on the same sizes.
export const FONT_SIZES: { value: number; label: string }[] = [
  { value: 16, label: 'S' },
  { value: 20, label: 'M' },
  { value: 28, label: 'L' },
  { value: 40, label: 'XL' },
];

export const TEXT_ALIGNS: TextAlign[] = ['left', 'center'];
export const VERTICAL_ALIGNS: VerticalAlign[] = ['top', 'middle', 'bottom'];

export function isContainer(el: CanvasElement): el is ContainerElement {
  return el.kind === 'rect' || el.kind === 'ellipse';
}

// Lives here beside the other kind predicates rather than in binding.ts, so geometry.ts
// can use it without the two modules importing each other.
export function isBoundText(el: CanvasElement): el is TextElement {
  return el.kind === 'text' && !!el.containerId;
}

export function isFrame(el: CanvasElement): el is FrameElement {
  return el.kind === 'frame';
}
