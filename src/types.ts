// The single source of truth for Kaori's data types, shared by kaori-app and kaori-desktop.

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

/** What a Note records. An entry of kind "action" is a Task, not a Note. */
export type NoteKind = 'note' | 'experience' | 'mood';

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
  kind?: NoteKind; // absent = 'note' (every note written before kinds existed)
};

// defaultFolder is deliberately not ported from kaori-app's Profile type — its picker
// sheet is dead/unreachable code there (nothing ever opens it), so there's nothing
// working to mirror.
export type Profile = {
  name: string;
  initial: string;
};

export const DEFAULT_PROFILE: Profile = { name: 'Mali', initial: 'm' };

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
