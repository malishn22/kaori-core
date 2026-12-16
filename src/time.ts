// Pure date/time helpers, ported from kaori-app's src/utils/time.ts (only the
// entity-logic-relevant pieces — computeDisplayStrings/timeAgo/getTimeOfDay/getDayName
// are display-only conveniences not needed here yet).

export const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** Display order for weekday UI (Monday..Sunday) — daysOfWeek values stay Date.getDay()-based. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Local (not UTC) YYYY-MM-DD — the key format used by Routine.completions. */
export function dateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

// Minimal mirror of kaori-app's utils/time.ts computeDisplayStrings — just enough for
// the Note.time/Note.date display fields. Not a full port of that util.
export function computeDisplayStrings(iso: string): { time: string; date: string } {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return { time, date };
}

/** Next Date matching the given weekday+time — today if still upcoming, otherwise next week. */
export function nextOccurrence(dayOfWeek: number, hour: number, minute: number): Date {
  const now = new Date();
  const result = new Date(now);
  result.setHours(hour, minute, 0, 0);
  let dayDiff = dayOfWeek - now.getDay();
  if (dayDiff < 0 || (dayDiff === 0 && result.getTime() <= now.getTime())) {
    dayDiff += 7;
  }
  result.setDate(result.getDate() + dayDiff);
  return result;
}

export function formatTimeOfDay(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}
