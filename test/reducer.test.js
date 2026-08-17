import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  initialSceneState,
  layoutText,
  sceneReducer,
  simplifyPoints,
  strokeToPathD,
  styleFieldsFor,
  stylePatchFor,
  visibleElements,
} from '../dist/index.js';
import { drawShape, measure10, p, sceneWithTwoBoxes, sweep } from './helpers.js';

test('drawing a shape by dragging', () => {
  let s = sceneReducer(initialSceneState(), { type: 'SET_TOOL', tool: 'rect' });
  s = sceneReducer(s, { type: 'POINTER_DOWN', point: p(100, 100) });
  s = sceneReducer(s, { type: 'POINTER_MOVE', point: p(180, 160) });
  assert.ok(
    visibleElements(s).length === 1 && s.elements.length === 0,
    'the draft renders while dragging but is not committed',
  );
  s = sceneReducer(s, { type: 'POINTER_UP' });
  assert.equal(s.elements[0].kind, 'rect');
  assert.ok(s.elements[0].w === 80 && s.elements[0].h === 60, 'bounds match the drag');
  assert.equal(s.tool, 'select', 'the tool hands back to the cursor');

  // dragging up-and-left normalizes rather than storing negative extents
  const rev = drawShape(s, 'ellipse', p(400, 400), p(340, 350)).elements[1];
  assert.ok(rev.x === 340 && rev.y === 350 && rev.w === 60 && rev.h === 50);

  // a click with a shape tool leaves no invisible zero-size element behind
  const before = s.elements.length;
  let click = sceneReducer(s, { type: 'SET_TOOL', tool: 'rect' });
  click = sceneReducer(click, { type: 'POINTER_DOWN', point: p(10, 10) });
  click = sceneReducer(click, { type: 'POINTER_UP' });
  assert.equal(click.elements.length, before, 'a degenerate click is discarded');
});

test('select, move, undo, redo and delete', () => {
  let s = drawShape(initialSceneState(), 'rect', p(100, 100), p(180, 160));
  const id = s.elements[0].id;

  s = sceneReducer(s, { type: 'SET_TOOL', tool: 'select' });
  s = sceneReducer(s, { type: 'POINTER_DOWN', point: p(100, 100) });
  assert.equal(s.selectedIds[0], id, 'clicking the border selects it');
  s = sceneReducer(s, { type: 'POINTER_MOVE', point: p(150, 130) });
  s = sceneReducer(s, { type: 'POINTER_UP' });
  const moved = s.elements.find((e) => e.id === id);
  assert.ok(moved.x === 150 && moved.y === 130, 'moved by the drag delta');

  s = sceneReducer(s, { type: 'UNDO' });
  assert.equal(s.elements.find((e) => e.id === id).x, 100, 'undo reverts the move');
  s = sceneReducer(s, { type: 'REDO' });
  assert.equal(s.elements.find((e) => e.id === id).x, 150, 'redo reapplies it');

  s = sceneReducer(s, { type: 'SELECT', ids: [id] });
  s = sceneReducer(s, { type: 'DELETE_SELECTED' });
  assert.ok(!s.elements.some((e) => e.id === id), 'delete removes it');
  assert.ok(sceneReducer(s, { type: 'UNDO' }).elements.some((e) => e.id === id), 'and is undoable');
});

test('free text opens an edit, commits, and discards when empty', () => {
  let s = sceneReducer(initialSceneState(), { type: 'SET_TOOL', tool: 'text' });
  s = sceneReducer(s, { type: 'POINTER_DOWN', point: p(500, 500) });
  assert.ok(s.textEdit !== null && s.textEdit.isNew, 'a text edit opens');

  const layout = layoutText('hello\nworld!', 0, 20, measure10);
  assert.ok(layout.lines.length === 2 && layout.w === 60, 'two lines laid out');
  s = sceneReducer(s, { type: 'COMMIT_TEXT', text: 'hello\nworld!', ...layout });
  const text = s.elements.find((e) => e.kind === 'text');
  assert.ok(text.text === 'hello\nworld!' && text.lines.length === 2, 'committed');

  const count = s.elements.length;
  let empty = sceneReducer(s, { type: 'SET_TOOL', tool: 'text' });
  empty = sceneReducer(empty, { type: 'POINTER_DOWN', point: p(600, 600) });
  empty = sceneReducer(empty, { type: 'COMMIT_TEXT', text: '   ', lines: [], w: 0, h: 0 });
  assert.equal(empty.elements.length, count, 'an empty box leaves nothing behind');
});

