import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hitTest,
  hitTestTopmost,
  initialSceneState,
  sceneReducer,
  toLocalPoint,
  toWorldPoint,
  worldBoundsOf,
  createImage,
  DEFAULT_STYLE,
} from '../dist/index.js';
import { drawFrame, drawShape, mkRect, near, p, sceneWithTwoBoxes, sweep } from './helpers.js';

test('shapes are solid to a click regardless of fill', () => {
  const box = sceneWithTwoBoxes().elements[0]; // (0,0)-(100,100), unfilled
  assert.equal(hitTest(box, p(50, 50), 0), true, 'an unfilled rect interior is hittable');
  assert.equal(hitTest(box, p(0, 50), 2), true, 'its border is still hittable');
  assert.equal(hitTest(box, p(150, 50), 0), false, 'outside is not');

  const oval = drawShape(sceneWithTwoBoxes(), 'ellipse', p(500, 0), p(600, 100)).elements[2];
  assert.equal(hitTest(oval, p(550, 50), 0), true, 'an unfilled ellipse interior is hittable');
  // the corner of the bounding box lies outside the oval itself
  assert.equal(hitTest(oval, p(502, 2), 0), false, 'but its bounding-box corner is not');
});

test('clicking inside a shape selects it', () => {
  const scene = sceneWithTwoBoxes();
  const box = scene.elements[0];
  const clicked = sceneReducer(sceneReducer(scene, { type: 'SELECT', ids: [] }), {
    type: 'POINTER_DOWN',
    point: p(50, 50),
  });
  assert.equal(clicked.selectedIds.join(), box.id);
});

test('a frame interior stays click-through so its contents stay reachable', () => {
  let scene = drawFrame(initialSceneState(), p(0, 0), p(400, 300));
  scene = drawShape(scene, 'rect', p(100, 100), p(200, 200));
  const frame = scene.elements[0];
  const inner = scene.elements[1];

  assert.equal(hitTest(frame, p(350, 280), 0), false, 'interior is click-through');
  assert.equal(hitTestTopmost(scene.elements, p(150, 150), 2)?.id, inner.id, 'reaches the shape inside');
  assert.equal(hitTestTopmost(scene.elements, p(350, 60), 2), null, 'empty frame space selects nothing');
  assert.equal(hitTestTopmost(scene.elements, p(0, 150), 2)?.id, frame.id, 'the border selects the frame');
});

test('an image is grabbable across its whole face', () => {
  const img = createImage(DEFAULT_STYLE, p(200, 200), {
    fileId: 'f9',
    naturalW: 200,
    naturalH: 100,
  });
  assert.equal(hitTest(img, p(200, 200), 0), true, 'the centre is grabbable');
  assert.equal(hitTest(img, p(img.x + 3, img.y + 3), 0), true, 'just inside the edge too');
  assert.equal(hitTest(img, p(img.x - 20, img.y - 20), 0), false, 'outside is not');

  // an image carries fill: null, so without its own branch it would inherit the
  // unfilled-shape rule and be click-through in the middle
  let scene = sceneReducer(initialSceneState(), { type: 'ADD_ELEMENT', element: img });
  scene = sceneReducer(scene, { type: 'POINTER_DOWN', point: p(200, 200) });
  assert.equal(scene.drag?.kind, 'move', 'pressing an image moves it rather than banding');
  scene = sceneReducer(scene, { type: 'POINTER_MOVE', point: p(260, 240) });
  scene = sceneReducer(scene, { type: 'POINTER_UP' });
  assert.equal(scene.elements[0].x, img.x + 60);
  assert.equal(scene.elements[0].y, img.y + 40);
});

test('hit-testing follows rotation', () => {
  const spun = mkRect({ fill: 'paper2', angle: Math.PI / 2 });
  // beyond the unrotated right edge, but inside the box once it is stood on end
  const insideWhenSpun = p(200, 250);
  assert.equal(hitTest(spun, insideWhenSpun, 2), true);
  assert.equal(hitTest(mkRect({ fill: 'paper2' }), insideWhenSpun, 2), false, 'misses when unrotated');

  const q = p(137, 42);
  const back = toWorldPoint(spun, toLocalPoint(spun, q));
  assert.ok(near(back.x, q.x) && near(back.y, q.y), 'local/world roundtrip');
});

test('a band must fully enclose an element, measured on world bounds', () => {
  const scene = sceneWithTwoBoxes();
  const boxA = scene.elements[0];

  assert.equal(sweep(scene, p(-20, 40), p(50, 60)).selectedIds.length, 0, 'clipping catches nothing');
  assert.equal(
    sweep(scene, p(-20, -20), p(150, 150)).selectedIds.join(),
    boxA.id,
    'enclosing catches it',
  );
  assert.equal(sweep(scene, p(150, 40), p(200, 60)).selectedIds.length, 0, 'empty space catches nothing');
  assert.equal(sweep(scene, p(-20, -20), p(450, 150)).selectedIds.length, 2, 'enclosing both catches both');

  // a rotated element must be covered where it is actually drawn
  const boxB = scene.elements[1];
  const spun = sceneReducer(scene, {
    type: 'UPDATE_ELEMENTS',
    patches: { [boxB.id]: { angle: Math.PI / 4 } },
  });
  const wb = worldBoundsOf(spun.elements[1]);
  assert.ok(wb.w > boxB.w, 'rotating grows the world bounds');
  assert.equal(
    sweep(spun, p(boxB.x - 1, boxB.y - 1), p(boxB.x + boxB.w + 1, boxB.y + boxB.h + 1)).selectedIds
      .length,
    0,
    'a band fitting only the unrotated box misses',
  );
  assert.equal(
    sweep(spun, p(wb.x - 2, wb.y - 2), p(wb.x + wb.w + 2, wb.y + wb.h + 2)).selectedIds.join(),
    boxB.id,
    'covering the world bounds catches it',
  );
});

test('a long line is only caught when both ends are enclosed', () => {
  const scene = drawShape(sceneWithTwoBoxes(), 'line', p(0, 500), p(900, 500));
  const lineId = scene.elements[2].id;
  assert.equal(
    sweep(scene, p(400, 480), p(500, 520)).selectedIds.length,
    0,
    'crossing the middle does not select it',
  );
  assert.equal(sweep(scene, p(-20, 460), p(950, 540)).selectedIds.join(), lineId);
});
