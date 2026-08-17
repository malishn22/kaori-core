import type { CanvasElement, CanvasScene, Point, Viewport } from './types.js';
import { isBoundText, isContainer, isStrokeElement } from './types.js';
import type { ElementStyle } from './factories.js';
import { DEFAULT_STYLE, createBoundText, createForTool } from './factories.js';
import { boundTextOf, innerBoxOf } from './binding.js';
import type { ReorderMode } from './layers.js';
import { reorder } from './layers.js';
import { hitTestTopmost, normalizeElement, recomputeStrokeBounds } from './geometry.js';
import { epsilonForZoom, simplifyPoints } from './simplify.js';
import type { HistoryStacks } from './history.js';
import { EMPTY_HISTORY, pushHistory, redo, undo } from './history.js';
import { DEFAULT_VIEWPORT, panByScreen, zoomAt } from './viewport.js';
import { emptyScene } from './serialize.js';

export type CanvasTool = 'select' | 'hand' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'draw' | 'text';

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
    };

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
  history: HistoryStacks;
};

export type SceneAction =
  | { type: 'LOAD'; scene: CanvasScene }
  | { type: 'SET_TOOL'; tool: CanvasTool }
  | { type: 'SET_STYLE'; patch: Partial<ElementStyle> }
  | { type: 'UPDATE_ELEMENTS'; patches: Record<string, Partial<CanvasElement>> }
  | { type: 'POINTER_DOWN'; point: Point; additive?: boolean }
  | { type: 'POINTER_MOVE'; point: Point }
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
  // Live container growth while a label is being typed. Deliberately outside history:
  // one entry per keystroke would bury every other edit under a wall of undo steps. The
  // whole edit is still one undo step, because COMMIT_TEXT restores from the snapshot
  // taken when the edit opened — which predates every one of these.
  | { type: 'SET_CONTAINER_HEIGHT'; id: string; h: number }
  | { type: 'CANCEL_TEXT' }
  | { type: 'REORDER'; mode: ReorderMode }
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

export function sceneReducer(state: SceneState, action: SceneAction): SceneState {
  switch (action.type) {
    case 'LOAD':
      return { ...initialSceneState(action.scene), tool: state.tool, style: state.style };

    case 'SET_TOOL':
      // Abandons any in-flight draft rather than committing it — switching tools
      // mid-drag is a cancel, not a finish.
      return { ...state, tool: action.tool, draft: null, drag: null };

    // Defaults for the next element only — restyling a selection goes through
    // UPDATE_ELEMENTS instead. The two are separate because a text element's font size
    // or alignment can't be changed without re-measuring and re-wrapping it, and
    // measurement is platform-specific: this reducer has no way to do it. The platform
    // builds the finished per-element patches (see stylePatchFor + layoutText) and
    // dispatches both, so one control change stays one undo step.
    case 'SET_STYLE':
      return { ...state, style: { ...state.style, ...action.patch } };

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
        const draft = createForTool(state.tool, state.style, action.point);
        if (!draft) return state;
        return {
          ...state,
          draft,
          drag: { kind: 'create', start: action.point, before: state.elements },
          selectedIds: [],
        };
      }

      // Select tool. Precedence: hit an element → select + start moving it; miss →
      // clear the selection. Left-drag is never a pan, which is what keeps element
      // dragging and canvas panning from ever competing for the same gesture.
      const hit = hitTestTopmost(state.elements, action.point, tolerance(state.viewport));
      if (!hit) {
        return { ...state, selectedIds: action.additive ? state.selectedIds : [], drag: null };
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
          (isBoundText(el) && !!el.containerId && selectedIds.includes(el.containerId));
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
        return { ...state, draft: extendDraft(state.draft, state.drag.start, action.point) };
      }

      const dx = action.point.x - state.drag.start.x;
      const dy = action.point.y - state.drag.start.y;
      if (dx === 0 && dy === 0) return state;
      const origin = state.drag.origin;
      const elements = state.elements.map((el) => {
        const from = origin[el.id];
        return from ? { ...el, x: from.x + dx, y: from.y + dy } : el;
      });
      return { ...state, elements, drag: { ...state.drag, moved: true } };
    }

    case 'POINTER_UP': {
      const drag = state.drag;
      if (!drag) return state;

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

      if (!state.draft) return { ...state, drag: null };
      const finished = finishDraft(state.draft, state.viewport.zoom);
      if (!finished) return { ...state, draft: null, drag: null };
      return {
        ...state,
        elements: [...state.elements, finished],
        selectedIds: [finished.id],
        draft: null,
        drag: null,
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
      const doomed = new Set(state.selectedIds);
      // Deleting a shape takes its label with it — a label with no container would be
      // unselectable (hit-testing skips bound text) and therefore unreachable forever.
      for (const el of state.elements) {
        if (isBoundText(el) && el.containerId && doomed.has(el.containerId)) doomed.add(el.id);
      }
      const elements = state.elements
        .filter((el) => !doomed.has(el.id))
        // The reverse case: a label deleted on its own leaves the container pointing at
        // an id that no longer exists.
        .map((el) =>
          isContainer(el) && el.boundTextId && doomed.has(el.boundTextId)
            ? { ...el, boundTextId: null }
            : el,
        );
      return {
        ...state,
        elements,
        selectedIds: [],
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

    case 'SET_CONTAINER_HEIGHT': {
      const target = state.elements.find((el) => el.id === action.id);
      if (!target || !isContainer(target) || target.h === action.h) return state;
      return {
        ...state,
        elements: state.elements.map((el) => (el.id === action.id ? { ...el, h: action.h } : el)),
      };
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