test('a freehand stroke is simplified and re-anchored', () => {
  let s = sceneReducer(initialSceneState(), { type: 'SET_TOOL', tool: 'draw' });
  s = sceneReducer(s, { type: 'POINTER_DOWN', point: p(0, 0) });
  for (let i = 1; i <= 60; i += 1) {
    s = sceneReducer(s, { type: 'POINTER_MOVE', point: p(i, Math.sin(i / 6) * 30) });
  }
  s = sceneReducer(s, { type: 'POINTER_UP' });

  const stroke = s.elements.at(-1);
  assert.equal(stroke.kind, 'draw');
  const count = stroke.points.length / 2;
  assert.ok(count < 61 && count > 3, `simplified from 61 to ${count} points`);
  assert.ok(stroke.points[0] === 0 || stroke.points[1] === 0, 'bounds re-anchored to the origin');
  assert.ok(strokeToPathD(stroke.points).startsWith('M '), 'builds a path');
  assert.equal(simplifyPoints([0, 0, 1, 0.01, 2, 0], 0.5).length, 4, 'rdp keeps the endpoints');
});

test('style fields are narrowed per element kind', () => {
  const scene = drawShape(initialSceneState(), 'rect', p(0, 0), p(100, 100));
  const rect = scene.elements[0];
  const text = { kind: 'text', fontSize: 20, align: 'left' };
  const draw = drawShape(scene, 'draw', p(200, 200), p(260, 260)).elements[1];

  const full = {
    stroke: 'amber',
    fill: 'paper2',
    strokeWidth: 4,
    dash: 'dashed',
    fontSize: 28,
    align: 'center',
  };

  const rectPatch = stylePatchFor(rect, full);
  assert.ok(['stroke', 'fill', 'strokeWidth', 'dash'].every((k) => k in rectPatch));
  assert.ok(!('fontSize' in rectPatch) && !('align' in rectPatch), 'rect drops text fields');

  const textPatch = stylePatchFor(text, full);
  assert.ok(['stroke', 'fontSize', 'align'].every((k) => k in textPatch));
  assert.ok(
    !('fill' in textPatch) && !('strokeWidth' in textPatch) && !('dash' in textPatch),
    'text drops shape fields',
  );

  const drawPatch = stylePatchFor(draw, full);
  assert.ok(!('dash' in drawPatch) && !('fill' in drawPatch), 'freehand drops dash and fill');
  assert.equal(draw.dash, 'solid', 'and never inherits an armed dash');

  const shared = styleFieldsFor('rect').filter((f) => styleFieldsFor('text').includes(f));
  assert.deepEqual(shared, ['stroke'], 'a mixed selection intersects to colour only');
});

test('SET_STYLE sets defaults only; UPDATE_ELEMENTS is one undo step', () => {
  const scene = sceneWithTwoBoxes();
  const [boxA, boxB] = scene.elements;

  const styled = sceneReducer(sceneReducer(scene, { type: 'SELECT', ids: [boxA.id] }), {
    type: 'SET_STYLE',
    patch: { dash: 'dotted' },
  });
  assert.equal(styled.style.dash, 'dotted', 'the default updates');
  assert.equal(
    styled.elements.find((e) => e.id === boxA.id).dash,
    scene.elements.find((e) => e.id === boxA.id).dash,
    'the selection is untouched',
  );
  assert.equal(styled.history.past.length, scene.history.past.length, 'and it is not undoable');

  const before = styled.history.past.length;
  const restyled = sceneReducer(styled, {
    type: 'UPDATE_ELEMENTS',
    patches: {
      [boxA.id]: { dash: 'dashed', stroke: 'amber' },
      [boxB.id]: { dash: 'dashed', stroke: 'amber' },
    },
  });
  assert.ok(
    restyled.elements.every((e) => e.dash === 'dashed'),
    'the restyle applied to both',
  );
  assert.equal(restyled.history.past.length, before + 1, 'as one history entry');
  assert.ok(
    sceneReducer(restyled, { type: 'UNDO' }).elements.every((e) => e.dash !== 'dashed'),
    'one undo reverts the whole restyle',
  );
});

// --- eraser -------------------------------------------------------------------

