import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  anchorOn,
  bindingDirFor,
  endpointPositions,
  hitTest,
  hitTestTopmost,
  innerBoxOf,
  isLightFill,
  labelStrokeFor,
  layoutBoundText,
  sceneReducer,
} from '../dist/index.js';
import { drawShape, labelledBox, measure10, near, p, sceneWithTwoBoxes } from './helpers.js';

// --- text bound inside a shape -----------------------------------------------

test('entering a shape creates a label wired both ways', () => {
  const { state, box, labelId } = labelledBox();
  assert.ok(state.textEdit !== null && state.elements.length === 2, 'label created, edit opened');
  assert.equal(state.elements[1].id, labelId, 'label sits directly after its container');
  assert.equal(state.elements[0].boundTextId, labelId, 'container points back at it');
  assert.equal(state.selectedIds[0], box.id, 'selection stays on the container');

  const reopened = sceneReducer(state, { type: 'BEGIN_CONTAINER_TEXT', containerId: box.id });
  assert.equal(reopened.textEdit.id, labelId, 're-entering edits the same label');
  assert.equal(reopened.elements.length, state.elements.length, 'and makes no second one');
});

test('bound text wraps at the container inner width', () => {
  const { box } = labelledBox();
  const inner = innerBoxOf(box);
  assert.ok(inner.w === box.w - 16 && inner.h === box.h - 16, 'inset by the padding');

  // 30 chars at 10px = 300px against a 184px inner width
  const laid = layoutBoundText(box, 'aaaaa bbbbb ccccc ddddd eeeee ', 20, 'center', 'middle', measure10);
  assert.ok(laid.lines.length > 1, 'it wraps');
  assert.ok(laid.lines.every((l) => measure10(l) <= inner.w), 'every line fits');

  const narrow = layoutBoundText({ ...box, w: 100 }, 'aaaaa bbbbb ccccc', 20, 'center', 'middle', measure10);
  const wide = layoutBoundText(box, 'aaaaa bbbbb ccccc', 20, 'center', 'middle', measure10);
  assert.ok(narrow.lines.length > wide.lines.length, 'a narrower container wraps harder');
});

test('vertical alignment moves the block inside the box, and nothing else', () => {
  const { box } = labelledBox();
  const inner = innerBoxOf(box);
  const top = layoutBoundText(box, 'one', 20, 'center', 'top', measure10);
  const mid = layoutBoundText(box, 'one', 20, 'center', 'middle', measure10);
  const bot = layoutBoundText(box, 'one', 20, 'center', 'bottom', measure10);

  assert.ok(top.y < mid.y && mid.y < bot.y, 'ordered top < middle < bottom');
  assert.ok(top.y >= inner.y && bot.y + bot.h <= inner.y + inner.h + 0.001, 'all stay inside');
});

test('a container grows for overflow but never shrinks below its drawn size', () => {
  const { box } = labelledBox();
  const tall = layoutBoundText(box, Array(12).fill('line').join('\n'), 20, 'left', 'middle', measure10);
  assert.ok(tall.containerHeight > box.h, 'grows for overflow');
  assert.equal(
    layoutBoundText(box, 'x', 20, 'left', 'middle', measure10).containerHeight,
    box.h,
    'never shrinks below the drawn size',
  );
});

test('committing a label applies text, position and growth as one undo step', () => {
  const { state, box, labelId } = labelledBox();
  const tall = layoutBoundText(box, Array(12).fill('line').join('\n'), 20, 'left', 'middle', measure10);
  const before = state.history.past.length;

  const committed = sceneReducer(state, {
    type: 'COMMIT_TEXT',
    text: 'hello',
    lines: tall.lines,
    w: tall.w,
    h: tall.h,
    x: tall.x,
    y: tall.y,
    container: { id: box.id, h: tall.containerHeight },
  });

  assert.equal(committed.elements.find((e) => e.id === box.id).h, tall.containerHeight, 'grew');
  assert.equal(committed.elements.find((e) => e.id === labelId).y, tall.y, 'positioned');
  assert.equal(committed.history.past.length, before + 1, 'one history entry');

  const label = committed.elements.find((e) => e.id === labelId);
  assert.equal(
    hitTestTopmost(committed.elements, p(label.x + 1, label.y + 1), 6)?.id,
    box.id,
    'the label is not independently selectable',
  );
});

