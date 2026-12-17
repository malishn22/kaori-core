import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyTranscript,
  beginDictation,
  correctPhrase,
  followEdit,
  moveCursor,
  previewRanges,
} from '../dist/index.js';

// An editor being dictated into: hear() is the recognizer, type() is the user.
function editor(text = '', cursor = text.length) {
  let dictation = beginDictation(cursor);
  return {
    hear(transcript, isFinal = false, waitingId = undefined) {
      ({ text, dictation } = applyTranscript(text, dictation, transcript, isFinal, waitingId));
      return text;
    },
    correct(id, correction) {
      ({ text, dictation } = correctPhrase(text, dictation, id, correction));
      return text;
    },
    preview: () => previewRanges(dictation).map(({ start, end }) => text.slice(start, end)),
    tap(cursor) {
      dictation = moveCursor(text, dictation, cursor);
    },
    type(next) {
      dictation = followEdit(text, next, dictation);
      text = next;
    },
  };
}

test('each version of a phrase replaces the last', () => {
  const e = editor();
  e.hear('by');
  e.hear('buy milk');
  assert.equal(e.hear('Buy milk.', true), 'Buy milk.');
  assert.equal(e.hear('And eggs'), 'Buy milk. And eggs');
});

test('a restart without a final result keeps the phrase', () => {
  const e = editor();
  e.hear('buy milk');
  e.hear('', true);
  assert.equal(e.hear('and eggs'), 'buy milk and eggs');
});

test('an empty result removes nothing', () => {
  const e = editor();
  e.hear('buy milk');
  assert.equal(e.hear(' '), 'buy milk');
  assert.equal(e.hear('', true), 'buy milk');
});

test('spaces go around the phrase once', () => {
  const e = editor('callmum', 4);
  e.hear('my');
  assert.equal(e.hear('my dear', true), 'call my dear mum');
  assert.equal(editor('well.', 4).hear('then'), 'well then.');
  assert.equal(editor('one\n').hear('two'), 'one\ntwo');
});

test('typing before the phrase moves it', () => {
  const e = editor('list: ');
  e.hear('buy');
  e.type('shopping list: buy');
  assert.equal(e.hear('buy milk', true), 'shopping list: buy milk');
});

test('typing well after the phrase leaves it alone', () => {
  const e = editor('a\n\nend', 2);
  e.hear('buy');
  e.type('a\nbuy\nend!');
  assert.equal(e.hear('buy milk', true), 'a\nbuy milk\nend!');
});

test('typing right after a live phrase keeps the typing and repeats nothing', () => {
  const e = editor();
  e.hear('buy milk');
  e.type('buy milk (2)');
  assert.equal(e.hear('buy milk and'), 'buy milk (2) and');
  assert.equal(e.hear('buy milk and eggs', true), 'buy milk (2) and eggs');
  assert.equal(e.hear('please'), 'buy milk (2) and eggs please');
});

test('correcting a word of a live phrase keeps the correction', () => {
  const e = editor();
  e.hear('buy silk');
  e.type('buy milk');
  assert.equal(e.hear('buy silk'), 'buy milk');
  assert.equal(e.hear('buy silk and eggs', true), 'buy milk and eggs');
});

test('typing between phrases puts the next one after it', () => {
  const e = editor();
  e.hear('one', true);
  e.type('one two');
  assert.equal(e.hear('three'), 'one two three');
});

test('a phrase that goes on with a sentence loses its capital', () => {
  const e = editor();
  e.hear('I think we need to', true);
  assert.equal(e.hear('Start'), 'I think we need to start');
  e.hear('Start doing some stuff.', true);
  assert.equal(e.hear('Then rest.', true), 'I think we need to start doing some stuff. Then rest.');
});

test('capitals that belong there stay', () => {
  for (const phrase of ['I will', "I'm in", 'Monday', 'USA', 'McDonald', 'A54 phone']) {
    assert.equal(editor('so').hear(phrase), `so ${phrase}`);
  }
  assert.equal(editor('one\n').hear('Two'), 'one\nTwo');
  assert.equal(editor('[ ] ').hear('Buy milk'), '[ ] Buy milk');
  assert.equal(editor('- ').hear('Buy milk'), '- Buy milk');
  assert.equal(editor('so').hear('A lot'), 'so a lot');
});

test('only the live phrase is a preview, until it is final', () => {
  const e = editor('so');
  e.hear('one two');
  assert.deepEqual(e.preview(), ['one two']);
  e.hear('one two.', true);
  assert.deepEqual(e.preview(), []);
  e.hear('Three');
  assert.deepEqual(e.preview(), ['Three']);
  e.type('so one two. Three!');
  assert.deepEqual(e.preview(), []);
});

test('corrections arrive in any order, also while the next phrase is spoken', () => {
  const e = editor('', 0);
  e.hear('Buy silk.', true, 1);
  e.hear('And legs.', true, 2);
  e.hear('Then call');
  assert.deepEqual(e.preview(), ['Buy silk.', 'And legs.', 'Then call']);
  assert.equal(e.correct(2, 'And some eggs.'), 'Buy silk. And some eggs. Then call');
  assert.equal(e.correct(1, 'Buy milk.'), 'Buy milk. And some eggs. Then call');
  assert.deepEqual(e.preview(), ['Then call']);
  assert.equal(e.hear('Then call mum', true), 'Buy milk. And some eggs. Then call mum');
});

test('without a correction the phrase settles as it is', () => {
  const e = editor();
  e.hear('Buy silk.', true, 1);
  assert.equal(e.correct(1, null), 'Buy silk.');
  assert.deepEqual(e.preview(), []);
  assert.equal(e.correct(1, 'Buy milk.'), 'Buy silk.');
});

test('a correction never undoes what was typed', () => {
  const typedInto = editor();
  typedInto.hear('Buy silk.', true, 1);
  typedInto.type('Buy red silk.');
  assert.equal(typedInto.correct(1, 'Buy milk.'), 'Buy red silk.');

  const typedWhileLive = editor();
  typedWhileLive.hear('buy silk');
  typedWhileLive.type('buy silk (2)');
  typedWhileLive.hear('buy silk today', true, 1);
  assert.equal(typedWhileLive.correct(1, 'Buy milk today.'), 'buy silk (2) today');

  const typedElsewhere = editor('list: ');
  typedElsewhere.hear('Buy silk.', true, 1);
  typedElsewhere.type('My list: Buy silk.');
  assert.equal(typedElsewhere.correct(1, 'Buy milk.'), 'My list: Buy milk.');
});

test('a correction goes on with the sentence too', () => {
  const e = editor('I need to', 9);
  e.hear('By milk', true, 1);
  assert.equal(e.correct(1, 'Buy milk'), 'I need to buy milk');
});

test('moving the cursor sends the next words there', () => {
  const e = editor();
  e.hear('I went home.', true);
  e.tap(6);
  assert.equal(e.hear('Back'), 'I went back home.');
});

test('moving the cursor mid-phrase leaves what was said and repeats nothing', () => {
  const e = editor('start end.', 10);
  e.hear('one two');
  e.tap(5);
  assert.equal(e.hear('one two three'), 'start three end. one two');
});
