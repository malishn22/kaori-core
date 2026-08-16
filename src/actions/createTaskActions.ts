import type { Task } from '../types.js';
import type { StorageAdapter } from '../storage/StorageAdapter.js';

// Platform-agnostic port of kaori-app's src/providers/actions/taskActions.ts, adapted
// to StorageAdapter<Task> the same way createNoteActions was. Folder.updated bumping
// (kaori-app's addTask does this) is deliberately dropped — see createFolderActions.ts
// for why folder.count/updated aren't maintained anywhere in this port.
export function createTaskActions(storage: StorageAdapter<Task>) {
  async function addTask(
    title: string,
    dueDate: string | null,
    folderId: string | null,
    reminderAt?: string | null,
    links: Record<string, string> = {},
  ): Promise<Task> {
    const createdAt = new Date().toISOString();
    const task: Task = {
      id: createId(),
      folder: folderId,
      title,
      dueDate,
      ...(reminderAt != null && { reminderAt }),
      done: false,
      createdAt,
      pinned: false,
      links,
    };
    await storage.create(task);
    return task;
  }

  async function updateTask(
    id: string,
    patch: Partial<Pick<Task, 'title' | 'dueDate' | 'reminderAt' | 'folder' | 'links'>>,
  ): Promise<void> {
    await storage.update(id, patch);
  }

  // StorageAdapter has no get(id) — the caller (a hook already holding the array in
  // React state) passes the task's current `done` value in, rather than this function
  // re-fetching it. Deliberate divergence from kaori-app's setState-callback style,
  // which had `prev` for free.
  async function toggleTask(id: string, currentlyDone: boolean): Promise<void> {
    await storage.update(id, { done: !currentlyDone, archived: !currentlyDone });
  }

  async function archiveTask(id: string, archived: boolean): Promise<void> {
    await storage.update(id, { archived, ...(!archived && { done: false }) });
  }

  async function deleteTask(id: string): Promise<void> {
    await storage.remove(id);
  }

  async function pinTask(id: string, pinned: boolean): Promise<void> {
    await storage.update(id, { pinned });
  }

  return { addTask, updateTask, toggleTask, deleteTask, archiveTask, pinTask };
}

function createId(): string {
  return Date.now().toString();
}
