import type { CanvasScene } from '../canvas/types.js';

// Deliberately not a StorageAdapter<T>: there is no `list()` (nothing ever wants every
// scene at once — that's the whole reason scenes live apart from the Canvas metadata),
// and `put` is a whole-document replace with no patch semantics.
//
// Implementations MUST reject on write failure rather than swallowing it. Notes lose a
// sentence when a write is dropped; a canvas loses the drawing, with nothing on screen
// to hint that it happened.
export interface CanvasSceneStorage {
  get(canvasId: string): Promise<CanvasScene | null>;
  put(canvasId: string, scene: CanvasScene): Promise<void>;
  remove(canvasId: string): Promise<void>;
}