test('the eraser marks as it sweeps and deletes on release', () => {
  let er = sceneWithTwoBoxes();
  const [boxA] = er.elements;
  const history = er.history.past.length;

  er = sceneReducer(er, { type: 'SET_TOOL', tool: 'eraser' });
  er = sceneReducer(er, { type: 'POINTER_DOWN', point: p(600, 600) });
  assert.equal(er.drag?.kind, 'erase', 'a sweep starts');
  assert.equal(er.drag.ids.length, 0, 'nothing marked over empty canvas');

  er = sceneReducer(er, { type: 'POINTER_MOVE', point: p(0, 50) });
  assert.equal(er.drag.ids.join(), boxA.id, 'sweeping over a shape marks it');
  assert.equal(er.elements.length, 2, 'marking does not delete yet');
  er = sceneReducer(er, { type: 'POINTER_MOVE', point: p(0, 60) });
  assert.equal(er.drag.ids.length, 1, 'the same shape is not marked twice');
  er = sceneReducer(er, { type: 'POINTER_MOVE', point: p(300, 50) });
  assert.equal(er.drag.ids.length, 2, 'a second shape is added');

  er = sceneReducer(er, { type: 'POINTER_UP' });
  assert.equal(er.elements.length, 0, 'release deletes everything marked');
  assert.equal(er.history.past.length, history + 1, 'as one undo step');
  assert.equal(sceneReducer(er, { type: 'UNDO' }).elements.length, 2, 'one undo brings it back');
});

test('an eraser sweep that touches nothing leaves no undo step', () => {
  let miss = sceneReducer(sceneWithTwoBoxes(), { type: 'SET_TOOL', tool: 'eraser' });
  const history = miss.history.past.length;
  miss = sceneReducer(miss, { type: 'POINTER_DOWN', point: p(600, 600) });
  miss = sceneReducer(miss, { type: 'POINTER_MOVE', point: p(650, 650) });
  miss = sceneReducer(miss, { type: 'POINTER_UP' });
  assert.equal(miss.history.past.length, history);
});

test('the eraser shares the delete cascade', () => {
  // a labelled shape loses its label
  let lab = sceneWithTwoBoxes();
  const boxA = lab.elements[0];
  lab = sceneReducer(lab, { type: 'BEGIN_CONTAINER_TEXT', containerId: boxA.id });
  lab = sceneReducer(lab, {
    type: 'COMMIT_TEXT',
    text: 'hi',
    lines: ['hi'],
    w: 20,
    h: 27,
    x: 8,
    y: 8,
    container: { id: boxA.id, h: 100 },
  });
  assert.equal(lab.elements.length, 3);
  lab = sceneReducer(lab, { type: 'SET_TOOL', tool: 'eraser' });
  lab = sceneReducer(lab, { type: 'POINTER_DOWN', point: p(0, 50) });
  lab = sceneReducer(lab, { type: 'POINTER_UP' });
  assert.equal(lab.elements.length, 1, 'erasing the shape took its label');

  // a bound arrow is released rather than left anchored to a ghost
  let bound = drawShape(sceneWithTwoBoxes(), 'arrow', p(50, 50), p(350, 50));
  assert.notEqual(bound.elements[2].endBinding, null, 'attached first');
  bound = sceneReducer(bound, { type: 'SET_TOOL', tool: 'eraser' });
  bound = sceneReducer(bound, { type: 'POINTER_DOWN', point: p(300, 50) });
  bound = sceneReducer(bound, { type: 'POINTER_UP' });
  assert.ok(bound.elements.some((e) => e.kind === 'arrow'), 'the arrow survives');
  assert.equal(
    bound.elements.find((e) => e.kind === 'arrow').endBinding,
    null,
    'with its binding released',
  );
});

// --- band selection -----------------------------------------------------------

test('the cursor tool grabs what you press and bands from empty canvas', () => {
  const onShape = sceneReducer(sceneWithTwoBoxes(), { type: 'POINTER_DOWN', point: p(0, 50) });
  assert.equal(onShape.drag?.kind, 'move', 'pressing a shape moves it');

  let band = sceneReducer(sceneWithTwoBoxes(), { type: 'POINTER_DOWN', point: p(600, 600) });
  assert.equal(band.drag?.kind, 'marquee', 'pressing empty canvas bands');
  band = sceneReducer(band, { type: 'POINTER_MOVE', point: p(620, 620) });
  assert.equal(band.drag.current.x, 620, 'the band tracks the pointer');
  band = sceneReducer(band, { type: 'POINTER_UP' });
  assert.equal(band.selectedIds.length, 0, 'an empty band clears the selection');
  assert.equal(band.tool, 'select', 'and leaves the tool alone');
  assert.equal(
    band.history.past.length,
    sceneWithTwoBoxes().history.past.length,
    'selecting never touches history',
  );
});

