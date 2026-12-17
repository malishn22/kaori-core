import assert from 'node:assert/strict';
import test from 'node:test';
import { applyTranscript, beginDictation, followEdit } from '../dist/index.js';

// An editor being dictated into: hear() is the recognizer, type() is the user.
function editor(text = '', cursor = text.length) {
  let dictation = beginDictation(cursor);
  return {
    hear(transcript, isFinal = false) {
      ({ text, dictation } = applyTranscript(text, dictation, transcript, isFinal));
      return text;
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
