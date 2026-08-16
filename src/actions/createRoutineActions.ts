import type { Routine } from '../types.js';
import type { StorageAdapter } from '../storage/StorageAdapter.js';
import { dateKey } from '../time.js';

// Platform-agnostic port of kaori-app's src/providers/actions/routineActions.ts.
// kaori-app generates the routine id one level up (in StoreProvider) so it can
// pre-build the object for a notification-scheduling call before state exists — that
// reason doesn't apply here (notification scheduling is a separate, deferred phase),
// so addRoutine generates its own id, same as addTask/addNote.
export function createRoutineActions(storage: StorageAdapter<Routine>) {
  async function addRoutine(
    title: string,
    daysOfWeek: number[],
    reminderTime: string | null,
    links: Record<string, string> = {},
  ): Promise<Routine> {
    const createdAt = new Date().toISOString();
    const routine: Routine = {
      id: createId(),
      title,
      daysOfWeek,
      reminderTime,
      active: true,
      createdAt,
      pinned: false,
      completions: {},
      links,
    };
    await storage.create(routine);
    return routine;
  }

  async function updateRoutine(
    id: string,
    patch: Partial<Pick<Routine, 'title' | 'daysOfWeek' | 'reminderTime' | 'active' | 'links'>>,
  ): Promise<void> {
    await storage.update(id, patch);
  }

  // StorageAdapter has no get(id) — caller passes the routine's current `completions`
  // map in (same reasoning as createTaskActions.toggleTask).
  async function toggleRoutineDone(
    id: string,
    currentCompletions: Record<string, boolean>,
    date: Date = new Date(),
  ): Promise<void> {
    const key = dateKey(date);
    await storage.update(id, {
      completions: { ...currentCompletions, [key]: !currentCompletions[key] },
    });
  }

  // Does NOT touch `active` — pausing (active: false) is an independent concept from
  // archiving, both exist separately in kaori-app.
  async function archiveRoutine(id: string, archived: boolean): Promise<void> {
    await storage.update(id, { archived });
  }

  async function deleteRoutine(id: string): Promise<void> {
    await storage.remove(id);
  }

  async function pinRoutine(id: string, pinned: boolean): Promise<void> {
    await storage.update(id, { pinned });
  }

  return { addRoutine, updateRoutine, toggleRoutineDone, deleteRoutine, archiveRoutine, pinRoutine };
}

function createId(): string {
  return Date.now().toString();
}
