import type { CanvasElement, CanvasScene, Point, Viewport } from './types.js';
import { isBoundText, isContainer, isFrame, isStrokeElement } from './types.js';
import type { ElementStyle } from './factories.js';
import { DEFAULT_STYLE, createBoundText, createForTool, createFrame } from './factories.js';
import { boundTextOf, innerBoxOf } from './binding.js';
import { reconcileFrames } from './frames.js';
import type { ResizeHandle } from './transform.js';
import {
  HANDLE_HIT_PX,
  endpointAt,
  endpointPositions,
  handleAt,
  initialGrabAngle,
  isLinear,
  moveEndpoint,
  resizeElement,
  rotationFor,
} from './transform.js';
import {
  BIND_DISTANCE_PX,
  bindableAt,
  bindingDirFor,
  pruneBindings,
  resolveArrowBindings,
} from './arrowBinding.js';
import type { ReorderMode } from './layers.js';
import { reorder } from './layers.js';
import {
  elementsEnclosedBy,
  hitTestTopmost,
  normalizeElement,
  normalizeRect,
  recomputeStrokeBounds,
} from './geometry.js';
import { epsilonForZoom, simplifyPoints } from './simplify.js';
import type { HistoryStacks } from './history.js';
import { EMPTY_HISTORY, pushHistory, redo, undo } from './history.js';
import { DEFAULT_VIEWPORT, panByScreen, zoomAt } from './viewport.js';
import { emptyScene } from './serialize.js';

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
// hairline stays clickable when zoomed out.
const HIT_TOLERANCE_PX = 6;

// Below this, a create-drag was really a click — drop the element instead of leaving an
// invisible zero-size shape behind. Freehand and text are exempt: a dot and an empty
// text box are both legitimate results of a click.
const MIN_CREATE_SIZE = 2;

type Drag =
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
type TextEdit = { id: string; before: CanvasElement[]; isNew: boolean };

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

export type SceneAction =
  | { type: 'LOAD'; scene: CanvasScene }
  | { type: 'SET_TOOL'; tool: CanvasTool }
  | { type: 'SET_STYLE'; patch: Partial<ElementStyle> }
  | { type: 'UPDATE_ELEMENTS'; patches: Record<string, Partial<CanvasElement>> }
  // Adds a fully-built element. Used for images, which can't be produced by a drag: the
  // platform has to read the file and measure it before an element exists at all.
  | { type: 'ADD_ELEMENT'; element: CanvasElement }
  | { type: 'POINTER_DOWN'; point: Point; additive?: boolean }
  // `additive` doubles as the shift modifier mid-drag: aspect-lock while resizing,
  // angle-snap while rotating.
  | { type: 'POINTER_MOVE'; point: Point; additive?: boolean }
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
  return state.elements.find((el) => el.id === state.textEdit!.id) ?? null;
}

function tolerance(vp: Viewport): number {
  return HIT_TOLERANCE_PX / vp.zoom;
}

function handleTolerance(vp: Viewport): number {
  return HANDLE_HIT_PX / vp.zoom;
}

// Removes elements and repairs what pointed at them. Shared by the Delete key and the
// eraser so the two can't drift apart on the fiddly parts.
export function deleteElements(
  elements: CanvasElement[],
  ids: string[],
): CanvasElement[] {
  const doomed = new Set(ids);
  // A frame takes its contents with it — the region and what's in it read as one object,
  // so deleting the border and stranding the contents would surprise.
  for (const el of elements) {
    if (el.frameId && doomed.has(el.frameId)) doomed.add(el.id);
  }
  // A shape takes its label with it — a label with no container would be unselectable
  // (hit-testing resolves bound text to its container) and therefore unreachable forever.
  for (const el of elements) {
    if (isBoundText(el) && el.containerId && doomed.has(el.containerId)) doomed.add(el.id);
  }
  return (
    elements
      .filter((el) => !doomed.has(el.id))
      // The reverse case: a label deleted on its own leaves its container pointing at an
      // id that no longer exists.
      .map((el) =>
        isContainer(el) && el.boundTextId && doomed.has(el.boundTextId)
          ? { ...el, boundTextId: null }
          : el,
      )
  );
}

