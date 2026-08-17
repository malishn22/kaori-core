import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  childrenOf,
  frameAtPoint,
  initialSceneState,
  sceneReducer,
} from '../dist/index.js';
import { drawFrame, drawShape, order, p } from './helpers.js';

// A 400x300 frame at the origin with a 100x70 rect inside it.
function frameWithChild() {
  let state = drawFrame(initialSceneState(), p(0, 0), p(400, 300));
  const frame = state.elements[0];
  state = drawShape(state, 'rect', p(50, 50), p(150, 120));
  return { state, frame, child: state.elements[1] };
}

test('the frame tool draws a named frame', () => {
  const state = drawFrame(initialSceneState(), p(0, 0), p(400, 300));
  assert.equal(state.elements[0].kind, 'frame');
  assert.equal(state.elements[0].name, 'Frame 1');
  assert.equal(drawFrame(state, p(500, 0), p(700, 200)).elements[1].name, 'Frame 2');
});

test('membership is derived from position', () => {
  const { state, frame, child } = frameWithChild();
  assert.equal(child.frameId, frame.id, 'a shape drawn inside becomes a child');
  assert.equal(childrenOf(state.elements, frame.id).length, 1);
  assert.equal(state.elements[0].frameId ?? null, null, 'a frame is never its own child');

  const outside = drawShape(state, 'rect', p(600, 600), p(700, 700));
  assert.equal(outside.elements[2].frameId ?? null, null, 'a shape outside is not a child');

  assert.equal(frameAtPoint(state.elements, p(200, 150))?.id, frame.id);
  assert.equal(frameAtPoint(state.elements, p(900, 900)), null);
});

test('a frame carries its contents when dragged', () => {
  const { state, frame, child } = frameWithChild();

  let carried = sceneReducer(state, { type: 'SELECT', ids: [frame.id] });
  // a plain stretch of edge, not one of the resize handles
  carried = sceneReducer(carried, { type: 'POINTER_DOWN', point: p(100, 0) });
  assert.equal(carried.drag?.kind, 'move', 'grabbing the frame is a move');
  carried = sceneReducer(carried, { type: 'POINTER_MOVE', point: p(100, 100) });
  carried = sceneReducer(carried, { type: 'POINTER_UP' });

  assert.equal(carried.elements[0].y, 100, 'the frame moved');
  assert.equal(carried.elements[1].y, child.y + 100, 'its child moved with it');
  assert.equal(carried.elements[1].frameId, frame.id, 'and is still a child');
});

test('a frame dragged over a shape captures it only once the drag ends', () => {
  // The frame at 0,0..400x300 and a shape far outside it, at 600,600..700x700.
  const { state, frame } = frameWithChild();
  let s = drawShape(state, 'rect', p(600, 600), p(700, 700));
  const outsider = s.elements[2];
  assert.equal(outsider.frameId ?? null, null, 'starts outside');

  // Grab a plain stretch of the frame's edge and sweep it over the outsider.
  s = sceneReducer(s, { type: 'SELECT', ids: [frame.id] });
  s = sceneReducer(s, { type: 'POINTER_DOWN', point: p(100, 0) });
  assert.equal(s.drag?.kind, 'move', 'grabbing the frame is a move');
  s = sceneReducer(s, { type: 'POINTER_MOVE', point: p(700, 650) });

  // Mid-drag the outsider must NOT have been captured. If it is, the renderer clips it to
  // the moving frame while it is not travelling with the frame (it isn't in drag.origin),
  // so whatever hangs outside the frame vanishes as the frame sweeps past.
  const midDrag = s.elements.find((el) => el.id === outsider.id);
  assert.equal(midDrag.frameId ?? null, null, 'not captured mid-drag');

  s = sceneReducer(s, { type: 'POINTER_UP' });
  const dropped = s.elements.find((el) => el.id === outsider.id);
  assert.equal(dropped.frameId, frame.id, 'captured once the frame is dropped on it');
});

test('a child dragged out is released, and dragged back in is recaptured', () => {
  const { state, frame, child } = frameWithChild();

  let out = sceneReducer(state, { type: 'SELECT', ids: [child.id] });
  out = sceneReducer(out, { type: 'POINTER_DOWN', point: p(75, 50) });
  out = sceneReducer(out, { type: 'POINTER_MOVE', point: p(675, 650) });
  out = sceneReducer(out, { type: 'POINTER_UP' });
  assert.equal(out.elements[1].frameId ?? null, null, 'released');

  let back = sceneReducer(out, { type: 'SELECT', ids: [child.id] });
  back = sceneReducer(back, { type: 'POINTER_DOWN', point: p(675, 650) });
  back = sceneReducer(back, { type: 'POINTER_MOVE', point: p(85, 60) });
  back = sceneReducer(back, { type: 'POINTER_UP' });
  assert.equal(back.elements[1].frameId, frame.id, 'recaptured');
});