test('a label moves, unbinds and deletes with its container', () => {
  const { state, box, labelId } = labelledBox();
  const tall = layoutBoundText(box, 'hello', 20, 'left', 'middle', measure10);
  let s = sceneReducer(state, {
    type: 'COMMIT_TEXT',
    text: 'hello',
    lines: tall.lines,
    w: tall.w,
    h: tall.h,
    x: tall.x,
    y: tall.y,
    container: { id: box.id, h: tall.containerHeight },
  });
  const label = s.elements.find((e) => e.id === labelId);

  // grabbed mid-edge: the box is selected, so its corners are resize handles
  s = sceneReducer(s, { type: 'SET_TOOL', tool: 'select' });
  s = sceneReducer(s, { type: 'POINTER_DOWN', point: p(50, 0) });
  assert.equal(s.drag?.kind, 'move', 'a non-handle grab still starts a move');
  s = sceneReducer(s, { type: 'POINTER_MOVE', point: p(90, 25) });
  s = sceneReducer(s, { type: 'POINTER_UP' });
  const moved = s.elements.find((e) => e.id === labelId);
  assert.ok(moved.x === label.x + 40 && moved.y === label.y + 25, 'the label moved with it');

  const deleted = sceneReducer(sceneReducer(s, { type: 'SELECT', ids: [box.id] }), {
    type: 'DELETE_SELECTED',
  });
  assert.ok(!deleted.elements.some((e) => e.id === labelId), 'deleting the shape took the label');

  let emptied = sceneReducer(s, { type: 'BEGIN_CONTAINER_TEXT', containerId: box.id });
  emptied = sceneReducer(emptied, { type: 'COMMIT_TEXT', text: '  ', lines: [], w: 0, h: 0 });
  assert.ok(!emptied.elements.some((e) => e.id === labelId), 'emptying removed the label');
  assert.equal(
    emptied.elements.find((e) => e.id === box.id).boundTextId,
    null,
    'and cleared boundTextId',
  );
});

test('live container growth stays outside history but commits as one step', () => {
  const { state, box } = labelledBox();
  const h0 = state.elements.find((e) => e.id === box.id).h;
  const history = state.history.past.length;

  let g = sceneReducer(state, {
    type: 'UPDATE_ELEMENTS_SILENT',
    patches: { [box.id]: { h: h0 + 60 } },
  });
  assert.equal(g.elements.find((e) => e.id === box.id).h, h0 + 60, 'applied live');
  assert.equal(g.history.past.length, history, 'no undo step');

  // shrinking back mid-edit is only possible because layout measures against the height
  // captured when the edit opened, not the live one
  g = sceneReducer(g, { type: 'UPDATE_ELEMENTS_SILENT', patches: { [box.id]: { h: h0 } } });
  assert.equal(g.elements.find((e) => e.id === box.id).h, h0, 'can shrink back');

  const grown = sceneReducer(g, {
    type: 'UPDATE_ELEMENTS_SILENT',
    patches: { [box.id]: { h: h0 + 90 } },
  });
  const committed = sceneReducer(grown, {
    type: 'COMMIT_TEXT',
    text: 'grown',
    lines: ['grown'],
    w: 50,
    h: 27,
    x: 8,
    y: 8,
    container: { id: box.id, h: h0 + 90 },
  });
  assert.equal(committed.history.past.length, history + 1, 'the whole edit is one step');
  assert.equal(
    sceneReducer(committed, { type: 'UNDO' }).elements.find((e) => e.id === box.id).h,
    h0,
    'undo restores the original height',
  );
  assert.equal(
    sceneReducer(g, { type: 'CANCEL_TEXT' }).elements.find((e) => e.id === box.id).h,
    h0,
    'cancel restores it too',
  );
});

// --- arrows attached to shapes ------------------------------------------------

function twoBoxesWithArrow() {
  const scene = drawShape(sceneWithTwoBoxes(), 'arrow', p(50, 50), p(350, 50));
  return { scene, boxA: scene.elements[0], boxB: scene.elements[1], arrow: scene.elements[2] };
}

