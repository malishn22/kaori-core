import type { Folder, Note, Task } from '../types.js';
import type { StorageAdapter } from '../storage/StorageAdapter.js';

// Platform-agnostic port of kaori-app's src/providers/actions/folderActions.ts.
// deleteFolder/archiveFolder cascade to Notes and Tasks (routines have no folder
// field), so this needs their adapters too. StorageAdapter has no query-by-field, so
// cascades do list() -> filter -> update() each match — fine at this app's scale.
//
// folder.count/folder.updated are deliberately NOT maintained anywhere in this port:
// kaori-app's own UI never reads them (folder screens compute note/task counts live
// via .filter()/.reduce() instead), so replicating the increment/decrement bookkeeping
// would just be dead weight matching an inconsistency that already exists upstream
// (only addNote bumps count there; addTask never does).
export function createFolderActions(
  folderStorage: StorageAdapter<Folder>,
  noteStorage: StorageAdapter<Note>,
  taskStorage: StorageAdapter<Task>,
) {
  async function addFolder(name: string, color: string, note: string): Promise<Folder> {
    const existing = await folderStorage.list();
    const createdAt = new Date().toISOString();
    const folder: Folder = {
      id: createId(),
      name,
      count: 0,
      color,
      updated: createdAt,
      note,
      createdAt,
      pinned: false,
      order: existing.length,
    };
    await folderStorage.create(folder);
    return folder;
  }

  async function pinFolder(id: string, pinned: boolean): Promise<void> {
    await folderStorage.update(id, { pinned });
  }

  async function updateFolderColor(id: string, color: string): Promise<void> {
    await folderStorage.update(id, { color });
  }

  async function renameFolder(id: string, name: string): Promise<void> {
    await folderStorage.update(id, { name });
  }

  async function deleteFolder(id: string): Promise<void> {
    await folderStorage.remove(id);
    const [notes, tasks] = await Promise.all([noteStorage.list(), taskStorage.list()]);
    await Promise.all([
      ...notes.filter((n) => n.folder === id).map((n) => noteStorage.update(n.id, { folder: null })),
      ...tasks.filter((t) => t.folder === id).map((t) => taskStorage.update(t.id, { folder: null })),
    ]);
  }

  async function archiveFolder(id: string, archived: boolean): Promise<void> {
    await folderStorage.update(id, { archived });
    const [notes, tasks] = await Promise.all([noteStorage.list(), taskStorage.list()]);
    await Promise.all([
      ...notes.filter((n) => n.folder === id).map((n) => noteStorage.update(n.id, { archived })),
      ...tasks.filter((t) => t.folder === id).map((t) => taskStorage.update(t.id, { archived })),
    ]);
  }

  async function reorderFolders(orderedIds: string[]): Promise<void> {
    const folders = await folderStorage.list();
    await Promise.all(
      folders.map((f) => {
        const idx = orderedIds.indexOf(f.id);
        return idx === -1 ? Promise.resolve() : folderStorage.update(f.id, { order: idx });
      }),
    );
  }

  return {
    addFolder,
    pinFolder,
    deleteFolder,
    updateFolderColor,
    renameFolder,
    archiveFolder,
    reorderFolders,
  };
}

function createId(): string {
  return Date.now().toString();
}
