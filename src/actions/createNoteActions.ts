import type { Note } from '../types.js';
import type { StorageAdapter } from '../storage/StorageAdapter.js';

// Platform-agnostic rewrite of kaori-app's src/providers/actions/noteActions.ts pattern:
// same operation shapes, decoupled from React state setters and AsyncStorage specifics.
// Operates purely against a StorageAdapter<Note> — the caller owns how results get back
// into UI state (e.g. a refetch, or its own store).
export function createNoteActions(storage: StorageAdapter<Note>) {
  async function addNote(text: string, folderId: string | null): Promise<Note> {
    const createdAt = new Date().toISOString();
    const { time, date } = computeDisplayStrings(createdAt);
    const note: Note = {
      id: createId(),
      folder: folderId,
      text,
      time,
      date,
      createdAt,
      tags: [],
      pinned: false,
      links: {},
    };
    await storage.create(note);
    return note;
  }

  async function updateNote(
    id: string,
    patch: Partial<Pick<Note, 'text' | 'folder' | 'pinned' | 'links'>>,
  ): Promise<void> {
    await storage.update(id, patch);
  }

  async function deleteNote(id: string): Promise<void> {
    await storage.remove(id);
  }

  // Was previously only reachable as a side effect of archiving a note's parent folder
  // (createFolderActions.archiveFolder writes `archived` to note storage directly) — a
  // standalone action, mirroring archiveTask/archiveRoutine/archiveFolder, so notes can
  // be archived/restored independent of any folder.
  async function archiveNote(id: string, archived: boolean): Promise<void> {
    await storage.update(id, { archived });
  }

  // Mirrors pinTask/pinRoutine/pinFolder — Note was the only one of the four entity
  // types missing a standalone pin action (updateNote's patch type covers `pinned` but
  // had no dedicated wrapper).
  async function pinNote(id: string, pinned: boolean): Promise<void> {
    await storage.update(id, { pinned });
  }

  return { addNote, updateNote, deleteNote, archiveNote, pinNote };
}

function createId(): string {
  return Date.now().toString();
}

// Minimal mirror of kaori-app's utils/time.ts computeDisplayStrings — just enough for
// the Note.time/Note.date display fields. Not a full port of that util.
function computeDisplayStrings(iso: string): { time: string; date: string } {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return { time, date };
}