test('an arrow drawn between two shapes attaches to both', () => {
  const { boxA, boxB, arrow } = twoBoxesWithArrow();
  assert.equal(arrow.startBinding?.elementId, boxA.id);
  assert.equal(arrow.endBinding?.elementId, boxB.id);

  const ends = endpointPositions(arrow);
  assert.ok(ends[0].point.x > boxA.x + boxA.w, "the start is pulled out to A's border");
  assert.ok(ends[1].point.x < boxB.x, 'the end stops short of B');
  assert.ok(ends[0].point.x < ends[1].point.x, 'leaving a visible gap');
});

test('an attached arrow follows its shape being moved, resized and deleted', () => {
  const { scene, boxA, boxB, arrow } = twoBoxesWithArrow();
  const ends = endpointPositions(arrow);

  let mv = sceneReducer(scene, { type: 'SELECT', ids: [boxB.id] });
  mv = sceneReducer(mv, { type: 'POINTER_DOWN', point: p(320, 0) });
  assert.equal(mv.drag?.kind, 'move', 'a plain border grab is a move');
  mv = sceneReducer(mv, { type: 'POINTER_MOVE', point: p(320, 200) });
  mv = sceneReducer(mv, { type: 'POINTER_UP' });
  const after = endpointPositions(mv.elements.find((e) => e.kind === 'arrow'));
  assert.ok(after[1].point.y > ends[1].point.y + 100, 'the arrow followed');
  assert.ok(mv.elements.find((e) => e.kind === 'arrow').h > 50, 'its geometry is not stale');

  let rz = sceneReducer(scene, { type: 'SELECT', ids: [boxB.id] });
  rz = sceneReducer(rz, { type: 'POINTER_DOWN', point: p(300, 0) }); // nw handle
  assert.equal(rz.drag?.kind, 'resize');
  rz = sceneReducer(rz, { type: 'POINTER_MOVE', point: p(250, 0) });
  rz = sceneReducer(rz, { type: 'POINTER_UP' });
  assert.ok(
    endpointPositions(rz.elements.find((e) => e.kind === 'arrow'))[1].point.x < ends[1].point.x,
    'and re-aims at the new border',
  );

  const del = sceneReducer(sceneReducer(scene, { type: 'SELECT', ids: [boxB.id] }), {
    type: 'DELETE_SELECTED',
  });
  const orphan = del.elements.find((e) => e.kind === 'arrow');
  assert.equal(orphan.endBinding, null, 'a deleted shape releases the arrow');
  assert.equal(orphan.startBinding?.elementId, boxA.id, 'the other end stays attached');

  // a rotated shape attaches on its real border
  const spun = sceneReducer(scene, {
    type: 'UPDATE_ELEMENTS',
    patches: { [boxB.id]: { angle: Math.PI / 4 } },
  });
  const spunEnds = endpointPositions(spun.elements.find((e) => e.kind === 'arrow'));
  assert.ok(Math.abs(spunEnds[1].point.x - ends[1].point.x) > 1, 'binding respects rotation');
  assert.equal(
    hitTest(spun.elements.find((e) => e.id === boxB.id), spunEnds[1].point, 0),
    false,
    'and stays outside the rotated shape',
  );
});

test('dragging an endpoint detaches, and dropping it on a shape re-attaches', () => {
  const { scene, boxA, boxB, arrow } = twoBoxesWithArrow();
  const ends = endpointPositions(arrow);

  let ep = sceneReducer(scene, { type: 'SELECT', ids: [arrow.id] });
  ep = sceneReducer(ep, { type: 'POINTER_DOWN', point: ends[1].point });
  assert.ok(ep.drag?.kind === 'endpoint' && ep.drag.index === 1, 'an end grab starts an endpoint drag');
  ep = sceneReducer(ep, { type: 'POINTER_MOVE', point: p(600, 600) });
  assert.equal(ep.bindingHint, null, 'no hint over empty canvas');
  ep = sceneReducer(ep, { type: 'POINTER_UP' });

  const detached = ep.elements.find((e) => e.kind === 'arrow');
  assert.equal(detached.endBinding, null, 'dropping on empty canvas detaches');
  assert.ok(Math.abs(endpointPositions(detached)[1].point.x - 600) < 1, 'the end moved');
  assert.equal(detached.startBinding?.elementId, boxA.id, 'the other end is untouched');

  let re = sceneReducer(ep, { type: 'POINTER_DOWN', point: endpointPositions(detached)[1].point });
  re = sceneReducer(re, { type: 'POINTER_MOVE', point: p(350, 50) });
  assert.equal(re.bindingHint, boxB.id, 'the hint names the shape underneath');
  re = sceneReducer(re, { type: 'POINTER_UP' });
  assert.equal(re.elements.find((e) => e.kind === 'arrow').endBinding?.elementId, boxB.id);
});

