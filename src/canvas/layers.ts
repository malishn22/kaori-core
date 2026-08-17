import type { CanvasElement } from './types.js';
import { isBoundText } from './types.js';

// Z-order is array order — index 0 draws first, last draws on top. There is no `z` field
// to keep in sync, so reordering is pure array surgery.
//
// Everything here works on *groups* rather than individual elements: a shape and its
// bound text are one visual object, and separating them would draw a label behind its own
// box. A group is a container followed by its text; every other element is a group of one.

type Group = { ids: string[]; elements: CanvasElement[]; selected: boolean };

function groupsOf(elements: CanvasElement[], selectedIds: string[]): Group[] {
  const groups: Group[] = [];
  const consumed = new Set<string>();

  for (const el of elements) {
    if (consumed.has(el.id)) continue;
    if (isBoundText(el)) {
      // A label whose container sits elsewhere in the array (possible in a scene edited
      // by an older build) travels alone rather than being silently dropped.
      const owner = elements.find((c) => c.id === el.containerId);
      if (owner) continue;
      groups.push({ ids: [el.id], elements: [el], selected: selectedIds.includes(el.id) });
      continue;
    }
    const label = elements.find((t) => isBoundText(t) && t.containerId === el.id);
    if (label) {
      consumed.add(label.id);
      groups.push({
        ids: [el.id, label.id],
        elements: [el, label],
        selected: selectedIds.includes(el.id),
      });
    } else {
      groups.push({ ids: [el.id], elements: [el], selected: selectedIds.includes(el.id) });
    }
  }
  return groups;
}

function flatten(groups: Group[]): CanvasElement[] {
  return groups.flatMap((g) => g.elements);
}

export function bringToFront(elements: CanvasElement[], ids: string[]): CanvasElement[] {
  const groups = groupsOf(elements, ids);
  // Relative order within the moved set is preserved — a selection sent to the front
  // keeps its own internal stacking.
  return flatten([...groups.filter((g) => !g.selected), ...groups.filter((g) => g.selected)]);
}

export function sendToBack(elements: CanvasElement[], ids: string[]): CanvasElement[] {
  const groups = groupsOf(elements, ids);
  return flatten([...groups.filter((g) => g.selected), ...groups.filter((g) => !g.selected)]);
}

// One step at a time, walking from the top down so a contiguous run of selected groups
// moves as a block instead of the topmost one leapfrogging its own neighbours.
export function bringForward(elements: CanvasElement[], ids: string[]): CanvasElement[] {
  const groups = groupsOf(elements, ids);
  for (let i = groups.length - 2; i >= 0; i -= 1) {
    if (groups[i].selected && !groups[i + 1].selected) {
      [groups[i], groups[i + 1]] = [groups[i + 1], groups[i]];
    }
  }
  return flatten(groups);
}

export function sendBackward(elements: CanvasElement[], ids: string[]): CanvasElement[] {
  const groups = groupsOf(elements, ids);
  for (let i = 1; i < groups.length; i += 1) {
    if (groups[i].selected && !groups[i - 1].selected) {
      [groups[i], groups[i - 1]] = [groups[i - 1], groups[i]];
    }
  }
  return flatten(groups);
}

export type ReorderMode = 'front' | 'forward' | 'backward' | 'back';

export function reorder(
  elements: CanvasElement[],
  ids: string[],
  mode: ReorderMode,
): CanvasElement[] {
  switch (mode) {
    case 'front':
      return bringToFront(elements, ids);
    case 'back':
      return sendToBack(elements, ids);
    case 'forward':
      return bringForward(elements, ids);
    case 'backward':
      return sendBackward(elements, ids);
  }
}
