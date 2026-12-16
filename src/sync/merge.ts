import type { Note } from '../types.js';
import { createId } from '../id.js';
import type { Fields, SyncData } from './fields.js';
import { fingerprint, isValidField, itemsByKey, toFields, withFields } from './fields.js';
import type { RecordChange, SyncRequest, SyncResponse, SyncType } from './protocol.js';

// The rules of sync, without network, storage or clock. State in, state out.

/** `b`, in place of a version: whatever the server has, the newer edit wins. */
const NEWEST_WINS = -1;

type FieldState = {
  /** Fingerprint of the value. */
  h: string;
  /** When it was edited. */
  t: number;
  /** Set while the server doesn't have it yet: the version it was made from (null = none). */
  b?: number | null;
};

type RecordState = {
  f: Record<string, FieldState>;
  /** Deleted here or elsewhere. `b` is set while the server doesn't know yet. */
  d?: { b?: number | null };
};

/** What a device remembers about what it has sent and received. Plain JSON. */
export type SyncState = {
  schema: number;
  device: string;
  cursor: number;
  mark: string;
  /** Server clock minus this device's. */
  offset: number;
  records: Record<string, RecordState>;
};

/** A change to make to the app's data. */
export type Patch = { type: SyncType; id: string } & ({ deleted: true } | { deleted?: undefined; fields: Fields });

// Raise when a synced field is added: devices then read everything again, and find the values an
// older version of the app skipped.
const SCHEMA = 1;

export function createSyncState(): SyncState {
  return { schema: SCHEMA, device: createId(), cursor: 0, mark: '', offset: 0, records: {} };
}

const split = (key: string): [SyncType, string] => {
  const i = key.indexOf(':');
  return [key.slice(0, i) as SyncType, key.slice(i + 1)];
};

/** Text is the one thing that is never overwritten unseen. */
const isGuarded = (type: SyncType, field: string) => type === 'note' && field === 'text';

/** The version of the text the server was last known to have. */
function knownText(record: RecordState): number | null {
  const text = record.f.text;
  if (!text) return null;
  return text.b === undefined ? text.t : text.b;
}

/**
 * Note what changed in the app's data. Only a difference between `before` and `after` counts as an
 * edit, and only an item that was in `before` can be deleted.
 *
 * At app start there is no `before`: everything is compared with the state instead, to find edits
 * it missed. An item that is missing then was lost, not deleted, so it is fetched again.
 */
export function trackChanges(
  state: SyncState,
  before: SyncData | null,
  after: SyncData,
  clock: number,
): SyncState {
  const now = clock + state.offset;
  const records = { ...state.records };
  const old = before && itemsByKey(before);
  const current = itemsByKey(after);
  let { cursor, mark } = state;
  let changed = false;

  for (const [key, { type, item }] of current) {
    const oldItem = old?.get(key)?.item;
    if (oldItem === item) continue;
    const known = records[key];
    if (known?.d && old && oldItem) continue; // deleted elsewhere, about to leave the list
    const oldFields = oldItem && toFields(type, oldItem);
    const f = { ...known?.f };
    let touched = false;
    for (const [name, value] of Object.entries(toFields(type, item))) {
      const h = fingerprint(value);
      if (oldFields && name in oldFields && fingerprint(oldFields[name]) === h) continue;
      const was = f[name];
      if (was?.h === h) continue;
      // Something new to sync is as old as the item, so it never beats a later edit elsewhere.
      const created = type === 'profile' ? 1 : Date.parse(String(item.createdAt ?? '')) || now;
      const t = was ? Math.max(now, was.t + 1) : known ? now : Math.min(created, now);
      f[name] = { h, t, b: was ? (was.b === undefined ? was.t : was.b) : null };
      touched = true;
    }
    if (touched) {
      records[key] = { f };
      changed = true;
    }
  }

  for (const key of old ? old.keys() : Object.keys(records)) {
    const record = records[key];
    if (current.has(key) || !record || record.d) continue;
    if (old) {
      records[key] = { f: {}, d: { b: split(key)[0] === 'note' ? knownText(record) : NEWEST_WINS } };
    } else {
      delete records[key];
      cursor = 0;
      mark = '';
    }
    changed = true;
  }

  if (state.schema !== SCHEMA) {
    cursor = 0;
    mark = '';
    changed = true;
  }
  return changed ? { ...state, schema: SCHEMA, cursor, mark, records } : state;
}

/** How many records have something the server doesn't. */
export function countPending(state: SyncState): number {
  return Object.values(state.records).filter(isPending).length;
}

function isPending(record: RecordState): boolean {
  return record.d ? record.d.b !== undefined : Object.values(record.f).some((f) => f.b !== undefined);
}

const MAX_CHANGES = 200;
const MAX_CHARS = 1_000_000;