test('dragging the arrow itself detaches it, unless its shape moves too', () => {
  const { scene, boxA, arrow } = twoBoxesWithArrow();

  let drag = sceneReducer(scene, { type: 'SELECT', ids: [arrow.id] });
  drag = sceneReducer(drag, { type: 'POINTER_DOWN', point: p(200, 50) }); // the shaft
  assert.equal(drag.drag?.kind, 'move');
  drag = sceneReducer(drag, { type: 'POINTER_MOVE', point: p(200, 250) });
  drag = sceneReducer(drag, { type: 'POINTER_UP' });
  const dragged = drag.elements.find((e) => e.kind === 'arrow');
  assert.ok(dragged.startBinding === null && dragged.endBinding === null, 'both ends detach');
  assert.ok(endpointPositions(dragged)[0].point.y > 150, 'so it stays where it was dropped');

  let both = sceneReducer(scene, { type: 'SELECT', ids: [boxA.id, arrow.id] });
  both = sceneReducer(both, { type: 'POINTER_DOWN', point: p(0, 50) });
  both = sceneReducer(both, { type: 'POINTER_MOVE', point: p(0, 150) });
  both = sceneReducer(both, { type: 'POINTER_UP' });
  assert.equal(
    both.elements.find((e) => e.kind === 'arrow').startBinding?.elementId,
    boxA.id,
    'moving a shape with its arrow keeps that end attached',
  );
});

test('the drop position picks which side an arrow attaches to', () => {
  const { scene, boxB, arrow } = twoBoxesWithArrow();

  // boxB spans (300,0)-(400,100)
  const left = bindingDirFor(boxB, p(305, 50));
  const top = bindingDirFor(boxB, p(350, 5));
  assert.ok(left.x < -0.9, 'a drop near the left edge aims left');
  assert.ok(top.y < -0.9, 'a drop near the top edge aims up');
  assert.equal(bindingDirFor(boxB, p(350, 50)), null, 'a drop in the middle stays auto');

  const gap = 6 + 2;
  const leftAnchor = anchorOn(boxB, left, p(0, 50), gap);
  const topAnchor = anchorOn(boxB, top, p(0, 50), gap);
  assert.ok(near(leftAnchor.x, boxB.x - gap, 0.5), 'the left pin sits off the left edge');
  assert.ok(near(topAnchor.y, boxB.y - gap, 0.5), 'the top pin sits above the top edge');
  assert.ok(Math.abs(leftAnchor.y - topAnchor.y) > 20, 'genuinely different sides');

  // a pinned side ignores the other end; auto-aim follows it
  assert.ok(near(anchorOn(boxB, top, p(900, 50), gap).y, topAnchor.y), 'a pin is absolute');
  assert.ok(
    Math.abs(anchorOn(boxB, null, p(0, 50), gap).x - anchorOn(boxB, null, p(900, 50), gap).x) > 50,
    'auto-aim follows the other end',
  );

  // end to end: re-drop an end on a different side
  let side = sceneReducer(scene, { type: 'SELECT', ids: [arrow.id] });
  side = sceneReducer(side, { type: 'POINTER_DOWN', point: endpointPositions(arrow)[1].point });
  side = sceneReducer(side, { type: 'POINTER_MOVE', point: p(350, 3) });
  side = sceneReducer(side, { type: 'POINTER_UP' });
  const pinned = side.elements.find((e) => e.kind === 'arrow');
  assert.ok(pinned.endBinding?.dir?.y < -0.9, 're-dropping pins the new side');
  assert.ok(endpointPositions(pinned)[1].point.y < boxB.y, 'the endpoint moved there');

  // and the pin survives moving the shape, which is why a direction is stored
  const movedPin = sceneReducer(side, {
    type: 'UPDATE_ELEMENTS',
    patches: { [boxB.id]: { y: 300 } },
  });
  assert.ok(
    endpointPositions(movedPin.elements.find((e) => e.kind === 'arrow'))[1].point.y < 300,
    'the pinned side survives the move',
  );
});

