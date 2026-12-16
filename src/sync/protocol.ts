// What travels between a device and kaori-server. The server knows nothing about notes or
// actions: it keeps named fields per record, each with the time it was edited.

export type SyncType = 'note' | 'task' | 'routine' | 'folder' | 'profile';

export type FieldChange = {
  v: unknown;
  /** When it was edited (ms). The newer edit wins. */
  t: number;
  /**
   * Only on fields that must not be overwritten unseen (note text): the time of the version this
   * edit was made from, null if there was none. The server refuses the edit if it has another.
   */
  b?: number | null;
};

export type RecordChange = {
  type: SyncType;
  id: string;
  fields?: Record<string, FieldChange>;
  deleted?: true;
  /** With `deleted`: the version of the text that was deleted. Refused if the server has another. */
  b?: number | null;
};

export type SyncRequest = {
  device: string;
  /** Everything up to this number has been received. */
  cursor: number;
  /** The server's mark at `cursor`; a different one means the server was restored or replaced. */
  mark: string;
  changes: RecordChange[];
};

export type ServerRecord = {
  type: SyncType;
  id: string;
  deleted?: true;
  fields: Record<string, { v: unknown; t: number }>;
};

export type SyncResponse = {
  /** The server's clock, so a device with a wrong one can correct its edit times. */
  now: number;
  cursor: number;
  mark: string;
  /** There is more to receive: ask again with the new cursor. */
  more: boolean;
  /** The server doesn't know this cursor. Nothing was saved; send everything again from 0. */
  reset?: true;
  records: ServerRecord[];
};