test('the band highlights live as it grows and shrinks', () => {
  let lb = sceneWithTwoBoxes();
  const [boxA, boxB] = lb.elements;

  lb = sceneReducer(lb, { type: 'POINTER_DOWN', point: p(-20, -20) });
  assert.equal(lb.selectedIds.length, 0, 'nothing caught before the band has size');
  lb = sceneReducer(lb, { type: 'POINTER_MOVE', point: p(150, 150) });
  assert.equal(lb.selectedIds.join(), boxA.id, 'highlights once fully enclosed');
  assert.ok(!lb.selectedIds.includes(boxB.id), 'a partly-covered shape is not highlighted');
  lb = sceneReducer(lb, { type: 'POINTER_MOVE', point: p(450, 150) });
  assert.equal(lb.selectedIds.length, 2, 'the second joins as the band grows');

  // shrinking must drop what left the band, not accumulate
  lb = sceneReducer(lb, { type: 'POINTER_MOVE', point: p(150, 150) });
  assert.equal(lb.selectedIds.join(), boxA.id, 'shrinking releases what left');
  lb = sceneReducer(lb, { type: 'POINTER_UP' });
  assert.equal(lb.selectedIds.join(), boxA.id, 'release keeps what was highlighted');
});

test('shift unions against the selection the band started from', () => {
  let lu = sceneWithTwoBoxes();
  const boxA = lu.elements[0];
  lu = sceneReducer(lu, { type: 'SELECT', ids: [boxA.id] });
  lu = sceneReducer(lu, { type: 'POINTER_DOWN', point: p(280, -20), additive: true });
  lu = sceneReducer(lu, { type: 'POINTER_MOVE', point: p(450, 150) });
  assert.equal(lu.selectedIds.length, 2, 'shift-band adds live');

  // unioning against its own previous result would only ever grow
  lu = sceneReducer(lu, { type: 'POINTER_MOVE', point: p(290, -10) });
  assert.equal(lu.selectedIds.join(), boxA.id, 'the base selection survives shrinking');
  lu = sceneReducer(lu, { type: 'POINTER_UP' });
  assert.equal(lu.selectedIds.length, 1, 'and release');

  const scene = sceneWithTwoBoxes();
  const added = sweep(sweep(scene, p(-20, -20), p(150, 150)), p(280, -20), p(450, 150), true);
  assert.equal(added.selectedIds.length, 2, 'shift-sweep adds');
  const replaced = sweep(sweep(scene, p(-20, -20), p(150, 150)), p(280, -20), p(450, 150), false);
  assert.equal(replaced.selectedIds.join(), scene.elements[1].id, 'a plain sweep replaces');
});

test('a band never selects a label, and cannot start inside a shape', () => {
  let lbl = sceneWithTwoBoxes();
  const box = lbl.elements[0];
  lbl = sceneReducer(lbl, { type: 'BEGIN_CONTAINER_TEXT', containerId: box.id });
  lbl = sceneReducer(lbl, {
    type: 'COMMIT_TEXT',
    text: 'hi',
    lines: ['hi'],
    w: 40,
    h: 27,
    x: 30,
    y: 40,
    container: { id: box.id, h: 100 },
  });

  const enclosed = sweep(lbl, p(-20, -20), p(150, 150));
  assert.equal(enclosed.selectedIds.join(), box.id, 'enclosing the shape selects the shape');
  assert.ok(
    !enclosed.selectedIds.some((id) => lbl.elements.find((e) => e.id === id)?.kind === 'text'),
    'and never the label itself',
  );

  // pressing inside a shape grabs it, so the old "band around the label" case is
  // unreachable rather than merely fixed
  const inside = sceneReducer(lbl, { type: 'POINTER_DOWN', point: p(box.x + 12, box.y + 12) });
  assert.equal(inside.drag?.kind, 'move', 'pressing inside grabs the shape');
  assert.equal(inside.selectedIds.join(), box.id);
});

test('a multi-selection moves as one', () => {
  const scene = sceneWithTwoBoxes();
  const [boxA, boxB] = scene.elements;
  let group = sweep(scene, p(-20, -20), p(450, 150));
  group = sceneReducer(group, { type: 'POINTER_DOWN', point: p(0, 50) });
  group = sceneReducer(group, { type: 'POINTER_MOVE', point: p(0, 100) });
  group = sceneReducer(group, { type: 'POINTER_UP' });
  assert.equal(group.elements.find((e) => e.id === boxA.id).y, 50);
  assert.equal(group.elements.find((e) => e.id === boxB.id).y, 50);
});
