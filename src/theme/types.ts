// Ported from kaori-app's src/theme/types.ts — desktop-relevant subset only.
// hapticOnSave is deliberately NOT included: kaori-desktop has no haptic feedback
// concept anywhere (mouse-driven app), so there's nothing for it to control here.
export type Tone = 'warm-ink' | 'pure-black' | 'cool' | 'forest';
export type Accent = 'amber' | 'cream' | 'coral' | 'sage' | 'mono';

export type Settings = {
  tone: Tone;
  accent: Accent;
  notificationsEnabled: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  tone: 'warm-ink',
  accent: 'amber',
  notificationsEnabled: true,
};
