// Shared fixtures for the canvas tests.
//
// These drive the reducer the same way a platform surface does — scene-space pointer
// actions — so the tests exercise the real gesture paths rather than poking at state.
// Tests import from dist/, so `npm run build` has to precede them (the `test` script
// chains both).
import { initialSceneState, sceneReducer } from '../dist/index.js';

export const p = (x, y) => ({ x, y });

export const near = (a, b, eps = 0.001) => Math.abs(a - b) < eps;

// A stand-in text measurer: 10px per character. Deterministic, unlike the real one,
// which depends on a font being loaded.
export const measure10 = (t) => t.length * 10;

export const order = (state) => state.elements.map((el) => el.id);

// A bare rect literal, for the geometry helpers that take an element rather than a scene.
export const mkRect = (over = {}) => ({
  id: 'r1',
  kind: 'rect',
  x: 100,
  y: 100,
  w: 200,
  h: 100,
  radius: 4,
  stroke: 'ink',
  fill: null,
  strokeWidth: 2,
  opacity: 1,
  updatedAt: 0,
  ...over,
});

export function drawShape(state, tool, from, to) {
  let st = sceneReducer(state, { type: 'SET_TOOL', tool });
  st = sceneReducer(st, { type: 'POINTER_DOWN', point: from });
  st = sceneReducer(st, { type: 'POINTER_MOVE', point: to });
  return sceneReducer(st, { type: 'POINTER_UP' });
}

// boxA (0,0)-(100,100) and boxB (300,0)-(400,100), with a gap between them wide enough
// to band in. Most tests start here.
export function sceneWithTwoBoxes() {
  let st = drawShape(initialSceneState(), 'rect', p(0, 0), p(100, 100));
  return drawShape(st, 'rect', p(300, 0), p(400, 100));
}

export function drawFrame(state, from, to) {
  return drawShape(state, 'frame', from, to);
}

// A full band gesture: press, drag, release.
export function sweep(state, from, to, additive) {
  let st = sceneReducer(state, { type: 'POINTER_DOWN', point: from, additive });
  st = sceneReducer(st, { type: 'POINTER_MOVE', point: to });
  return sceneReducer(st, { type: 'POINTER_UP' });
}

// A 200x100 box at the origin carrying a committed label.
export function labelledBox() {
  let st = drawShape(initialSceneState(), 'rect', p(0, 0), p(200, 100));
  const box = st.elements[0];
  st = sceneReducer(st, { type: 'BEGIN_CONTAINER_TEXT', containerId: box.id });
  return { state: st, box, labelId: st.textEdit.id };
}
