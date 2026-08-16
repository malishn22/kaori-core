import type { Settings } from '../theme/types.js';

// Settings is a singleton row, not a list — StorageAdapter<T>'s list/create/update/
// remove shape doesn't fit (there's nothing to list or create, just one row to read and
// patch). Separate minimal contract instead. Only kaori-desktop implements this today
// (SqliteSettingsAdapter), but it lives here for the same reason StorageAdapter<T>
// does: a platform-agnostic shape ready for kaori-app to adopt later if/when it depends
// on this package.
export interface SettingsStorage {
  get(): Promise<Settings>;
  update(patch: Partial<Settings>): Promise<Settings>;
}