// Everything a band currently *encloses*, resolved the way click selection resolves:
// labels become their shape, and duplicates are collapsed (a labelled shape is caught
// twice — once directly, once via its label). Enclosure rather than overlap, so brushing
// past a long line or a wide text block doesn't sweep it up by accident.
function caughtByBand(elements: CanvasElement[], a: Point, b: Point): string[] {
  const box = normalizeRect(a, b);
  // Bound text is dropped outright rather than resolved to its container. Resolving it
  // would mean a band drawn *inside* a shape, around only its label, selects the shape —
  // even though the shape is nowhere near enclosed. Nothing is lost by dropping it: a
  // shape's bounds contain its label, so any band that encloses the label's container
  // catches that container directly.
  return elementsEnclosedBy(elements, box)
    .filter((el) => !isBoundText(el))
    .map((el) => el.id);
}

function bindTolerance(vp: Viewport): number {
  return BIND_DISTANCE_PX / vp.zoom;
}

// Bound text is excluded: a label is resized and rotated by its container, never on its
// own. Free text is rotatable but not resizable — it auto-sizes to its content, and the
// panel's S/M/L/XL is how you change how big it is. Lines and arrows are excluded too,
// handled by endpoint dragging instead (see isLinear).
function isTransformable(el: CanvasElement): boolean {
  return !isBoundText(el) && !isLinear(el);
}

// Attaches whichever ends of a freshly drawn arrow landed on a shape.
function bindArrowEnds(
  el: CanvasElement,
  elements: CanvasElement[],
  vp: Viewport,
): CanvasElement {
  if (el.kind !== 'arrow') return el;
  const tol = bindTolerance(vp);
  const ends = endpointPositions(el);
  const start = bindableAt(elements, ends[0].point, tol, el.id);
  const end = bindableAt(elements, ends[1].point, tol, el.id);
  if (!start && !end) return el;
  return {
    ...el,
    startBinding: start
      ? { elementId: start.id, dir: bindingDirFor(start, ends[0].point) }
      : null,
    endBinding: end ? { elementId: end.id, dir: bindingDirFor(end, ends[1].point) } : null,
  };
}

// Dragging an arrow bodily detaches it. Without this the reconcile pass would pull its
// ends straight back to the shapes and the arrow would appear stuck — except when the
// shape is being dragged along with it, which is the case where staying attached is
// exactly right.
function unbindDraggedArrows(
  elements: CanvasElement[],
  movedIds: Record<string, unknown>,
): CanvasElement[] {
  let changed = false;
  const next = elements.map((el) => {
    if (el.kind !== 'arrow' || !(el.id in movedIds)) return el;
    const keepStart = el.startBinding && el.startBinding.elementId in movedIds;
    const keepEnd = el.endBinding && el.endBinding.elementId in movedIds;
    if ((el.startBinding ? keepStart : true) && (el.endBinding ? keepEnd : true)) return el;
    changed = true;
    return {
      ...el,
      startBinding: keepStart ? el.startBinding : null,
      endBinding: keepEnd ? el.endBinding : null,
    };
  });
  return changed ? next : elements;
}

// Applies the drag delta to a mid-create element. Rect/ellipse take the drag rectangle
// directly (possibly negative — normalized on commit); strokes accumulate points local
// to the element's own origin.
function extendDraft(draft: CanvasElement, start: Point, point: Point): CanvasElement {
  const dx = point.x - start.x;
  const dy = point.y - start.y;

  if (draft.kind === 'draw') {
    const points = [...draft.points, dx, dy];
    return { ...draft, points, w: Math.abs(dx), h: Math.abs(dy) };
  }
  if (draft.kind === 'line' || draft.kind === 'arrow') {
    return { ...draft, points: [0, 0, dx, dy], w: Math.abs(dx), h: Math.abs(dy) };
  }
  return { ...draft, w: dx, h: dy };
}

