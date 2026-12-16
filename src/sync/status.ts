import type { SyncStatus } from './client.js';

export const DEFAULT_SERVER_URL = 'https://kaori.internal';

/** A typed server address as a usable one, or null. Without a scheme it is https. */
export function normalizeServerUrl(typed: string): string | null {
  const text = typed.trim().replace(/\/+$/, '');
  if (!text) return null;
  const url = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
  return /^https?:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/i.test(url) ? url : null;
}

function ago(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** The line shown in settings. */
export function describeSync(status: SyncStatus | null, now: number): string {
  if (!status || status.phase === 'syncing') return 'syncing…';
  const { phase, lastSyncedAt, pending } = status;
  const last = lastSyncedAt === null ? 'never synced' : `synced ${ago(now - lastSyncedAt)}`;
  const waiting = pending > 0 ? ` · ${pending} to send` : '';
  if (phase === 'offline') return `can't reach the server · ${last}${waiting}`;
  if (phase === 'unauthorized') return `the server refused the token${waiting}`;
  if (phase === 'error') return `sync failed · ${last}${waiting}`;
  return last + waiting;
}
