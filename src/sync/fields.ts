import type { Folder, Note, Profile, Routine, Task } from '../types.js';
import type { SyncType } from './protocol.js';

export type SyncData = {
  notes: Note[];
  tasks: Task[];
  routines: Routine[];
  folders: Folder[];
  profile: Profile;
};

type Item = Record<string, unknown> & { id: string };
export type Fields = Record<string, unknown>;

/** The one profile has no id of its own. */
export const PROFILE_ID = 'me';

const COMPLETION = 'completions.';

const text = (v: unknown) => typeof v === 'string';
const textOrNull = (v: unknown) => v === null || typeof v === 'string';
const flag = (v: unknown) => typeof v === 'boolean';
const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const texts = (v: unknown) => Array.isArray(v) && v.every(text);
const links = (v: unknown) => isObject(v) && Object.values(v).every(text);
const days = (v: unknown) => Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);
const kind = (v: unknown) => v === 'note' || v === 'experience' || v === 'mood';

// Every synced field: what an absent one means, and what a valid one looks like. A value from the
// server that isn't valid is ignored, so a bad one can't break the app. Folder.count and
// Folder.updated are left out: nothing reads them.
const SPEC: Record<SyncType, Record<string, [missing: unknown, valid: (v: unknown) => boolean]>> = {
  note: {
    folder: [null, textOrNull],
    text: ['', text],
    time: ['', text],
    date: ['', text],
    createdAt: ['', text],
    tags: [[], texts],
    pinned: [false, flag],
    links: [{}, links],
    archived: [false, flag],
    kind: ['note', kind],
  },
  task: {
    folder: [null, textOrNull],
    title: ['', text],
    dueDate: [null, textOrNull],
    reminderAt: [null, textOrNull],
    done: [false, flag],
    createdAt: ['', text],
    pinned: [false, flag],
    archived: [false, flag],
    links: [{}, links],
  },
  routine: {
    title: ['', text],
    daysOfWeek: [[], days],
    reminderTime: [null, textOrNull],
    active: [true, flag],
    createdAt: ['', text],
    pinned: [false, flag],
    archived: [false, flag],
    links: [{}, links],
  },
  folder: {
    name: ['', text],
    color: ['', text],
    note: ['', text],
    createdAt: ['', text],
    pinned: [false, flag],
    archived: [false, flag],
    order: [0, number],
  },
  profile: { name: ['', text], initial: ['', text] },
};

export function isValidField(type: SyncType, field: string, value: unknown): boolean {
  if (type === 'routine' && field.startsWith(COMPLETION)) return flag(value);
  return Object.hasOwn(SPEC[type] ?? {}, field) && SPEC[type][field][1](value);
}

/** An item as the fields that travel. Each day of a routine is a field, so days merge one by one. */
export function toFields(type: SyncType, item: Record<string, unknown>): Fields {
  const fields: Fields = {};
  for (const [name, [missing]] of Object.entries(SPEC[type])) fields[name] = item[name] ?? missing;
  if (type === 'routine') {
    for (const [day, done] of Object.entries((item.completions ?? {}) as Record<string, boolean>)) {
      fields[COMPLETION + day] = !!done;
    }
  }
  return fields;
}

/** Put received fields on an item, or on an empty one if this device doesn't have it yet. */
export function withFields<T>(type: SyncType, id: string, item: T | undefined, fields: Fields): T {
  const next: Record<string, unknown> = item
    ? { ...item }
    : { ...Object.fromEntries(Object.entries(SPEC[type]).map(([name, [missing]]) => [name, missing])), id };
  if (!item && type === 'routine') next.completions = {};
  for (const [name, value] of Object.entries(fields)) {
    if (type === 'routine' && name.startsWith(COMPLETION)) {
      next.completions = { ...(next.completions as object), [name.slice(COMPLETION.length)]: value };
    } else {
      next[name] = value;
    }
  }
  if (!item && type === 'folder') Object.assign(next, { count: 0, updated: next.createdAt });
  return next as T;
}

/** Every synced item, by "type:id". */
export function itemsByKey(data: SyncData): Map<string, { type: SyncType; id: string; item: Item }> {
  const all = new Map<string, { type: SyncType; id: string; item: Item }>();
  const add = (type: SyncType, items: { id: string }[]) => {
    for (const item of items) all.set(`${type}:${item.id}`, { type, id: item.id, item: item as Item });
  };
  add('note', data.notes);
  add('task', data.tasks);
  add('routine', data.routines);
  add('folder', data.folders);
  add('profile', [{ ...data.profile, id: PROFILE_ID }]);
  return all;
}

/** JSON with sorted keys, so equal values always look equal. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join()}]`;
  if (isObject(v)) {
    const entries = Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`);
    return `{${entries.join()}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** A short fingerprint of a value (cyrb53, 53 bits). For noticing changes, not for security. */
export function fingerprint(value: unknown): string {
  const s = canonical(value);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
