import type { CanvasElement, CanvasScene, Point, Viewport } from './types.js';
import { isStrokeElement } from './types.js';
import type { ElementStyle } from './factories.js';
import { DEFAULT_STYLE } from './factories.js';
import { normalizeElement } from './geometry.js';
import type { ResizeHandle } from './transform.js';
import type { ReorderMode } from './layers.js';
import type { HistoryStacks } from './history.js';
import { EMPTY_HISTORY } from './history.js';
import { DEFAULT_VIEWPORT } from './viewport.js';
import { emptyScene } from './serialize.js';

// The scene's state shape, its actions, and the small selectors over them. Kept apart
// from sceneReducer.ts so the gesture modules in ./gestures can import these without the
// reducer and the gestures importing each other.

export type CanvasTool =
  | 'select'
  | 'hand'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'draw'
  | 'text'
  | 'eraser'
  | 'frame';

// Grab radius in *screen* pixels; converted to scene units against the current zoom so a
// hairline stays clickable when zoomed out. Exported because platform surfaces hit-test
// too (for double-click and drop targeting) and must use the same radius — a second
// hardcoded 6 would silently drift from this one.
export const HIT_TOLERANCE_PX = 6;

export function hitToleranceAt(zoom: number): number {
  return HIT_TOLERANCE_PX / zoom;
}

export function tolerance(vp: Viewport): number {
  return hitToleranceAt(vp.zoom);
}

// One entry per gesture in ./gestures. Each variant carries exactly what its own
// move/end need, which is why they differ so much in shape.
export type Drag =
  | { kind: 'create'; start: Point; before: CanvasElement[] }
  | {
      kind: 'move';
      start: Point;
      origin: Record<string, Point>;
      before: CanvasElement[];
      moved: boolean;
    }
  | { kind: 'resize'; id: string; handle: ResizeHandle; before: CanvasElement[]; moved: boolean }
  // Lines and arrows are edited end-by-end instead of through a transform box.
  | { kind: 'endpoint'; id: string; index: number; before: CanvasElement[]; moved: boolean }
  // Rubber-band selection. Carries no `before` snapshot: selecting isn't an edit, so it
  // never belongs in history.
  // `base` is the selection the band started from — needed because the caught set is
  // recomputed from scratch on every move, so a shift-drag has to union against something
  // stable rather than against its own previous result (which would only ever grow).
  | { kind: 'marquee'; start: Point; current: Point; additive: boolean; base: string[] }
  // Elements are marked as the eraser passes over them and removed together on release,
  // so a sweep is one undo step and you can see what you're about to lose before you
  // commit to it.
  | { kind: 'erase'; ids: string[]; before: CanvasElement[] }
  // `grabOffset` is the angle between the pointer and the element's current rotation at
  // the moment of grabbing, so the shape doesn't snap to the pointer on the first pixel.
  | { kind: 'rotate'; id: string; grabOffset: number; before: CanvasElement[]; moved: boolean };

// `before` is captured when the edit opens so an abandoned new text box can be removed
// without leaving a bogus undo step behind.
export type TextEdit = { id: string; before: CanvasElement[]; isNew: boolean };

export type SceneState = {
  tool: CanvasTool;
  style: ElementStyle;
  elements: CanvasElement[];
  selectedIds: string[];
  viewport: Viewport;
  draft: CanvasElement | null; // in-progress create, rendered separately from `elements`
  drag: Drag | null;
  textEdit: TextEdit | null;
  // The shape an in-flight arrow end would attach to on release. Purely a rendering hint
  // — the actual attachment is decided on POINTER_UP.
  bindingHint: string | null;
  history: HistoryStacks;
};

export type PointerAction = { point: Point; additive?: boolean };

