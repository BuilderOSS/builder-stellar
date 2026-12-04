import { describe, expect, it } from 'vitest';

import { canSend, type FlagMark, messageOf, renumber, toFeedbackMark } from './marks';

const mark = (over: Partial<FlagMark> = {}): FlagMark => ({
  id: 'a',
  n: 1,
  comment: '',
  element: 'button "Vote"',
  elementPath: 'main > button',
  boundingBox: { x: 1, y: 2, width: 3, height: 4 },
  x: 10,
  y: 20,
  fixed: false,
  ...over
});

describe('Flag it marks', () => {
  it('numbers marks from 1 again after one is removed', () => {
    const marks = renumber([mark({ id: 'a' }), mark({ id: 'b' }), mark({ id: 'c' })]);
    expect(renumber(marks.filter((m) => m.id !== 'b')).map((m) => [m.id, m.n])).toEqual([
      ['a', 1],
      ['c', 2]
    ]);
  });

  it('needs words: the message, or a note on a mark', () => {
    expect(canSend('  ', [mark()])).toBe(false);
    expect(canSend('Broken', [])).toBe(true);
    expect(canSend('', [mark({ comment: 'This one' })])).toBe(true);
  });

  it('sends the message, or else the notes on the marks', () => {
    expect(messageOf('Broken', [mark({ comment: 'x' })])).toBe('Broken');
    expect(
      messageOf('', [mark({ n: 1, comment: ' Too small ' }), mark({ n: 2 }), mark({ n: 3, comment: 'Wrong' })])
    ).toBe('1. Too small\n3. Wrong');
  });

  it('keeps pin coordinates out of the report and cuts long fields', () => {
    const sent = toFeedbackMark(mark({ comment: 'x'.repeat(3000), nearbyText: 'y'.repeat(1200) }));
    expect(sent).not.toHaveProperty('x');
    expect(sent).not.toHaveProperty('fixed');
    expect(sent.comment).toHaveLength(2000);
    expect(sent.nearbyText).toHaveLength(1000);
  });
});