/** What to send next. `complete` is false when it didn't all fit in one request. */
export function buildRequest(state: SyncState, data: SyncData): { request: SyncRequest; complete: boolean } {
  const items = itemsByKey(data);
  const changes: RecordChange[] = [];
  let chars = 0;
  let complete = true;
  for (const [key, record] of Object.entries(state.records)) {
    if (!isPending(record)) continue;
    if (changes.length >= MAX_CHANGES || chars >= MAX_CHARS) {
      complete = false;
      break;
    }
    const [type, id] = split(key);
    if (record.d) {
      changes.push({ type, id, deleted: true, ...(record.d.b !== NEWEST_WINS && { b: record.d.b }) });
      continue;
    }
    const item = items.get(key)?.item;
    if (!item) continue;
    const values = toFields(type, item);
    const change: Required<Pick<RecordChange, 'fields'>> & RecordChange = { type, id, fields: {} };
    for (const [name, { h, t, b }] of Object.entries(record.f)) {
      // A value that no longer fits its fingerprint is about to be tracked; it goes next time.
      if (b === undefined || fingerprint(values[name]) !== h) continue;
      const guarded = isGuarded(type, name) && b !== NEWEST_WINS;
      change.fields[name] = { v: values[name], t, ...(guarded && { b }) };
    }
    if (Object.keys(change.fields).length === 0) continue;
    changes.push(change);
    chars += JSON.stringify(change).length;
  }
  const { device, cursor, mark } = state;
  return { request: { device, cursor, mark, changes }, complete };
}

/** Take in the server's answer to `request`. `data` is the app's data as it is now. */
export function applyResponse(
  state: SyncState,
  request: SyncRequest,
  response: SyncResponse,
  data: SyncData,
  clock: number,
): { state: SyncState; patches: Patch[] } {
  const offset = response.now - clock;
  if (response.reset) return { state: { ...resendAll(state), offset }, patches: [] };

  const records = { ...state.records };
  const patches: Patch[] = [];
  const items = itemsByKey(data);
  const sent = new Map(request.changes.map((c) => [`${c.type}:${c.id}`, c]));

  // Keep this device's version of a note as a note of its own.
  const keepCopy = (id: string) => {
    const note = items.get(`note:${id}`)?.item as Note | undefined;
    if (!note) return;
    const copy = { ...note, text: `conflicted copy\n${note.text}` };
    const copyId = createId();
    const fields = toFields('note', copy);
    const t = clock + offset;
    records[`note:${copyId}`] = {
      f: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { h: fingerprint(v), t, b: null }])),
    };
    patches.push({ type: 'note', id: copyId, fields });
  };

  for (const { type, id, deleted, fields } of response.records) {
    const key = `${type}:${id}`;
    const record = records[key];

    if (deleted) {
      const text = record?.f.text;
      if (type === 'note' && text && text.b !== undefined && !record.d) keepCopy(id);
      records[key] = { f: {}, d: {} };
      if (items.has(key)) patches.push({ type, id, deleted: true });
      continue;
    }

    // Deleted here after the request left: the server hears about it next time.
    if (record?.d?.b !== undefined && !sent.get(key)?.deleted) continue;
    // Deleted here, but the server kept it because its text had been edited since: bring it back.
    const f: RecordState['f'] = record?.d ? {} : { ...record?.f };
    const patch: Fields = {};

    for (const [name, { v, t }] of Object.entries(fields)) {
      if (!isValidField(type, name, v)) continue;
      const h = fingerprint(v);
      const mine = f[name];
      if (mine && mine.b !== undefined && mine.h !== h) {
        const sentField = sent.get(key)?.fields?.[name];
        if (isGuarded(type, name) && mine.b !== NEWEST_WINS) {
          if (mine.b === t) continue; // edited again since, from the version the server has
          if (sentField && fingerprint(sentField.v) === h) {
            f[name] = { ...mine, b: t }; // what was sent arrived, and it was edited again since
            continue;
          }
          keepCopy(id);
        } else if (mine.t > t) {
          f[name] = { ...mine, b: mine.b === NEWEST_WINS ? NEWEST_WINS : t };
          continue;
        }
      }
      f[name] = { h, t };
      if (mine?.h !== h) patch[name] = v;
    }
    records[key] = { f };
    if (Object.keys(patch).length > 0) patches.push({ type, id, fields: patch });
  }

  const { cursor, mark } = response;
  return { state: { ...state, offset, cursor, mark, records }, patches };
}

// The server was restored from a backup or replaced. Offer it everything; the newer edit of each
// field wins. Comparing versions of the text would call every note it lost an edit of a conflict.
function resendAll(state: SyncState): SyncState {
  const records: SyncState['records'] = {};
  for (const [key, record] of Object.entries(state.records)) {
    records[key] = record.d
      ? { f: {}, d: { b: NEWEST_WINS } }
      : { f: Object.fromEntries(Object.entries(record.f).map(([k, f]) => [k, { ...f, b: NEWEST_WINS }])) };
  }
  return { ...state, cursor: 0, mark: '', records };
}

/** Make the received changes in one of the app's lists. */
export function patchItems<T extends { id: string; createdAt: string }>(
  type: Exclude<SyncType, 'profile'>,
  items: T[],
  patches: Patch[],
): T[] {
  const mine = patches.filter((p) => p.type === type);
  if (mine.length === 0) return items;
  const byId = new Map(items.map((item) => [item.id, item]));
  let added = false;
  for (const patch of mine) {
    if (patch.deleted) {
      byId.delete(patch.id);
    } else {
      added ||= !byId.has(patch.id);
      byId.set(patch.id, withFields(type, patch.id, byId.get(patch.id), patch.fields));
    }
  }
  const next = [...byId.values()];
  // New entries go where the app would have put them: newest first. Folders have an order.
  if (added && type !== 'folder') next.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return next;
}