export type SceneAction =
  | { type: 'LOAD'; scene: CanvasScene }
  | { type: 'SET_TOOL'; tool: CanvasTool }
  | { type: 'SET_STYLE'; patch: Partial<ElementStyle> }
  | { type: 'UPDATE_ELEMENTS'; patches: Record<string, Partial<CanvasElement>> }
  // Adds a fully-built element. Used for images, which can't be produced by a drag: the
  // platform has to read the file and measure it before an element exists at all.
  | { type: 'ADD_ELEMENT'; element: CanvasElement }
  | ({ type: 'POINTER_DOWN' } & PointerAction)
  // `additive` doubles as the shift modifier mid-drag: aspect-lock while resizing,
  // angle-snap while rotating.
  | ({ type: 'POINTER_MOVE' } & PointerAction)
  | { type: 'POINTER_UP' }
  // Pan and zoom deliberately arrive as *screen* deltas rather than through POINTER_*:
  // panning changes the very transform that turns pointer positions into scene points,
  // so routing it through scene coordinates would feed back on itself and drift.
  | { type: 'PAN_BY_SCREEN'; dx: number; dy: number }
  | { type: 'ZOOM_AT'; screen: Point; factor: number }
  | { type: 'SET_VIEWPORT'; viewport: Viewport }
  | { type: 'SELECT'; ids: string[] }
  | { type: 'DELETE_SELECTED' }
  | { type: 'BEGIN_TEXT_EDIT'; id: string }
  | { type: 'BEGIN_CONTAINER_TEXT'; containerId: string }
  // `x`/`y` and `container` are supplied only for text bound inside a shape: the block
  // gets repositioned for vertical alignment and the shape may need to grow to hold it.
  // Both are computed by the platform (it owns the measurer) and applied in the same
  // commit, so a wrapped label that grows its box is still one undo step.
  | {
      type: 'COMMIT_TEXT';
      text: string;
      lines: string[];
      w: number;
      h: number;
      x?: number;
      y?: number;
      container?: { id: string; h: number };
    }
  // Like UPDATE_ELEMENTS but deliberately outside history — for continuous, derived
  // updates during a gesture: a shape growing as its label is typed, or a label
  // re-wrapping as its shape is dragged bigger. One undo entry per keystroke or per
  // pointer-move would bury every real edit. The gesture as a whole is still one undo
  // step, because whatever ends it (COMMIT_TEXT, POINTER_UP) restores from a snapshot
  // taken before any of these landed.
  | { type: 'UPDATE_ELEMENTS_SILENT'; patches: Record<string, Partial<CanvasElement>> }
  | { type: 'CANCEL_TEXT' }
  | { type: 'REORDER'; mode: ReorderMode }
  | { type: 'RENAME_FRAME'; id: string; name: string }
  | { type: 'UNDO' }
  | { type: 'REDO' };

export function initialSceneState(scene?: CanvasScene): SceneState {
  const s = scene ?? emptyScene();
  return {
    tool: 'select',
    style: { ...DEFAULT_STYLE },
    elements: s.elements,
    selectedIds: [],
    viewport: s.viewport ?? { ...DEFAULT_VIEWPORT },
    draft: null,
    drag: null,
    textEdit: null,
    bindingHint: null,
    history: EMPTY_HISTORY,
  };
}

export function sceneOf(state: SceneState): CanvasScene {
  return { version: 1, elements: state.elements, viewport: state.viewport };
}

export function selectedElements(state: SceneState): CanvasElement[] {
  return state.elements.filter((el) => state.selectedIds.includes(el.id));
}

export function editingElement(state: SceneState): CanvasElement | null {
  if (!state.textEdit) return null;
  const id = state.textEdit.id;
  return state.elements.find((el) => el.id === id) ?? null;
}

// Exported for renderers that want to draw the in-progress element with the same code
// path as committed ones.
export function visibleElements(state: SceneState): CanvasElement[] {
  if (!state.draft) return state.elements;
  const draft = isStrokeElement(state.draft) ? state.draft : normalizeElement(state.draft);
  return [...state.elements, draft];
}
