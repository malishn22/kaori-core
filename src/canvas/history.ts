import type { CanvasElement } from './types.js';

// Snapshot ring over the elements array, not a command stack. The reducer never mutates,
// so a snapshot is one array of pointers — a few KB for hundreds of elements. A command
// stack would need a correct inverse for every operation and goes subtly wrong the first
// time one op touches several elements (multi-select move, delete-then-reorder), which is
// exactly the "undo that lies" failure this is meant to avoid.
export const HISTORY_LIMIT = 50;

export type HistoryStacks = {
  past: CanvasElement[][];
  future: CanvasElement[][];
};

export const EMPTY_HISTORY: HistoryStacks = { past: [], future: [] };

// Call with the elements array *before* the mutation. Any new edit clears the redo
// stack — the standard, and the only behavior that can't produce a redo applied on top
// of a diverged document.
export function pushHistory(history: HistoryStacks, before: CanvasElement[]): HistoryStacks {
  const past =
    history.past.length >= HISTORY_LIMIT
      ? [...history.past.slice(history.past.length - HISTORY_LIMIT + 1), before]
      : [...history.past, before];
  return { past, future: [] };
}

export function undo(
  history: HistoryStacks,
  current: CanvasElement[],
): { elements: CanvasElement[]; history: HistoryStacks } | null {
  if (history.past.length === 0) return null;
  const elements = history.past[history.past.length - 1];
  return {
    elements,
    history: { past: history.past.slice(0, -1), future: [...history.future, current] },
  };
}

export function redo(
  history: HistoryStacks,
  current: CanvasElement[],
): { elements: CanvasElement[]; history: HistoryStacks } | null {
  if (history.future.length === 0) return null;
  const elements = history.future[history.future.length - 1];
  return {
    elements,
    history: { past: [...history.past, current], future: history.future.slice(0, -1) },
  };
}
