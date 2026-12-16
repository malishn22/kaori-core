import type { NoteKind } from './types.js';

/** The four kinds of entry. An action is a Task; the other three are Notes with a `kind`. */
export type EntryKind = 'action' | NoteKind;

/** In the order they are offered. */
export const NOTE_KINDS: NoteKind[] = ['note', 'experience', 'mood'];

// The same in every tone and accent, so a colour always means the same kind.
export const KIND_COLORS: Record<EntryKind, string> = {
  action: '#E0B45C', // gold
  experience: '#8FB8D4', // sky blue
  note: '#A9C29A', // sage green
  mood: '#D99AAE', // rose
};
