// Binary assets referenced by a scene — images today, conceivably other embeds later.
// Deliberately separate from CanvasSceneStorage: a scene is small, re-serialized on
// every debounced save, and read in full whenever a canvas opens. Image bytes are large,
// written exactly once, and only needed for the images actually on screen. Storing them
// together would mean rewriting megabytes on every stroke.
//
// `id` is a content hash, so the same picture dropped twice is stored once and both
// elements point at one row.
export type CanvasFile = {
  id: string;
  mimeType: string;
  data: Uint8Array;
};

export interface CanvasFileStorage {
  get(id: string): Promise<CanvasFile | null>;
  // Idempotent by construction: the id is derived from the bytes, so re-saving the same
  // file is a no-op rather than a duplicate.
  put(file: CanvasFile): Promise<void>;
  // Drops any file no scene references. Called on canvas delete; safe to call anytime.
  prune(referencedIds: string[]): Promise<void>;
}

// FNV-1a over the bytes. Not cryptographic — this only needs to tell two images apart
// and be stable across runs, and it's fast enough to hash a photo on the UI thread.
export function hashBytes(data: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 1) {
    hash ^= data[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // Length is mixed in so two same-hash-different-length blobs can't collide silently.
  return `${hash.toString(36)}-${data.length.toString(36)}`;
}
