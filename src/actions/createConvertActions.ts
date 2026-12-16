import type { Note, Task } from '../types.js';
import type { StorageAdapter } from '../storage/StorageAdapter.js';
import { createId } from '../id.js';
import { computeDisplayStrings } from '../time.js';

// Turning a note into an action and back, as kaori-app's StoreProvider does: folder, pin and
// links carry over, the kind and the dates don't. The new entry is written before the old one
// is removed, so a failure in between leaves a duplicate rather than losing the text.
export function createConvertActions(noteStorage: StorageAdapter<Note>, taskStorage: StorageAdapter<Task>) {
  async function convertNoteToTask(note: Note): Promise<Task> {
    const task: Task = {
      id: createId(),
      folder: note.folder,
      title: note.text,
      dueDate: null,
      done: false,
      createdAt: new Date().toISOString(),
      pinned: note.pinned,
      links: { ...note.links },
    };
    await taskStorage.create(task);
    await noteStorage.remove(note.id);
    return task;
  }

  async function convertTaskToNote(task: Task): Promise<Note> {
    const createdAt = new Date().toISOString();
    const note: Note = {
      id: createId(),
      folder: task.folder,
      text: task.title,
      ...computeDisplayStrings(createdAt),
      createdAt,
      tags: [],
      pinned: task.pinned,
      links: { ...task.links },
    };
    await noteStorage.create(note);
    await taskStorage.remove(task.id);
    return note;
  }

  return { convertNoteToTask, convertTaskToNote };
}
