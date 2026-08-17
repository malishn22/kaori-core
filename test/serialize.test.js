import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  arrowHeadFor,
  createImage,
  DEFAULT_STYLE,
  dashArrayFor,
  elbowPoints,
  hashBytes,
  hitTestTopmost,
  initialSceneState,
  parseScene,
  pathDFor,
  resizeElement,
  sceneOf,
  sceneReducer,
  serializeScene,
} from '../dist/index.js';
import { drawShape, mkRect, near, p, sceneWithTwoBoxes } from './helpers.js';

// Every optional field added since v1 is checked here in both directions: it survives a
// roundtrip, and a scene saved *before* it existed still parses. That pairing is what
// lets the scene grow without a schema migration.

test('a scene roundtrips and degrades gracefully', () => {
  const scene = drawShape(sceneWithTwoBoxes(), 'draw', p(0, 200), p(80, 260));
  const json = serializeScene(sceneOf(scene));
  const back = parseScene(json);

  assert.equal(back.elements.length, scene.elements.length, 'keeps every element');
  assert.equal(back.viewport.zoom, scene.viewport.zoom, 'keeps the camera');
  assert.equal(parseScene('{{{').elements.length, 0, 'malformed json degrades to empty');
  assert.equal(
    parseScene(
      JSON.stringify({ version: 1, elements: [{ id: 'x', kind: 'wat' }, ...back.elements] }),
    ).elements.length,
    back.elements.length,
    'an unknown element is dropped without taking the document with it',
  );
});

test('dash survives, and a scene saved before dash reads as solid', () => {
  const scene = sceneWithTwoBoxes();
  const id = scene.elements[0].id;
  const dashed = sceneReducer(scene, {
    type: 'UPDATE_ELEMENTS',
    patches: { [id]: { dash: 'dashed' } },
  });

  const back = parseScene(serializeScene(sceneOf(dashed)));
  assert.equal(back.elements.find((e) => e.id === id).dash, 'dashed');

  const legacy = JSON.parse(serializeScene(sceneOf(dashed)));
  for (const el of legacy.elements) delete el.dash;
  const parsed = parseScene(JSON.stringify(legacy));
  assert.equal(parsed.elements.length, back.elements.length, 'still parses');
  assert.equal(dashArrayFor(parsed.elements[0].dash, 2), undefined, 'and reads as solid');
});

test('dasharrays scale with stroke width', () => {
  assert.equal(dashArrayFor('solid', 2), undefined, 'solid emits none');
  assert.equal(dashArrayFor(undefined, 2), undefined, 'absent emits none');
  assert.notEqual(dashArrayFor('dashed', 8), dashArrayFor('dashed', 1), 'scales with width');
  // a zero-length dash, which needs stroke-linecap="round" to paint as a dot
  assert.ok(dashArrayFor('dotted', 2).startsWith('0 '));
});

test('rotation survives, and a scene saved before it reads as unrotated', () => {
  const scene = drawShape(initialSceneState(), 'rect', p(0, 0), p(200, 100));
  const id = scene.elements[0].id;
  const spun = sceneReducer(scene, {
    type: 'UPDATE_ELEMENTS',
    patches: { [id]: { angle: Math.PI / 4 } },
  });

  const json = serializeScene(sceneOf(spun));
  assert.ok(near(parseScene(json).elements[0].angle, Math.PI / 4), 'angle roundtrips');

  const legacy = JSON.parse(json);
  delete legacy.elements[0].angle;
  assert.equal(parseScene(JSON.stringify(legacy)).elements[0].angle ?? 0, 0);
});

