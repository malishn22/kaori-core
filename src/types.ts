// Mirrors kaori-app's src/types/data.ts. Kept in lockstep by hand for now — if the two
// ever drift, kaori-app's copy is the source of truth (it's the older, production app).

export type Folder = {
  id: string;
  name: string;
  count: number;
  color: string;
  updated: string;
  note: string;
  createdAt: string;
  pinned: boolean;
  archived?: boolean;
  order?: number;
};

export type Note = {
  id: string;
  folder: string | null;
  text: string;
  time: string;
  date: string;
  createdAt: string;
  tags: string[];
  pinned: boolean;
  links: Record<string, string>;
  archived?: boolean;
};

// defaultFolder is deliberately not ported from kaori-app's Profile type — its picker
// sheet is dead/unreachable code there (nothing ever opens it), so there's nothing
// working to mirror.
export type Profile = {
  name: string;
  initial: string;
};

export const DEFAULT_PROFILE: Profile = { name: 'Mali', initial: 'm' };

// The list-row metadata for a drawing. Deliberately holds no scene data: scenes are
// large, only ever opened one at a time, and live behind CanvasSceneStorage instead —
// so listing canvases never parses a single stroke. Field conventions otherwise match
// Note/Task/Routine exactly (id/createdAt/pinned/archived/links).
export type Canvas = {
  id: string;
  title: string;
  folder: string | null;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  archived?: boolean;
  links: Record<string, string>;
};

export type Task = {
  id: string;
  folder: string | null;
  title: string;
  dueDate: string | null;
  reminderAt?: string | null;
  done: boolean;
  createdAt: string;
  pinned: boolean;
  archived?: boolean;
  links: Record<string, string>;
};

export type Routine = {
  id: string;
  title: string;
  daysOfWeek: number[]; // 0=Sun..6=Sat, matches Date.getDay()
  reminderTime: string | null; // 'HH:mm' 24h, date-independent; null = no notification
  active: boolean;
  createdAt: string;
  pinned: boolean;
  archived?: boolean;
  completions: Record<string, boolean>; // date key 'YYYY-MM-DD' -> done
  links: Record<string, string>;
};
