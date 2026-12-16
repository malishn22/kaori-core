import type { Folder, Note, Task, Routine, Profile } from './types.js';

export type ExportPayload = {
  exportedAt: string;
  folders: Pick<Folder, 'id' | 'name' | 'color' | 'note' | 'createdAt' | 'pinned' | 'archived' | 'order'>[];
  notes: Pick<Note, 'id' | 'folder' | 'text' | 'time' | 'date' | 'createdAt' | 'tags' | 'pinned' | 'links' | 'archived' | 'kind'>[];
  tasks: Pick<Task, 'id' | 'folder' | 'title' | 'dueDate' | 'reminderAt' | 'done' | 'createdAt' | 'pinned' | 'links' | 'archived'>[];
  routines: Pick<
    Routine,
    'id' | 'title' | 'daysOfWeek' | 'reminderTime' | 'active' | 'createdAt' | 'pinned' | 'archived' | 'completions' | 'links'
  >[];
  profile: Profile;
};

// Ports kaori-app's app/profile.tsx handleExport() field selection verbatim — same
// shape, so a file exported from one platform can eventually be read by the other.
export function buildExportPayload(data: {
  folders: Folder[];
  notes: Note[];
  tasks: Task[];
  routines: Routine[];
  profile: Profile;
}): ExportPayload {
  return {
    exportedAt: new Date().toISOString(),
    folders: data.folders.map(({ id, name, color, note, createdAt, pinned, archived, order }) => ({
      id, name, color, note, createdAt, pinned, archived, order,
    })),
    notes: data.notes.map(({ id, folder, text, time, date, createdAt, tags, pinned, links, archived, kind }) => ({
      id, folder, text, time, date, createdAt, tags, pinned, links, archived, kind,
    })),
    tasks: data.tasks.map(({ id, folder, title, dueDate, reminderAt, done, createdAt, pinned, links, archived }) => ({
      id, folder, title, dueDate, reminderAt, done, createdAt, pinned, links, archived,
    })),
    routines: data.routines.map(
      ({ id, title, daysOfWeek, reminderTime, active, createdAt, pinned, archived, completions, links }) => ({
        id, title, daysOfWeek, reminderTime, active, createdAt, pinned, archived, completions, links,
      }),
    ),
    profile: data.profile,
  };
}
