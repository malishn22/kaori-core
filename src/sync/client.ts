import type { SyncData } from './fields.js';
import type { Patch, SyncState } from './merge.js';
import { applyResponse, buildRequest, countPending, createSyncState, trackChanges } from './merge.js';
import type { SyncResponse } from './protocol.js';

export type SyncStatus = {
  phase: 'idle' | 'syncing' | 'offline' | 'unauthorized' | 'error';
  lastSyncedAt: number | null;
  /** Entries with changes the server doesn't have yet. */
  pending: number;
};

export type SyncClientOptions = {
  url: string;
  token: string;
  /** The state saved earlier, or null the first time. */
  state: SyncState | null;
  lastSyncedAt: number | null;
  data: SyncData;
  saveState: (state: SyncState, lastSyncedAt: number | null) => Promise<void>;
  /** Make the changes in the app's data and store them. Resolves once they are stored. */
  applyPatches: (patches: Patch[]) => Promise<void>;
  onStatus: (status: SyncStatus) => void;
};

const DELAY_AFTER_CHANGE = 3000;
const TIMEOUT = 30_000;

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** Runs sync for one app: give it the data whenever that changes, and say when to sync. */
export function createSyncClient(options: SyncClientOptions) {
  const { url, token, saveState, applyPatches, onStatus } = options;
  const endpoint = `${url.trim().replace(/\/+$/, '')}/v1/sync`;

  let data = options.data;
  let state = trackChanges(options.state ?? createSyncState(), null, data, Date.now());
  let lastSyncedAt = options.lastSyncedAt;
  let phase: SyncStatus['phase'] = 'idle';
  let editing = 0;
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  let applying = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const report = () => {
    if (!stopped) onStatus({ phase, lastSyncedAt, pending: countPending(state) });
  };

  async function post(body: unknown): Promise<SyncResponse> {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), TIMEOUT);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
      if (!response.ok) throw new HttpError(response.status);
      return (await response.json()) as SyncResponse;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function run(): Promise<void> {
    for (;;) {
      const { request, complete } = buildRequest(state, data);
      const response = await post(request);
      // An entry was opened for editing meanwhile. The server keeps what it got; the answer is
      // asked for again later.
      if (stopped || editing > 0) return;
      const result = applyResponse(state, request, response, data, Date.now());
      const previous = state;
      state = result.state;
      if (result.patches.length > 0) {
        try {
          applying = true;
          await applyPatches(result.patches);
        } catch (e) {
          // Some may be stored and some not. Go back, and find out from the data itself.
          state = trackChanges(previous, null, data, Date.now());
          throw e;
        } finally {
          applying = false;
        }
      }
      // After the data: the other way round, a crash in between would make the old values look
      // like new edits.
      await saveState(state, lastSyncedAt);
      if (complete && !response.more && !response.reset) return;
    }
  }

  async function sync(): Promise<void> {
    clearTimeout(timer);
    if (stopped || editing > 0) return;
    if (running) {
      again = true;
      return running;
    }
    phase = 'syncing';
    report();
    running = run()
      .then(async () => {
        phase = 'idle';
        if (stopped || editing > 0) return;
        lastSyncedAt = Date.now();
        await saveState(state, lastSyncedAt);
      })
      .catch((e) => {
        if (e instanceof HttpError) phase = e.status === 401 ? 'unauthorized' : 'error';
        else if (e instanceof TypeError || (e as Error)?.name === 'AbortError') phase = 'offline';
        else phase = 'error';
        if (phase === 'error') console.warn('[Kaori] sync failed:', e);
      })
      .then(() => {
        running = null;
        report();
        if (again) {
          again = false;
          if (phase === 'idle') return sync();
        }
      });
    return running;
  }

  function dataChanged(next: SyncData) {
    if (stopped) return;
    const tracked = trackChanges(state, data, next, Date.now());
    data = next;
    // Nothing new, but a conflicted copy can be waiting for the app's data to contain it.
    if (tracked === state && countPending(state) === 0) return;
    if (tracked !== state) {
      state = tracked;
      // While received changes are being stored, the state must not get ahead of them; run() saves it.
      if (!applying) {
        saveState(state, lastSyncedAt).catch((e) => console.warn('[Kaori] could not save the sync state:', e));
      }
    }
    report();
    clearTimeout(timer);
    timer = setTimeout(sync, DELAY_AFTER_CHANGE);
  }

  return {
    /** Call with the app's data whenever it changes. Sends the change after a few seconds. */
    dataChanged,
    /** Sync now. Never rejects; the outcome is in the status. */
    sync,
    /** Send what is waiting, if anything, without the usual few seconds' delay. */
    flush() {
      if (countPending(state) > 0) sync();
    },
    /** Call when an entry opens for editing. Sync waits until the returned function is called. */
    holdForEditing(): () => void {
      editing++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        editing--;
        if (editing === 0) {
          clearTimeout(timer);
          timer = setTimeout(sync, 500);
        }
      };
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

export type SyncClient = ReturnType<typeof createSyncClient>;
