import { parseNoteText, type FormattedSegment } from './noteFormat.js';

// Extracted from kaori-app's FormattedText.tsx numberOfLines preview-mode branch: the
// prefix-computation logic only (glyph prefixes for checkbox/dotted/numbered lines) —
// actual clamped rendering stays platform-specific (CSS line-clamp on web/desktop vs.
// RN's numberOfLines on mobile).
export type FlattenedPreviewLine = {
  prefix: string;
  segments: FormattedSegment[];
};

export function flattenPreviewLines(text: string): FlattenedPreviewLine[] {
  const lines = parseNoteText(text);
  let numberedCounter = 0;

  return lines.map((line) => {
    if (line.type === 'numbered') {
      numberedCounter++;
    } else {
      numberedCounter = 0;
    }

    const prefix =
      line.type === 'checkbox'
        ? line.checked
          ? '☑ '
          : '☐ '
        : line.type === 'dotted'
          ? line.level === 1
            ? '• '
            : line.level === 2
              ? '◦ '
              : '▪ '
          : line.type === 'numbered'
            ? `${numberedCounter}. `
            : '';

    return { prefix, segments: line.segments };
  });
}
