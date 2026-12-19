// Translation's pure parts (ARCHITECTURE.md §14.6, PLAN.md P15.2): cutting text into pieces at
// line, sentence or word boundaries, and reading Google Translate's answer.
import { describe, expect, it } from 'vitest';
import { placeCard } from '../../../apps/desktop/src/main/translation-card';
import { CARD_MARGIN, CARD_WIDTH } from '../../../apps/desktop/src/main/translation-card-page';
import {
  parseGoogleAnswer,
  splitPieces,
  TranslationError,
  translationSettingsSchema,
} from '../../../apps/desktop/src/main/translate';

describe('splitPieces', () => {
  it('keeps short text whole', () => {
    expect(splitPieces('out of sight, out of mind', 1200)).toEqual(['out of sight, out of mind']);
    expect(splitPieces('', 1200)).toEqual([]);
  });

  it('gives the text back when joined, and no piece is longer than the limit', () => {
    const text = `${'A sentence of some length. '.repeat(30)}\n\n${'word '.repeat(200)}`;
    const pieces = splitPieces(text, 100);
    expect(pieces.join('')).toBe(text);
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(100);
  });

  it('prefers a line break, then a sentence end, then a space', () => {
    const line = `${'x'.repeat(60)}. ${'y'.repeat(10)}\n${'z'.repeat(60)}`;
    expect(splitPieces(line, 100)[0]).toBe(`${'x'.repeat(60)}. ${'y'.repeat(10)}\n`);

    const sentence = `${'a'.repeat(40)} ${'b'.repeat(20)}! ${'c'.repeat(30)} ${'d'.repeat(30)}`;
    expect(splitPieces(sentence, 100)[0]).toBe(`${'a'.repeat(40)} ${'b'.repeat(20)}! `);

    const quoted = `${'a'.repeat(60)}?" ${'b'.repeat(60)}`;
    expect(splitPieces(quoted, 100)[0]).toBe(`${'a'.repeat(60)}?" `);

    const words = `${'w'.repeat(70)} ${'v'.repeat(70)}`;
    expect(splitPieces(words, 100)[0]).toBe(`${'w'.repeat(70)} `);
  });

  it('ignores a boundary in the first half of a piece', () => {
    const text = `ab. ${'c'.repeat(200)}`;
    const pieces = splitPieces(text, 100);
    expect(pieces[0]).toHaveLength(100);
    expect(pieces.join('')).toBe(text);
  });

  it('never cuts a surrogate pair', () => {
    const text = `${'a'.repeat(99)}😀${'b'.repeat(50)}`;
    const pieces = splitPieces(text, 100);
    expect(pieces[0]).toBe('a'.repeat(99));
    expect(pieces[1]!.startsWith('😀')).toBe(true);
    expect(pieces.join('')).toBe(text);
  });
});

describe('parseGoogleAnswer', () => {
  it('joins the translated sentences and reads the detected language', () => {
    const answer = [
      [
        ['Dòng đầu tiên ở đây. ', 'First line here. ', null, null, 3],
        ['Câu thứ hai!\n\n', 'Second sentence!\n\n', null, null, 3],
        ['Đoạn mới.', 'New paragraph.', null, null, 3],
      ],
      null,
      'en',
    ];
    expect(parseGoogleAnswer(answer)).toEqual({
      text: 'Dòng đầu tiên ở đây. Câu thứ hai!\n\nĐoạn mới.',
      detected: 'en',
    });
  });

  it('leaves out a detected language that is not a language code', () => {
    expect(parseGoogleAnswer([[['xin chào', 'hello']], null, 42]).detected).toBeUndefined();
    expect(parseGoogleAnswer([[['xin chào', 'hello']], null, '<b>']).detected).toBeUndefined();
  });

  it('refuses answers it cannot read and empty translations', () => {
    for (const bad of [null, {}, [], ['text'], [[]], [[[null, 'hello']]], [[['  ', 'hello']]]]) {
      expect(() => parseGoogleAnswer(bad)).toThrow(TranslationError);
    }
  });
});

describe('translation settings', () => {
  it('accepts the offered languages and refuses others', () => {
    expect(
      translationSettingsSchema.safeParse({ enabled: true, from: 'auto', to: 'vi' }).success,
    ).toBe(true);
    expect(
      translationSettingsSchema.safeParse({ enabled: true, from: 'en', to: 'zh-TW' }).success,
    ).toBe(true);
    expect(
      translationSettingsSchema.safeParse({ enabled: true, from: 'auto', to: 'auto' }).success,
    ).toBe(false);
    expect(
      translationSettingsSchema.safeParse({ enabled: true, from: 'xx', to: 'vi' }).success,
    ).toBe(false);
  });
});

describe('placeCard (the web tab card)', () => {
  const area = { x: 0, y: 80, width: 1000, height: 600 };
  const width = CARD_WIDTH + 2 * CARD_MARGIN;

  it('sits under the selection, its card aligned with the left edge of the selection', () => {
    const selection = { x: 300, y: 200, width: 120, height: 20 };
    expect(placeCard(selection, area, 100, 1)).toEqual({
      x: 300 - CARD_MARGIN,
      y: 200 + 20 + 4 - CARD_MARGIN,
      width,
      height: 100,
    });
  });

  it('goes above a selection with no room below it', () => {
    const selection = { x: 300, y: 620, width: 120, height: 20 };
    const placed = placeCard(selection, area, 100, 1);
    expect(placed.y).toBe(620 - 4 - 100 + CARD_MARGIN);
    expect(placed.y + placed.height).toBeLessThanOrEqual(area.y + area.height);
  });

  it('stays inside the page sideways and never above it', () => {
    expect(placeCard({ x: 950, y: 200, width: 40, height: 20 }, area, 100, 1).x).toBe(1000 - width);
    expect(placeCard({ x: 2, y: 200, width: 40, height: 20 }, area, 100, 1).x).toBe(0);
    const tall = placeCard({ x: 300, y: 100, width: 40, height: 20 }, area, 700, 1);
    expect(tall.y).toBe(area.y);
  });

  it('follows the zoom of MyNote', () => {
    const placed = placeCard({ x: 300, y: 200, width: 120, height: 20 }, area, 100, 1.25);
    expect(placed.width).toBe(Math.round(width * 1.25));
    expect(placed.height).toBe(125);
  });
});