test('the snap hint appears while an arrow is being drawn', () => {
  let scene = sceneWithTwoBoxes();
  const boxB = scene.elements[1];

  scene = sceneReducer(scene, { type: 'SET_TOOL', tool: 'arrow' });
  scene = sceneReducer(scene, { type: 'POINTER_DOWN', point: p(150, 50) });
  scene = sceneReducer(scene, { type: 'POINTER_MOVE', point: p(200, 50) });
  assert.equal(scene.bindingHint, null, 'no hint over empty canvas');
  scene = sceneReducer(scene, { type: 'POINTER_MOVE', point: p(350, 50) });
  assert.equal(scene.bindingHint, boxB.id, 'the hint appears over a shape');
  scene = sceneReducer(scene, { type: 'POINTER_MOVE', point: p(600, 600) });
  assert.equal(scene.bindingHint, null, 'and clears on leaving it');

  scene = sceneReducer(scene, { type: 'POINTER_MOVE', point: p(350, 50) });
  scene = sceneReducer(scene, { type: 'POINTER_UP' });
  assert.equal(scene.bindingHint, null, 'cleared on release');
  assert.equal(scene.elements[2].endBinding?.elementId, boxB.id, 'and the arrow attached');

  // a non-binding tool never raises one, and abandoning a draft clears it
  let noHint = sceneReducer(sceneWithTwoBoxes(), { type: 'SET_TOOL', tool: 'rect' });
  noHint = sceneReducer(noHint, { type: 'POINTER_DOWN', point: p(150, 50) });
  noHint = sceneReducer(noHint, { type: 'POINTER_MOVE', point: p(350, 50) });
  assert.equal(noHint.bindingHint, null, 'drawing a rectangle raises no hint');

  let abandoned = sceneReducer(scene, { type: 'SET_TOOL', tool: 'arrow' });
  abandoned = sceneReducer(abandoned, { type: 'POINTER_DOWN', point: p(150, 50) });
  abandoned = sceneReducer(abandoned, { type: 'POINTER_MOVE', point: p(350, 50) });
  assert.notEqual(abandoned.bindingHint, null, 'set mid-draw');
  abandoned = sceneReducer(abandoned, { type: 'SET_TOOL', tool: 'select' });
  assert.equal(abandoned.bindingHint, null, 'switching tools clears it');
});

// --- keeping a label readable on a light fill --------------------------------

test('a label on a light fill is drawn dark, and only when the fill is light', () => {
  const { state, box, labelId } = labelledBox();
  const labelOf = (s) => s.elements.find((el) => el.id === labelId);

  // The default fill is null — there is nothing for the label to be unreadable against.
  assert.equal(labelStrokeFor(labelOf(state), state.elements), null, 'no fill leaves the stroke');

  const dark = sceneReducer(state, {
    type: 'UPDATE_ELEMENTS',
    patches: { [box.id]: { fill: 'ink4' } },
  });
  assert.equal(labelStrokeFor(labelOf(dark), dark.elements), null, 'a dark fill changes nothing');

  const light = sceneReducer(state, {
    type: 'UPDATE_ELEMENTS',
    patches: { [box.id]: { fill: 'amber' } },
  });
  assert.equal(labelStrokeFor(labelOf(light), light.elements), 'paper', 'a light fill goes dark');

  // The shape itself is not text, so it is never rewritten.
  assert.equal(labelStrokeFor(box, light.elements), null, 'non-text is untouched');
});

test('light and dark fills are told apart, including custom colours', () => {
  assert.equal(isLightFill('amber'), true);
  assert.equal(isLightFill('paper2'), false);
  assert.equal(isLightFill('ink4'), false);
  assert.equal(isLightFill(null), false);
  assert.equal(isLightFill('custom:#ffffff'), true);
  assert.equal(isLightFill('custom:#fff'), true, 'short hex too');
  assert.equal(isLightFill('custom:#101010'), false);
});
