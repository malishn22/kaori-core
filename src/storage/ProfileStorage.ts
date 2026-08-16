import type { Profile } from '../types.js';

// Same shape as SettingsStorage (singleton row, get/update) — kept as its own interface
// rather than merged into Settings/theme's storage, since identity (name/initial) is a
// genuinely different concern from tone/accent/notifications, even though kaori-desktop
// happens to physically store both in the same one-row `settings` table.
export interface ProfileStorage {
  get(): Promise<Profile>;
  update(patch: Partial<Profile>): Promise<Profile>;
}
