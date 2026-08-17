import type { Canvas } from '../types.js';
import type { StorageAdapter } from '../storage/StorageAdapter.js';
import type { CanvasSceneStorage } from '../storage/CanvasSceneStorage.js';

// Same factory shape as createNoteActions — storage-agnostic operations, caller owns how
// results reach UI state. The extra `scenes` dependency exists only so deleteCanvas can
// drop the scene alongside the row; on mobile they're separate AsyncStorage keys, so a
// metadata-only delete would orphan the scene blob forever.
export function createCanvasActions(
  storage: StorageAdapter<Canvas>,
  scenes: CanvasSceneStorage,
) {
  async function addCanvas(title: string, folderId: string | null): Promise<Canvas> {
    const now = new Date().toISOString();
    const canvas: Canvas = {
      id: createId(),
      title: title.trim() || 'untitled',
      folder: folderId,
      createdAt: now,
      updatedAt: now,
      pinned: false,
      links: {},
    };
    await storage.create(canvas);
    return canvas;
  }

  async function updateCanvas(
    id: string,
    patch: Partial<Pick<Canvas, 'title' | 'folder' | 'pinned' | 'links'>>,
  ): Promise<void> {
    await storage.update(id, { ...patch, updatedAt: new Date().toISOString() });
  }

  // Bumps updatedAt without touching any other field — called after a scene save so the
  // list's "edited" timestamp reflects drawing, not just renaming.
  async function touchCanvas(id: string): Promise<void> {
    await storage.update(id, { updatedAt: new Date().toISOString() });
  }

  async function deleteCanvas(id: string): Promise<void> {
    await scenes.remove(id);
    await storage.remove(id);
  }

  async function archiveCanvas(id: string, archived: boolean): Promise<void> {
    await storage.update(id, { archived });
  }

  async function pinCanvas(id: string, pinned: boolean): Promise<void> {
    await storage.update(id, { pinned });
  }

  return { addCanvas, updateCanvas, touchCanvas, deleteCanvas, archiveCanvas, pinCanvas };
}

function createId(): string {
  return Date.now().toString();
}