function finishDraft(draft: CanvasElement, zoom: number): CanvasElement | null {
  if (draft.kind === 'draw') {
    const simplified = simplifyPoints(draft.points, epsilonForZoom(zoom));
    return recomputeStrokeBounds({ ...draft, points: simplified });
  }
  const normalized = normalizeElement(draft);
  if (normalized.w < MIN_CREATE_SIZE && normalized.h < MIN_CREATE_SIZE) return null;
  return normalized;
}

function withoutMissing(ids: string[], elements: CanvasElement[]): string[] {
  return ids.filter((id) => elements.some((el) => el.id === id));
}

// Arrow attachments are reconciled after every action rather than at each site that
// could move a shape (drag, resize, rotate, undo, redo, silent reflow...). One pass at
// the boundary means an attachment cannot be left stale by a code path someone forgot.
export function sceneReducer(state: SceneState, action: SceneAction): SceneState {
  const next = baseReducer(state, action);
  if (next === state) return state;
  const elements = reconcileFrames(resolveArrowBindings(pruneBindings(next.elements)));
  return elements === next.elements ? next : { ...next, elements };
}

function baseReducer(state: SceneState, action: SceneAction): SceneState {
  switch (action.type) {
    case 'LOAD':
      return { ...initialSceneState(action.scene), tool: state.tool, style: state.style };

    case 'SET_TOOL':
      // Abandons any in-flight draft rather than committing it — switching tools
      // mid-drag is a cancel, not a finish.
      return { ...state, tool: action.tool, draft: null, drag: null, bindingHint: null };

    // Defaults for the next element only — restyling a selection goes through
    // UPDATE_ELEMENTS instead. The two are separate because a text element's font size
    // or alignment can't be changed without re-measuring and re-wrapping it, and
    // measurement is platform-specific: this reducer has no way to do it. The platform
    // builds the finished per-element patches (see stylePatchFor + layoutText) and
    // dispatches both, so one control change stays one undo step.
    case 'SET_STYLE':
      return { ...state, style: { ...state.style, ...action.patch } };

    case 'ADD_ELEMENT':
      return {
        ...state,
        elements: [...state.elements, action.element],
        selectedIds: [action.element.id],
        tool: 'select',
        history: pushHistory(state.history, state.elements),
      };

    case 'UPDATE_ELEMENTS': {
      const ids = Object.keys(action.patches);
      if (ids.length === 0) return state;
      const history = pushHistory(state.history, state.elements);
      const stamp = Date.now();
      const elements = state.elements.map((el) => {
        const patch = action.patches[el.id];
        return patch ? ({ ...el, ...patch, updatedAt: stamp } as CanvasElement) : el;
      });
      return { ...state, elements, history };
    }

    case 'POINTER_DOWN': {
      if (state.tool === 'hand') return state;

      if (state.tool === 'eraser') {
        const hit = hitTestTopmost(state.elements, action.point, tolerance(state.viewport));
        return {
          ...state,
          selectedIds: [],
          drag: { kind: 'erase', ids: hit ? [hit.id] : [], before: state.elements },
        };
      }

      if (state.tool === 'text') {
        const el = createForTool('text', state.style, action.point);
        if (!el) return state;
        return {
          ...state,
          elements: [...state.elements, el],
          selectedIds: [el.id],
          textEdit: { id: el.id, before: state.elements, isNew: true },
          draft: null,
          drag: null,
        };
      }

      if (state.tool !== 'select') {
        const draft =
          state.tool === 'frame'
            ? createFrame(state.style, action.point, state.elements.filter(isFrame).length + 1)
            : createForTool(state.tool, state.style, action.point);
        if (!draft) return state;
        return {
          ...state,
          draft,
          drag: { kind: 'create', start: action.point, before: state.elements },
          selectedIds: [],
        };
      }

      // Transform handles are tested before anything else: they float above the drawing,
      // and several sit *inside* their own element's bounds, so element hit-testing would
      // swallow them and start a move instead.
      const lone =
        state.selectedIds.length === 1
          ? (state.elements.find((el) => el.id === state.selectedIds[0]) ?? null)
          : null;
      if (lone && isLinear(lone)) {
        const index = endpointAt(lone, action.point, handleTolerance(state.viewport));
        if (index !== null) {
          // Detach the moment the end is grabbed. The reconcile pass runs after every
          // action, so an end that stayed bound would be dragged right back to its shape
          // on the very next pointer move — the drag would feel stuck. Releasing over a
          // shape re-attaches it.
          const elements = state.elements.map((el) =>
            el.id === lone.id && el.kind === 'arrow'
              ? index === 0
                ? { ...el, startBinding: null }
                : { ...el, endBinding: null }
              : el,
          );
          return {
            ...state,
            elements,
            drag: {
              kind: 'endpoint',
              id: lone.id,
              index,
              // Snapshot from *before* the detach, so undo restores the attachment too.
              before: state.elements,
              moved: false,
            },
          };
        }
      } else if (lone && isTransformable(lone)) {
        const grabbed = handleAt(lone, action.point, handleTolerance(state.viewport));
        if (grabbed === 'rotate') {
          return {
            ...state,
            drag: {
              kind: 'rotate',
              id: lone.id,
              grabOffset: initialGrabAngle(lone, action.point),
              before: state.elements,
              moved: false,
            },
          };
        }
        if (grabbed) {
          return {
            ...state,
            drag: {
              kind: 'resize',
              id: lone.id,
              handle: grabbed,
              before: state.elements,
              moved: false,
            },
          };
        }
      }

      // Select tool. Precedence: hit an element → select + start moving it; miss →
      // clear the selection. Left-drag is never a pan, which is what keeps element
      // dragging and canvas panning from ever competing for the same gesture.
      const hit = hitTestTopmost(state.elements, action.point, tolerance(state.viewport));
      if (!hit) {
        // Empty canvas starts a rubber band. The old selection is dropped right away
        // rather than on release, so it visibly clears the instant you press — holding
        // it on screen through the drag would suggest the band is adding to it. Shift
        // does mean exactly that, so it keeps the selection to union with later.
        return {
          ...state,
          selectedIds: action.additive ? state.selectedIds : [],
          drag: {
            kind: 'marquee',
            start: action.point,
            current: action.point,
            additive: !!action.additive,
            base: action.additive ? state.selectedIds : [],
          },
        };
      }

      let selectedIds: string[];
      if (action.additive) {
        selectedIds = state.selectedIds.includes(hit.id)
          ? state.selectedIds.filter((id) => id !== hit.id)
          : [...state.selectedIds, hit.id];
      } else {
        selectedIds = state.selectedIds.includes(hit.id) ? state.selectedIds : [hit.id];
      }

      // A container's label is dragged with it even though it's never selected itself —
      // otherwise moving a labelled box leaves the text behind.
      const origin: Record<string, Point> = {};
      for (const el of state.elements) {
        const dragged =
          selectedIds.includes(el.id) ||
          (isBoundText(el) && !!el.containerId && selectedIds.includes(el.containerId)) ||
          // A frame carries what it owns. This is the whole point of frames: drag the
          // region and its contents travel with it.
          (!!el.frameId && selectedIds.includes(el.frameId));
        if (dragged) origin[el.id] = { x: el.x, y: el.y };
      }
      return {
        ...state,
        selectedIds,
        drag: {
          kind: 'move',
          start: action.point,
          origin,
          before: state.elements,
          moved: false,
        },
      };
    }

    case 'POINTER_MOVE': {
      if (!state.drag) return state;

      if (state.drag.kind === 'create') {
        if (!state.draft) return state;
        const draft = extendDraft(state.draft, state.drag.start, action.point);
        // Same snap feedback as dragging an existing end — an arrow drawn from scratch
        // binds on release exactly like one that was re-pointed, so it should say so
        // while you're still deciding where to let go.
        const hint =
          draft.kind === 'arrow'
            ? (bindableAt(state.elements, action.point, bindTolerance(state.viewport))?.id ??
              null)
            : null;
        return { ...state, draft, bindingHint: hint };
      }

      if (state.drag.kind === 'resize') {
        const drag = state.drag;
        return {
          ...state,
          drag: { ...drag, moved: true },
          elements: state.elements.map((el) =>
            el.id === drag.id
              ? resizeElement(el, drag.handle, action.point, action.additive)
              : el,
          ),
        };
      }

      if (state.drag.kind === 'marquee') {
        const drag = state.drag;
        // Selection updates as the band moves rather than only on release — otherwise
        // you're dragging blind and only find out what you caught once it's too late to
        // adjust.
        const caught = caughtByBand(state.elements, drag.start, action.point);
        const ids = drag.additive ? [...new Set([...drag.base, ...caught])] : caught;
        return {
          ...state,
          selectedIds: ids,
          drag: { ...drag, current: action.point },
        };
      }

      if (state.drag.kind === 'erase') {
        const drag = state.drag;
        const hit = hitTestTopmost(state.elements, action.point, tolerance(state.viewport));
        if (!hit || drag.ids.includes(hit.id)) return state;
        return { ...state, drag: { ...drag, ids: [...drag.ids, hit.id] } };
      }

      if (state.drag.kind === 'endpoint') {
        const drag = state.drag;
        const target = state.elements.find((el) => el.id === drag.id);
        if (!target || !isLinear(target)) return state;
        const hint = bindableAt(state.elements, action.point, bindTolerance(state.viewport), drag.id);
        return {
          ...state,
          drag: { ...drag, moved: true },
          // Live feedback for what this end would attach to if released here.
          bindingHint: hint?.id ?? null,
          elements: state.elements.map((el) =>
            el.id === drag.id ? moveEndpoint(target, drag.index, action.point) : el,
          ),
        };
      }

      if (state.drag.kind === 'rotate') {
        const drag = state.drag;
        return {
          ...state,
          drag: { ...drag, moved: true },
          elements: state.elements.map((el) =>
            el.id === drag.id
              ? {
                  ...el,
                  angle: rotationFor(el, action.point, drag.grabOffset, action.additive),
                  updatedAt: Date.now(),
                }
              : el,
          ),
        };
      }

      const dx = action.point.x - state.drag.start.x;
      const dy = action.point.y - state.drag.start.y;
      if (dx === 0 && dy === 0) return state;
      const origin = state.drag.origin;
      const moved = state.elements.map((el) => {
        const from = origin[el.id];
        return from ? { ...el, x: from.x + dx, y: from.y + dy } : el;
      });
      return {
        ...state,
        elements: unbindDraggedArrows(moved, origin),
        drag: { ...state.drag, moved: true },
      };
    }

    case 'POINTER_UP': {
      const drag = state.drag;
      if (!drag) return state;

      if (drag.kind === 'erase') {
        // A sweep that touched nothing shouldn't leave an undo step behind, same as any
        // other gesture that ended without changing anything.
        if (drag.ids.length === 0) return { ...state, drag: null };
        return {
          ...state,
          elements: deleteElements(state.elements, drag.ids),
          drag: null,
          history: pushHistory(state.history, drag.before),
        };
      }

      if (drag.kind === 'marquee') {
        // Nothing to compute: POINTER_MOVE has been keeping the selection current, so
        // release only ends the gesture. A band that never moved leaves the selection
        // cleared by POINTER_DOWN, which is what a plain click on empty canvas should do.
        return { ...state, drag: null };
      }

      if (drag.kind === 'endpoint') {
        if (!drag.moved) return { ...state, drag: null, bindingHint: null };
        // Attach or detach on release: the end is bound to whatever shape it was dropped
        // on, and cleared when dropped on empty canvas. Dragging an end away from a shape
        // is therefore how you detach — no separate gesture to learn.
        const elements = state.elements.map((el) => {
          if (el.id !== drag.id || el.kind !== 'arrow') return el;
          const ends = endpointPositions(el);
          const target = bindableAt(
            state.elements,
            ends[drag.index].point,
            bindTolerance(state.viewport),
            el.id,
          );
          // The drop position picks the side: drop near an edge and the arrow pins
          // there; drop near the middle and it stays free to chase the other end.
          const binding = target
            ? { elementId: target.id, dir: bindingDirFor(target, ends[drag.index].point) }
            : null;
          return drag.index === 0
            ? { ...el, startBinding: binding }
            : { ...el, endBinding: binding };
        });
        return {
          ...state,
          elements,
          drag: null,
          bindingHint: null,
          history: pushHistory(state.history, drag.before),
        };
      }

      if (drag.kind === 'resize' || drag.kind === 'rotate') {
        // A click on a handle that never moved shouldn't leave an undo step behind.
        if (!drag.moved) return { ...state, drag: null };
        return { ...state, drag: null, history: pushHistory(state.history, drag.before) };
      }

      if (drag.kind === 'move') {
        if (!drag.moved) return { ...state, drag: null };
        const stamped = state.elements.map((el) =>
          drag.origin[el.id] ? { ...el, updatedAt: Date.now() } : el,
        );
        return {
          ...state,
          elements: stamped,
          drag: null,
          history: pushHistory(state.history, drag.before),
        };
      }

      if (!state.draft) return { ...state, drag: null, bindingHint: null };
      const finished = finishDraft(state.draft, state.viewport.zoom);
      if (!finished) return { ...state, draft: null, drag: null, bindingHint: null };
      // Attach either end that was drawn near a shape. Done on release rather than
      // mid-drag so passing over a shape on the way somewhere else doesn't grab it.
      const bound = bindArrowEnds(finished, state.elements, state.viewport);
      return {
        ...state,
        elements: [...state.elements, bound],
        selectedIds: [finished.id],
        draft: null,
        drag: null,
        bindingHint: null,
        // Returning to the select tool after each shape matches every drawing app the
        // muscle memory comes from, and makes "draw one thing, then move it" the
        // one-gesture-each default.
        tool: 'select',
        history: pushHistory(state.history, drag.before),
      };
    }

    case 'PAN_BY_SCREEN':
      return { ...state, viewport: panByScreen(state.viewport, action.dx, action.dy) };

    case 'ZOOM_AT':
      return { ...state, viewport: zoomAt(state.viewport, action.screen, action.factor) };

    case 'SET_VIEWPORT':
      return { ...state, viewport: action.viewport };

    case 'SELECT':
      return { ...state, selectedIds: withoutMissing(action.ids, state.elements) };

    case 'DELETE_SELECTED': {
      if (state.selectedIds.length === 0) return state;
      return {
        ...state,
        elements: deleteElements(state.elements, state.selectedIds),
        selectedIds: [],
        history: pushHistory(state.history, state.elements),
      };
    }

    case 'RENAME_FRAME': {
      const target = state.elements.find((el) => el.id === action.id);
      if (!target || !isFrame(target) || target.name === action.name) return state;
      return {
        ...state,
        elements: state.elements.map((el) =>
          el.id === action.id ? { ...el, name: action.name } : el,
        ),
        history: pushHistory(state.history, state.elements),
      };
    }

    case 'REORDER': {
      if (state.selectedIds.length === 0) return state;
      const elements = reorder(state.elements, state.selectedIds, action.mode);
      // Already at the requested end — don't burn an undo step on a no-op.
      if (elements.every((el, i) => el === state.elements[i])) return state;
      return { ...state, elements, history: pushHistory(state.history, state.elements) };
    }

    case 'BEGIN_CONTAINER_TEXT': {
      const container = state.elements.find((el) => el.id === action.containerId);
      if (!container || !isContainer(container)) return state;

      const existing = boundTextOf(state.elements, container.id);
      if (existing) {
        return {
          ...state,
          selectedIds: [container.id],
          textEdit: { id: existing.id, before: state.elements, isNew: false },
        };
      }

      const text = createBoundText(state.style, container.id, innerBoxOf(container));
      // Inserted directly after its container so the label draws on top of the shape.
      // layers.ts keeps the pair adjacent through every reorder.
      const index = state.elements.findIndex((el) => el.id === container.id);
      const elements = [...state.elements];
      elements.splice(index + 1, 0, text);
      elements[index] = { ...container, boundTextId: text.id };

      return {
        ...state,
        elements,
        selectedIds: [container.id],
        textEdit: { id: text.id, before: state.elements, isNew: true },
        draft: null,
        drag: null,
      };
    }

    case 'BEGIN_TEXT_EDIT': {
      const target = state.elements.find((el) => el.id === action.id);
      if (!target || target.kind !== 'text') return state;
      return {
        ...state,
        selectedIds: [target.id],
        textEdit: { id: target.id, before: state.elements, isNew: false },
      };
    }

    case 'COMMIT_TEXT': {
      const edit = state.textEdit;
      if (!edit) return state;

      // An empty commit deletes the element and rewinds to `before` — for a brand-new
      // box that means it never existed, and for an existing one it's a real delete.
      if (action.text.trim() === '') {
        const rewound = edit.before
          .filter((el) => el.id !== edit.id)
          // Emptying an existing label unbinds it from its shape; without this the
          // container keeps pointing at an element that no longer exists.
          .map((el) =>
            isContainer(el) && el.boundTextId === edit.id ? { ...el, boundTextId: null } : el,
          );
        return {
          ...state,
          elements: rewound,
          selectedIds: [],
          textEdit: null,
          tool: 'select',
          history: edit.isNew ? state.history : pushHistory(state.history, edit.before),
        };
      }

      const stamp = Date.now();
      const elements = state.elements.map((el) => {
        if (el.id === edit.id && el.kind === 'text') {
          return {
            ...el,
            text: action.text,
            lines: action.lines,
            w: action.w,
            h: action.h,
            // Bound text is repositioned by its vertical alignment; free text stays put.
            x: action.x ?? el.x,
            y: action.y ?? el.y,
            updatedAt: stamp,
          };
        }
        // The container grows to hold overflow, in the same commit as the text itself.
        if (action.container && el.id === action.container.id) {
          return { ...el, h: action.container.h, updatedAt: stamp };
        }
        return el;
      });
      return {
        ...state,
        elements,
        textEdit: null,
        // Back to select, same as after drawing a shape — otherwise the click that ends
        // one text box immediately opens the next.
        tool: 'select',
        history: pushHistory(state.history, edit.before),
      };
    }

    case 'UPDATE_ELEMENTS_SILENT': {
      const ids = Object.keys(action.patches);
      if (ids.length === 0) return state;
      let changed = false;
      const elements = state.elements.map((el) => {
        const patch = action.patches[el.id];
        if (!patch) return el;
        // Identity check so a redundant dispatch can't drive a re-render loop: these
        // fire from effects that read the very state they write.
        if (Object.entries(patch).every(([k, v]) => (el as Record<string, unknown>)[k] === v)) {
          return el;
        }
        changed = true;
        return { ...el, ...patch } as CanvasElement;
      });
      return changed ? { ...state, elements } : state;
    }

    case 'CANCEL_TEXT': {
      const edit = state.textEdit;
      if (!edit) return state;
      return { ...state, elements: edit.before, selectedIds: [], textEdit: null, tool: 'select' };
    }

    case 'UNDO': {
      const result = undo(state.history, state.elements);
      if (!result) return state;
      return {
        ...state,
        elements: result.elements,
        history: result.history,
        selectedIds: withoutMissing(state.selectedIds, result.elements),
        draft: null,
        drag: null,
        textEdit: null,
      };
    }

    case 'REDO': {
      const result = redo(state.history, state.elements);
      if (!result) return state;
      return {
        ...state,
        elements: result.elements,
        history: result.history,
        selectedIds: withoutMissing(state.selectedIds, result.elements),
        draft: null,
        drag: null,
        textEdit: null,
      };
    }

    default:
      return state;
  }
}

// Exported for renderers that want to draw the in-progress element with the same code
// path as committed ones.
export function visibleElements(state: SceneState): CanvasElement[] {
  if (!state.draft) return state.elements;
  const draft = isStrokeElement(state.draft) ? state.draft : normalizeElement(state.draft);
  return [...state.elements, draft];
}