test('bindings and frames survive, and scenes saved before them still parse', () => {
  // bound text
  let scene = drawShape(initialSceneState(), 'rect', p(0, 0), p(200, 100));
  const box = scene.elements[0];
  scene = sceneReducer(scene, { type: 'BEGIN_CONTAINER_TEXT', containerId: box.id });
  const labelId = scene.textEdit.id;
  scene = sceneReducer(scene, {
    type: 'COMMIT_TEXT',
    text: 'hi',
    lines: ['hi'],
    w: 20,
    h: 27,
    x: 8,
    y: 8,
    container: { id: box.id, h: 100 },
  });

  const boundJson = serializeScene(sceneOf(scene));
  assert.equal(
    parseScene(boundJson).elements.find((e) => e.id === labelId).containerId,
    box.id,
    'binding roundtrips',
  );
  const preBinding = JSON.parse(boundJson);
  for (const el of preBinding.elements) {
    delete el.containerId;
    delete el.boundTextId;
    delete el.verticalAlign;
  }
  assert.equal(
    parseScene(JSON.stringify(preBinding)).elements.length,
    parseScene(boundJson).elements.length,
    'a scene saved before binding still parses',
  );

  // arrow attachment
  const arrows = drawShape(sceneWithTwoBoxes(), 'arrow', p(50, 50), p(350, 50));
  const arrowJson = serializeScene(sceneOf(arrows));
  assert.equal(
    parseScene(arrowJson).elements[2].endBinding?.elementId,
    arrows.elements[1].id,
    'attachment roundtrips',
  );
  const preBind = JSON.parse(arrowJson);
  delete preBind.elements[2].startBinding;
  delete preBind.elements[2].endBinding;
  assert.equal(parseScene(JSON.stringify(preBind)).elements.length, 3);

  // frames
  const framed = drawShape(
    drawShape(initialSceneState(), 'frame', p(0, 0), p(400, 300)),
    'rect',
    p(50, 50),
    p(150, 120),
  );
  const frJson = serializeScene(sceneOf(framed));
  const frBack = parseScene(frJson);
  assert.equal(frBack.elements[0].name, 'Frame 1', 'frames roundtrip');
  assert.equal(frBack.elements[1].frameId, framed.elements[0].id, 'membership roundtrips');
  const noName = JSON.parse(frJson);
  delete noName.elements[0].name;
  assert.ok(
    parseScene(JSON.stringify(noName)).elements.every((e) => e.kind !== 'frame'),
    'a frame with no name is dropped',
  );
});

// --- elbow arrows -------------------------------------------------------------

test('elbow routing bends on the dominant axis and stays in its bounding box', () => {
  const wide = elbowPoints([0, 0, 100, 40]);
  assert.equal(wide.join(), [0, 0, 50, 0, 50, 40, 100, 40].join(), 'a wide arrow bends on x');
  assert.equal(
    elbowPoints([0, 0, 40, 100]).join(),
    [0, 0, 0, 50, 40, 50, 40, 100].join(),
    'a tall arrow bends on y',
  );
  assert.equal(elbowPoints([0, 0, 100, 0]).length, 4, 'axis-aligned stays a single segment');

  for (let i = 0; i + 3 < wide.length; i += 2) {
    assert.ok(
      wide[i] === wide[i + 2] || wide[i + 1] === wide[i + 3],
      'every bend is a right angle',
    );
  }

  const xs = wide.filter((_, i) => i % 2 === 0);
  const ys = wide.filter((_, i) => i % 2 === 1);
  assert.ok(
    Math.min(...xs) === 0 && Math.max(...xs) === 100 && Math.min(...ys) === 0 && Math.max(...ys) === 40,
    'the route never leaves the endpoints box, which is why stored bounds stay valid',
  );
});

test('an elbow arrow stores only its endpoints but hit-tests along the bend', () => {
  let arr = sceneReducer(initialSceneState(), { type: 'SET_STYLE', patch: { route: 'elbow' } });
  arr = drawShape(arr, 'arrow', p(0, 0), p(100, 40));
  const elbow = arr.elements[0];

  assert.equal(elbow.route, 'elbow', 'inherits the armed route');
  assert.equal(elbow.points.length, 4, 'only the endpoints are stored');
  assert.ok(elbow.w === 100 && elbow.h === 40, 'bounds match the endpoints');

  const straight = { ...elbow, route: 'straight' };
  const corner = p(elbow.x + 50, elbow.y + 20);
  const diagonalMid = p(elbow.x + 25, elbow.y + 10);
  assert.equal(hitTestTopmost([elbow], corner, 6)?.id, elbow.id, 'the corner is grabbable');
  assert.equal(hitTestTopmost([elbow], diagonalMid, 6), null, 'the straight diagonal is not');
  assert.equal(hitTestTopmost([straight], diagonalMid, 6)?.id, elbow.id, 'but it is when straight');

  assert.ok(pathDFor(elbow).includes('Q'), 'the elbow path has rounded corners');
  assert.ok(!pathDFor(straight).includes('Q'), 'the straight one does not');
  assert.ok(arrowHeadFor(elbow).startsWith('M'), 'the head exists');
  assert.notEqual(arrowHeadFor(elbow), arrowHeadFor(straight), 'and aims along the routed run');

  const json = serializeScene(sceneOf(arr));
  assert.equal(parseScene(json).elements[0].route, 'elbow', 'route roundtrips');
  const legacy = JSON.parse(json);
  delete legacy.elements[0].route;
  const back = parseScene(JSON.stringify(legacy));
  assert.equal(back.elements[0].route, undefined);
  assert.equal(pathDFor(back.elements[0]), pathDFor(straight), 'and reads as straight');
});

