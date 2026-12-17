// Where dictated text goes. A recognizer sends a phrase many times while it is being spoken, each
// version replacing the last, then once more as final. Meanwhile the user can type.

export type Dictation = {
  // The live phrase in the text. Empty when nothing is being spoken.
  start: number;
  end: number;
  // Words of the live phrase that the user has since typed next to or into. They stay as they are,
  // and only the words after them are still taken from the recognizer.
  settledWords: number;
};

const words = (s: string) => s.split(/\s+/).filter(Boolean);

const KEEPS_CAPITAL =
  /^(I|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|April|June|July|August|September|October|November|December)\b/;

// A recognizer starts every phrase with a capital, also when the speaker only paused mid-sentence.
function continueSentence(before: string, phrase: string): string {
  const isMidSentence = /[\p{L}\p{N},;)'’"]$/u.test(before.replace(/[^\S\n]+$/, ''));
  const isPlainCapital = /^\p{Lu}(?![\p{L}\p{N}]*[\p{Lu}\p{N}])/u.test(phrase);
  if (!isMidSentence || !isPlainCapital || KEEPS_CAPITAL.test(phrase)) return phrase;
  return phrase[0].toLowerCase() + phrase.slice(1);
}

export function beginDictation(cursor: number): Dictation {
  return { start: cursor, end: cursor, settledWords: 0 };
}

/** An empty transcript never removes words; an empty final one settles what is there. */
export function applyTranscript(
  text: string,
  dictation: Dictation,
  transcript: string,
  isFinal: boolean,
): { text: string; dictation: Dictation } {
  let { start, end } = dictation;
  const phrase = continueSentence(
    text.slice(0, start),
    words(transcript).slice(dictation.settledWords).join(' '),
  );

  if (phrase) {
    // Spaces around the phrase are added once, outside of it, so later versions don't repeat them.
    const isNew = start === end;
    const before = isNew && /\S$/.test(text.slice(0, start)) ? ' ' : '';
    const after = isNew && /^[\p{L}\p{N}]/u.test(text.slice(end)) ? ' ' : '';
    text = text.slice(0, start) + before + phrase + after + text.slice(end);
    start += before.length;
    end = start + phrase.length;
  }

  return {
    text,
    dictation: isFinal ? beginDictation(end) : { ...dictation, start, end },
  };
}

/** Keeps the phrase's place when the text changes from `before` to `after` by other means. */
export function followEdit(before: string, after: string, dictation: Dictation): Dictation {
  if (before === after) return dictation;
  const { start, end, settledWords } = dictation;

  let from = 0;
  const shortest = Math.min(before.length, after.length);
  while (from < shortest && before[from] === after[from]) from++;
  let same = 0;
  while (
    same < shortest - from &&
    before[before.length - 1 - same] === after[after.length - 1 - same]
  ) {
    same++;
  }
  const editEnd = before.length - same;
  const newEditEnd = after.length - same;

  const shift = after.length - before.length;
  if (editEnd <= start) {
    return { start: start + shift, end: end + shift, settledWords };
  }
  if (from > end) return dictation;
  // Not just the end of the edit, which can be in the middle of a word.
  const next = Math.max(newEditEnd, end + shift);
  return {
    start: next,
    end: next,
    settledWords: settledWords + words(before.slice(start, end)).length,
  };
}
