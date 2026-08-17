import { TEXT_LINE_HEIGHT } from './types.js';

// SVG <text> does not wrap on either platform, so wrapping is ours to do. The algorithm
// is shared; the *measurer* is injected, because desktop measures exactly (offscreen 2D
// canvas context) while mobile estimates from a character-width table — RN has no
// synchronous text measurement API.
export type MeasureText = (text: string) => number;

export type TextLayout = { lines: string[]; w: number; h: number };

function breakLongWord(word: string, maxWidth: number, measure: MeasureText): string[] {
  const out: string[] = [];
  let current = '';
  for (const char of word) {
    const next = current + char;
    if (current !== '' && measure(next) > maxWidth) {
      out.push(current);
      current = char;
    } else {
      current = next;
    }
  }
  if (current !== '') out.push(current);
  return out;
}

export function wrapText(text: string, maxWidth: number, measure: MeasureText): string[] {
  // maxWidth <= 0 means "don't wrap" — the state a text element is in before its first
  // committed layout, and the state an auto-width element stays in.
  const paragraphs = text.split('\n');
  if (maxWidth <= 0) return paragraphs;

  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of paragraph.split(' ')) {
      const candidate = current === '' ? word : `${current} ${word}`;
      if (current !== '' && measure(candidate) > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
      // A single word wider than the box still has to go somewhere — break it by
      // character rather than letting it overflow the element's own bounds (which would
      // desync hit-testing from what's drawn).
      if (measure(current) > maxWidth) {
        const pieces = breakLongWord(current, maxWidth, measure);
        current = pieces.pop() ?? '';
        lines.push(...pieces);
      }
    }
    lines.push(current);
  }
  return lines;
}

export function layoutText(
  text: string,
  maxWidth: number,
  fontSize: number,
  measure: MeasureText,
): TextLayout {
  const lines = wrapText(text, maxWidth, measure);
  const widest = lines.reduce((max, line) => Math.max(max, measure(line)), 0);
  return {
    lines,
    // An empty element still needs a grabbable box, hence the caret-width floor.
    w: Math.max(widest, 2),
    h: Math.max(lines.length, 1) * fontSize * TEXT_LINE_HEIGHT,
  };
}
