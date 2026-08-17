import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  centerOf,
  cornersOf,
  handleAt,
  handlePositions,
  initialGrabAngle,
  initialSceneState,
  resizeElement,
  rotateHandlePosition,
  rotatePoint,
  rotationFor,
  sceneReducer,
} from '../dist/index.js';
import { drawShape, mkRect, near, p } from './helpers.js';

test('resize moves the grabbed handle and pins the opposite corner', () => {
  const r = mkRect();

  const se = resizeElement(r, 'se', p(400, 300));
  assert.ok(se.w === 300 && se.h === 200, 'se drag sets both extents');
  assert.ok(se.x === 100 && se.y === 100, 'se drag pins the nw corner');

  const nw = resizeElement(r, 'nw', p(50, 50));
  assert.ok(near(nw.x + nw.w, 300) && near(nw.y + nw.h, 200), 'nw drag pins the se corner');
  assert.ok(nw.x === 50 && nw.y === 50, 'nw drag moves the origin');

  const e = resizeElement(r, 'e', p(400, 999));
  assert.ok(e.w === 300 && e.h === 100 && e.y === 100, 'an edge handle only touches one axis');

  assert.equal(resizeElement(r, 'se', p(100, 100)).w, 8, 'cannot go below the minimum');

  const aspect = resizeElement(r, 'se', p(500, 150), true);
  assert.ok(near(aspect.w / aspect.h, r.w / r.h), 'shift preserves the aspect ratio');
});

test('a rotated resize pins the opposite corner in world space', () => {
  // the whole reason resizing happens in the element's local frame: without it the shape
  // drifts sideways as its box changes size
  const spun = mkRect({ angle: Math.PI / 6 });
  const before = cornersOf(spun)[0]; // nw
  const resized = resizeElement(
    spun,
    'se',
    rotatePoint(p(420, 260), centerOf(spun), Math.PI / 6),
  );
  const after = cornersOf(resized)[0];

  assert.ok(near(before.x, after.x, 0.01) && near(before.y, after.y, 0.01), 'the anchor holds');
  assert.equal(resized.angle, spun.angle, 'the angle is preserved');
  assert.ok(resized.w > spun.w, 'and it actually resized');
});

test('strokes scale their points with the box', () => {
  const stroke = {
    id: 's1',
    kind: 'draw',
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    points: [0, 0, 50, 25, 100, 50],
    stroke: 'ink',
    fill: null,
    strokeWidth: 2,
    opacity: 1,
    updatedAt: 0,
  };
  assert.equal(
    resizeElement(stroke, 'se', p(200, 100)).points.join(),
    [0, 0, 100, 50, 200, 100].join(),
  );

  // a perfectly horizontal line has h === 0; dividing by it would NaN every point
  const flat = { ...stroke, h: 0, points: [0, 0, 50, 0, 100, 0] };
  assert.ok(resizeElement(flat, 'se', p(200, 40)).points.every(Number.isFinite));
});

test('rotation follows the pointer and snaps with shift', () => {
  const r = mkRect();
  assert.ok(near(initialGrabAngle(r, p(200, 0)), 0), 'grabbing directly above is a zero offset');
  assert.ok(near(rotationFor(r, p(400, 150), 0), Math.PI / 2), 'rotation follows the pointer');
  assert.ok(
    near(rotationFor(r, p(400, 140), 0, true) % (Math.PI / 12), 0),
    'shift snaps to 15 degrees',
  );
  const a = rotationFor(r, p(0, 150), 0);
  assert.ok(a >= 0 && a < Math.PI * 2, 'normalized into [0, 2pi)');
});

test('handles sit on the box and rotate with it', () => {
  const spun = mkRect({ angle: Math.PI / 6 });
  const hp = handlePositions(spun);
  assert.equal(hp.length, 8, 'eight resize handles');

  const nwHandle = hp.find((h) => h.handle === 'nw').point;
  const corner = cornersOf(spun)[0];
  assert.ok(near(nwHandle.x, corner.x) && near(nwHandle.y, corner.y), 'handles rotate with it');

  assert.equal(handleAt(spun, cornersOf(spun)[2], 5), 'se', 'handleAt finds a corner');
  assert.equal(handleAt(mkRect(), p(200, 100 - 22), 10), 'rotate', 'handleAt finds the grip');
  assert.equal(handleAt(mkRect(), p(190, 150), 5), null, 'handleAt misses empty space');
});

test('resize and rotate through the reducer are one undo step each', () => {
  let t = drawShape(initialSceneState(), 'rect', p(0, 0), p(200, 100));
  const rect = t.elements[0];
  const baseHistory = t.history.past.length;

  t = sceneReducer(t, { type: 'POINTER_DOWN', point: p(200, 100) });
  assert.ok(t.drag?.kind === 'resize' && t.drag.handle === 'se', 'a handle grab starts a resize');
  t = sceneReducer(t, { type: 'POINTER_MOVE', point: p(300, 200) });
  assert.ok(t.elements[0].w === 300 && t.elements[0].h === 200, 'applied live');
  t = sceneReducer(t, { type: 'POINTER_UP' });
  assert.equal(t.history.past.length, baseHistory + 1, 'one undo step');
  assert.equal(sceneReducer(t, { type: 'UNDO' }).elements[0].w, rect.w, 'undo restores the size');

  // a handle click that never moved should leave nothing behind
  const clicked = sceneReducer(
    sceneReducer(t, { type: 'POINTER_DOWN', point: p(300, 200) }),
    { type: 'POINTER_UP' },
  );
  assert.equal(clicked.history.past.length, t.history.past.length, 'a click adds no history');

  const beforeRotate = t.history.past.length;
  t = sceneReducer(t, { type: 'POINTER_DOWN', point: rotateHandlePosition(t.elements[0], 22) });
  assert.equal(t.drag?.kind, 'rotate', 'the grip starts a rotate');
  t = sceneReducer(t, { type: 'POINTER_MOVE', point: p(400, 100) });
  assert.notEqual(t.elements[0].angle ?? 0, 0, 'applied live');
  t = sceneReducer(t, { type: 'POINTER_UP' });
  assert.equal(t.history.past.length, beforeRotate + 1, 'one undo step');
  assert.equal(sceneReducer(t, { type: 'UNDO' }).elements[0].angle ?? 0, 0, 'undo clears it');
});

test('silent updates never touch history', () => {
  const scene = drawShape(initialSceneState(), 'rect', p(0, 0), p(200, 100));
  const id = scene.elements[0].id;

  const silent = sceneReducer(scene, {
    type: 'UPDATE_ELEMENTS_SILENT',
    patches: { [id]: { h: 999 } },
  });
  assert.equal(silent.elements[0].h, 999, 'the patch applies');
  assert.equal(silent.history.past.length, scene.history.past.length, 'no undo step');

  // idempotent, so an effect that reads the state it writes cannot loop
  assert.equal(
    sceneReducer(silent, { type: 'UPDATE_ELEMENTS_SILENT', patches: { [id]: { h: 999 } } }),
    silent,
    'a redundant update returns the same state',
  );
});