test('deleting or erasing a frame takes its contents', () => {
  const { state, frame } = frameWithChild();

  const deleted = sceneReducer(sceneReducer(state, { type: 'SELECT', ids: [frame.id] }), {
    type: 'DELETE_SELECTED',
  });
  assert.equal(deleted.elements.length, 0, 'delete takes the contents');
  assert.equal(sceneReducer(deleted, { type: 'UNDO' }).elements.length, 2, 'and is one undo step');

  let erased = sceneReducer(state, { type: 'SET_TOOL', tool: 'eraser' });
  erased = sceneReducer(erased, { type: 'POINTER_DOWN', point: p(200, 0) });
  erased = sceneReducer(erased, { type: 'POINTER_UP' });
  assert.equal(erased.elements.length, 0, 'the eraser goes through the same cascade');
});

test('a frame can be renamed, undoably', () => {
  const { state, frame } = frameWithChild();
  const renamed = sceneReducer(state, { type: 'RENAME_FRAME', id: frame.id, name: 'Diagram' });
  assert.equal(renamed.elements[0].name, 'Diagram');
  assert.equal(sceneReducer(renamed, { type: 'UNDO' }).elements[0].name, 'Frame 1');
  assert.equal(
    sceneReducer(renamed, { type: 'RENAME_FRAME', id: frame.id, name: 'Diagram' }),
    renamed,
    'renaming to the same name is a no-op',
  );
});

test("a label inherits its shape's frame rather than being tested on its own", () => {
  const { state, frame, child } = frameWithChild();
  let labelled = sceneReducer(state, { type: 'BEGIN_CONTAINER_TEXT', containerId: child.id });
  labelled = sceneReducer(labelled, {
    type: 'COMMIT_TEXT',
    text: 'hi',
    lines: ['hi'],
    w: 20,
    h: 27,
    x: 58,
    y: 58,
    container: { id: child.id, h: 70 },
  });
  assert.equal(labelled.elements.find((e) => e.kind === 'text').frameId, frame.id);
});

// --- z-order ------------------------------------------------------------------

// box+label at the back, then a circle and a rect on top of it.
function layeredScene() {
  let state = drawShape(initialSceneState(), 'rect', p(0, 0), p(200, 100));
  const box = state.elements[0];
  state = sceneReducer(state, { type: 'BEGIN_CONTAINER_TEXT', containerId: box.id });
  const labelId = state.textEdit.id;
  state = sceneReducer(state, {
    type: 'COMMIT_TEXT',
    text: 'hi',
    lines: ['hi'],
    w: 20,
    h: 27,
    x: 8,
    y: 8,
    container: { id: box.id, h: 100 },
  });
  state = drawShape(state, 'ellipse', p(300, 0), p(380, 60));
  const circle = state.elements[2];
  state = drawShape(state, 'rect', p(500, 0), p(560, 60));
  return { state, box, labelId, circle, top: state.elements[3] };
}

test('layer ops move a shape and its label as one unit', () => {
  const { state, box, labelId, circle, top } = layeredScene();
  assert.equal(order(state).join(), [box.id, labelId, circle.id, top.id].join(), 'initial order');

  const front = sceneReducer(sceneReducer(state, { type: 'SELECT', ids: [box.id] }), {
    type: 'REORDER',
    mode: 'front',
  });
  assert.equal(order(front).join(), [circle.id, top.id, box.id, labelId].join(), 'bring to front');
  assert.equal(
    order(front).indexOf(labelId),
    order(front).indexOf(box.id) + 1,
    'the label still follows its container',
  );

  const fwd = sceneReducer(sceneReducer(state, { type: 'SELECT', ids: [box.id] }), {
    type: 'REORDER',
    mode: 'forward',
  });
  assert.equal(order(fwd).join(), [circle.id, box.id, labelId, top.id].join(), 'one step forward');

  const back = sceneReducer(sceneReducer(state, { type: 'SELECT', ids: [top.id] }), {
    type: 'REORDER',
    mode: 'back',
  });
  assert.equal(order(back).join(), [top.id, box.id, labelId, circle.id].join(), 'send to back');

  const bwd = sceneReducer(sceneReducer(state, { type: 'SELECT', ids: [top.id] }), {
    type: 'REORDER',
    mode: 'backward',
  });
  assert.equal(order(bwd).join(), [box.id, labelId, top.id, circle.id].join(), 'one step backward');

  assert.equal(order(sceneReducer(front, { type: 'UNDO' })).join(), order(state).join(), 'undoable');
});

test('a no-op reorder costs no undo step, and multi-select keeps relative order', () => {
  const { state, box, labelId, circle, top } = layeredScene();

  const noop = sceneReducer(sceneReducer(state, { type: 'SELECT', ids: [top.id] }), {
    type: 'REORDER',
    mode: 'front',
  });
  assert.equal(noop.history.past.length, state.history.past.length);

  const multi = sceneReducer(sceneReducer(state, { type: 'SELECT', ids: [circle.id, top.id] }), {
    type: 'REORDER',
    mode: 'back',
  });
  assert.equal(order(multi).join(), [circle.id, top.id, box.id, labelId].join());
});
