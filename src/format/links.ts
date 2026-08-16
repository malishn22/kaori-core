// Ported from kaori-app's src/utils/links.ts — only the pure, network-free pieces
// needed for URL detection + fallback label rendering. `truncateTitle`, `fetchPageTitle`,
// `resolveNoteLinks`, `toEditableText`/`fromEditableText` (link-title-editing round trip)
// are deliberately not ported — out of scope for this phase.
const URL_REGEX = /https?:\/\/[^\s<>"{}|\\^`[\]]+/g;

export function extractUrls(text: string): string[] {
  return Array.from(text.matchAll(URL_REGEX), (m) => m[0]);
}

export function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
