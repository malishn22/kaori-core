import type { DashStyle } from './types.js';

export const DASH_STYLES: DashStyle[] = ['solid', 'dashed', 'dotted'];

// Returns an SVG `stroke-dasharray` value, which react-native-svg accepts verbatim —
// same reason strokeToPathD lives in core rather than in either renderer.
//
// Gaps scale off stroke width instead of being fixed: a 1px dashed line and an 8px
// dashed line with the same absolute gap read as two unrelated styles, the thick one
// looking almost solid.
export function dashArrayFor(dash: DashStyle | undefined, strokeWidth: number): string | undefined {
  if (!dash || dash === 'solid') return undefined;
  const w = Math.max(strokeWidth, 1);
  // Dotted is a zero-length dash. That REQUIRES stroke-linecap="round" at the render
  // site: a zero-length segment paints as a round dot under a round cap and as nothing
  // at all under the default butt cap, which silently erases the whole outline.
  return dash === 'dotted' ? `0 ${w * 2.5}` : `${w * 3} ${w * 2.5}`;
}