// --- images -------------------------------------------------------------------

test('file ids are content hashes', () => {
  const a = new Uint8Array([1, 2, 3, 4, 5]);
  assert.equal(hashBytes(a), hashBytes(Uint8Array.from(a)), 'the same bytes hash the same');
  assert.notEqual(hashBytes(a), hashBytes(new Uint8Array([1, 2, 3, 4, 6])), 'different bytes differ');
  assert.notEqual(
    hashBytes(new Uint8Array([0])),
    hashBytes(new Uint8Array([0, 0])),
    'length is part of the hash',
  );
});

test('an image is placed at its natural size, scaled down to fit', () => {
  const photo = createImage(DEFAULT_STYLE, p(100, 100), {
    fileId: 'f1',
    naturalW: 4000,
    naturalH: 2000,
  });
  assert.ok(Math.max(photo.w, photo.h) <= 420, 'a huge image is scaled down');
  assert.ok(near(photo.w / photo.h, 2), 'preserving the aspect ratio');
  assert.ok(near(photo.x + photo.w / 2, 100) && near(photo.y + photo.h / 2, 100), 'centred on the drop');

  const small = createImage(DEFAULT_STYLE, p(0, 0), { fileId: 'f2', naturalW: 80, naturalH: 40 });
  assert.ok(small.w === 80 && small.h === 40, 'a small image keeps its natural size');
});

test('an image resizes aspect-locked, and shift frees it — the reverse of a shape', () => {
  const photo = createImage(DEFAULT_STYLE, p(100, 100), {
    fileId: 'f1',
    naturalW: 4000,
    naturalH: 2000,
  });
  const locked = resizeElement(photo, 'se', p(photo.x + 600, photo.y + 100));
  assert.ok(near(locked.w / locked.h, photo.w / photo.h), 'locked by default');
  const freed = resizeElement(photo, 'se', p(photo.x + 600, photo.y + 100), true);
  assert.ok(!near(freed.w / freed.h, photo.w / photo.h), 'shift frees it to distort');

  const shape = mkRect();
  const shift = resizeElement(shape, 'se', p(500, 150), true);
  assert.ok(near(shift.w / shift.h, shape.w / shape.h), 'a shape is the other way round');
});

test('adding an image is one undo step and its bytes stay out of the scene', () => {
  const photo = createImage(DEFAULT_STYLE, p(100, 100), {
    fileId: 'f1',
    naturalW: 4000,
    naturalH: 2000,
  });
  const scene = sceneReducer(initialSceneState(), { type: 'ADD_ELEMENT', element: photo });
  assert.ok(scene.elements.length === 1 && scene.selectedIds[0] === photo.id, 'inserted and selected');
  assert.equal(sceneReducer(scene, { type: 'UNDO' }).elements.length, 0, 'one undo step');
  assert.equal(scene.tool, 'select', 'hands back to the cursor');

  const json = serializeScene(sceneOf(scene));
  const back = parseScene(json);
  assert.ok(back.elements[0].fileId === 'f1' && back.elements[0].naturalW === 4000, 'roundtrips');
  assert.ok(json.length < 400, `the bytes are not in the scene (${json.length} bytes)`);

  const noFile = JSON.parse(json);
  delete noFile.elements[0].fileId;
  assert.equal(
    parseScene(JSON.stringify(noFile)).elements.length,
    0,
    'an image with no file reference is dropped',
  );
});
