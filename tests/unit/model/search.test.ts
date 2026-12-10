import {
  blockSearchText,
  exactSpellings,
  foldAccents,
  foldForSearch,
  ftsQuery,
  hiddenSearchTerms,
  matchSearch,
  matchText,
  parseSearchQuery,
  sameLetter,
  searchIndexFor,
  searchSnippet,
  textLetters,
  type MatchOptions,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const words = (query: string) => parseSearchQuery(query);
/** A query word without its letters, for readable expectations. */
const plainWords = (query: string) =>
  words(query).map(({ text, folded, exact }) => ({ text, folded, exact }));
const matches = (text: string, query: string) => matchText(text.normalize('NFC'), words(query));
/** The matched parts of a text, for readable expectations. */
const marked = (text: string, query: string) =>
  (matches(text, query) ?? []).map(([s, e]) => text.normalize('NFC').slice(s, e));

describe('query words (§6.9)', () => {
  it('splits on anything but letters and digits, lowercases, and keeps the order typed', () => {
    expect(plainWords('  Dự-án, MỚI!  2026 ')).toEqual([
      { text: 'dự', folded: 'du', exact: true },
      { text: 'án', folded: 'an', exact: true },
      { text: 'mới', folded: 'moi', exact: true },
      { text: '2026', folded: '2026', exact: false },
    ]);
  });

  it('treats đ as an accented letter and decomposed input like composed input', () => {
    expect(plainWords('Đi')).toEqual([{ text: 'đi', folded: 'di', exact: true }]);
    expect(plainWords('Việt')).toEqual([{ text: 'việt', folded: 'viet', exact: true }]);
  });

  it('drops repeats, empty queries and lone marks', () => {
    // Repeats as typed; another case is another word (it matters with Match case).
    expect(words('note note Note')).toHaveLength(2);
    expect(words('  ,;  ')).toEqual([]);
    expect(words('́')).toEqual([]);
  });

  it('asks FTS5 for every word as a prefix, all required, without accents', () => {
    expect(ftsQuery(words('Dự án "x" OR y*'))).toBe('"du"* AND "an"* AND "x"* AND "or"* AND "y"*');
    expect(ftsQuery([])).toBe('');
  });

  it('folds accents and đ the way the index does', () => {
    expect(foldAccents('Tiếng Việt Đà Nẵng')).toBe('tieng viet da nang');
    expect(foldForSearch('Đà Nẵng')).toBe('Dà Nẵng');
    expect(foldForSearch('Việt')).toBe('Việt');
  });
});

describe('matching rules (§6.9)', () => {
  it('needs every word to start a word of the text', () => {
    expect(marked('Ghi chú cuộc họp', 'ghi họp')).toEqual(['Ghi', 'họp']);
    expect(marked('Ghi chú cuộc họp', 'chú hop')).toEqual(['chú', 'họp']);
    expect(matches('Ghi chú cuộc họp', 'ghi tuần')).toBeNull();
    expect(matches('Ghi chú', 'hi')).toBeNull(); // inside a word
    expect(marked('Ghi chú', 'gh')).toEqual(['Gh']);
  });

  it('matches any accents for a word typed without them', () => {
    for (const text of ['Tiếng Việt', 'tieng viet', 'TIẾNG VIỆT', 'Tiềng Viết']) {
      expect(matches(text, 'tieng viet'), text).not.toBeNull();
    }
    expect(marked('Đà Nẵng', 'da nang')).toEqual(['Đà', 'Nẵng']);
    expect(marked('đường đi', 'duong')).toEqual(['đường']);
  });

  it('needs the marks typed, whatever the case, and leaves the others free (P13.5b)', () => {
    expect(matches('Bạn bè', 'bạn')).not.toBeNull();
    expect(matches('BẠN BÈ', 'bạn')).not.toBeNull();
    expect(matches('Bán hàng', 'bạn')).toBeNull();
    expect(matches('ban hàng', 'bán')).toBeNull();
    expect(matches('di chơi', 'đi')).toBeNull();
    expect(matches('Đi chơi', 'đi')).not.toBeNull();
    // A partly accented word finds the words that carry those marks.
    expect(marked('Tiếng Việt', 'viêt')).toEqual(['Việt']);
    expect(marked('Tiếng Việt', 'việ')).toEqual(['Việ']);
    expect(matches('Tiếng Viet', 'viêt')).toBeNull();
  });

  it("follows the accent rule letter by letter (the user's examples)", () => {
    const text = 'the thế thể thề thê thé then';
    expect(marked(text, 'the')).toEqual(['the', 'thế', 'thể', 'thề', 'thê', 'thé', 'the']);
    expect(marked(text, 'thê')).toEqual(['thế', 'thể', 'thề', 'thê']);
    expect(marked(text, 'thế')).toEqual(['thế']);
    // Acute alone: thé, and thế, which carries it too.
    expect(marked(text, 'thé')).toEqual(['thế', 'thé']);
    expect(marked('Đường dài', 'd')).toEqual(['Đ', 'd']);
    expect(marked('Đường dài', 'đ')).toEqual(['Đ']);
  });

  it('mixes exact and accent-free words in one query', () => {
    expect(marked('Kế hoạch bán hàng quý 3', 'bán hang quy')).toEqual(['bán', 'hàng', 'quý']);
    expect(matches('Kế hoạch ban hàng quý 3', 'bán hang')).toBeNull();
  });

  it('finds words in decomposed text and in other scripts', () => {
    expect(matches('Tiếng Việt', 'tiếng việt')).not.toBeNull();
    expect(marked('Café crème', 'creme')).toEqual(['crème']);
    expect(marked('東京 2026', '2026')).toEqual(['2026']);
  });

  it('scores whole words above prefixes and short texts above long ones', () => {
    const w = words('họp');
    const whole = matchSearch('Lịch họp', w)!.score;
    const prefix = matchSearch('Lịch họpx', w)!.score;
    const long = matchSearch(`Lịch họp ${'chi tiết '.repeat(80)}`, w)!.score;
    expect(whole).toBeGreaterThan(prefix);
    expect(whole).toBeGreaterThan(long);
    expect(matchSearch('Lịch', w)).toBeNull();
  });
});

describe('snippets', () => {
  it('keeps short text whole with its matches', () => {
    expect(searchSnippet('Ghi  chú\nhôm nay', words('chu'))).toEqual({
      text: 'Ghi chú hôm nay',
      ranges: [[4, 7]],
    });
  });

  it('cuts long text around the first match at word boundaries', () => {
    const text = `${'mở đầu '.repeat(40)}điểm chính ở đây ${'phần sau '.repeat(40)}`;
    const snippet = searchSnippet(text, words('điểm'), 80);
    expect(snippet.text.startsWith('…')).toBe(true);
    expect(snippet.text.endsWith('…')).toBe(true);
    expect(snippet.text.length).toBeLessThanOrEqual(82);
    const [[start, end]] = snippet.ranges as [[number, number]];
    expect(snippet.text.slice(start, end)).toBe('điểm');
    expect(snippet.text).not.toMatch(/…\S*đ…/); // not cut inside a word
  });
});

describe('hidden search terms (PLAN.md P12.1)', () => {
  const mention = (url: string, title = 'Tiêu đề') => ({ type: 'webMention', url, title });

  it("collects web mentions' addresses from any content, once each, in order", () => {
    const content = [
      { type: 'text', text: 'Xem ', styles: {} },
      mention('https://a.example/1'),
      mention('https://b.example/2'),
      mention('https://a.example/1'),
    ];
    expect(hiddenSearchTerms(content)).toEqual(['https://a.example/1', 'https://b.example/2']);
    // Table cells keep rich text deeper down.
    expect(hiddenSearchTerms({ rows: [{ cells: [[mention('https://c.example/')]] }] })).toEqual([
      'https://c.example/',
    ]);
    expect(hiddenSearchTerms(null)).toEqual([]);
    expect(hiddenSearchTerms([{ type: 'link', href: 'https://d.example/', content: [] }])).toEqual(
      [],
    );
  });

  it('puts them after the folded text, on lines of their own', () => {
    expect(blockSearchText('Đọc bài', [mention('https://a.example/x')])).toBe(
      `${foldForSearch('Đọc bài')}\nhttps://a.example/x`,
    );
    expect(blockSearchText('Đọc bài', [{ type: 'text', text: 'Đọc bài', styles: {} }])).toBe(
      foldForSearch('Đọc bài'),
    );
  });
});

describe('match options (P13.5b)', () => {
  const markedWith = (text: string, query: string, options: MatchOptions) =>
    (matchText(text.normalize('NFC'), words(query), options) ?? []).map(([s, e]) =>
      text.normalize('NFC').slice(s, e),
    );

  it('matches case', () => {
    expect(markedWith('Apple apple APPLE', 'Apple', { matchCase: true })).toEqual(['Apple']);
    expect(markedWith('Apple apple APPLE', 'apple', {})).toEqual(['Apple', 'apple', 'APPLE']);
    // Case and accents are separate.
    expect(markedWith('Việt việt viet', 'việt', { matchCase: true })).toEqual(['việt']);
    expect(markedWith('Việt việt viet', 'viet', { matchCase: true })).toEqual(['việt', 'viet']);
  });

  it('matches whole words', () => {
    expect(markedWith('họp họpx cuộc họp', 'họp', { wholeWord: true })).toEqual(['họp', 'họp']);
    expect(matchText('Ghi chú', words('gh'), { wholeWord: true })).toBeNull();
    expect(markedWith('thế giới', 'the', { wholeWord: true })).toEqual(['thế']);
  });

  it('matches every accent, none included', () => {
    const text = 'con còn cơn cón Con';
    expect(markedWith(text, 'con', { matchAccents: true })).toEqual(['con', 'Con']);
    expect(markedWith(text, 'còn', { matchAccents: true })).toEqual(['còn']);
    expect(markedWith('thế thê', 'thê', { matchAccents: true })).toEqual(['thê']);
    expect(markedWith('di đi', 'd', { matchAccents: true })).toEqual(['d']);
    expect(markedWith(text, 'con', { matchAccents: true, matchCase: true })).toEqual(['con']);
    expect(markedWith('con còn connect', 'con', { matchAccents: true, wholeWord: true })).toEqual([
      'con',
    ]);
  });

  it('compares letters by base and marks, decomposed or not', () => {
    const [precomposed] = textLetters('ế');
    const [typed] = textLetters('e\u0302');
    expect(sameLetter(precomposed!, typed!)).toBe(true);
    expect(sameLetter(typed!, precomposed!)).toBe(false);
    expect(sameLetter(precomposed!, typed!, { matchAccents: true })).toBe(false);
    expect(textLetters('Vie\u0302\u0323t').map((l) => [l.start, l.end])).toEqual([
      [0, 1],
      [1, 2],
      [2, 5],
      [5, 6],
    ]);
  });
});

describe('which index answers (P13.5b)', () => {
  it('spells a partly accented word out for the index that keeps accents', () => {
    const spellings = (word: string, options: MatchOptions = {}) =>
      exactSpellings(words(word)[0]!, options);
    expect(spellings('thế')).toEqual(['thế']);
    expect(new Set(spellings('thê'))).toEqual(new Set(['thê', 'thề', 'thế', 'thể', 'thễ', 'thệ']));
    // A tone already typed: only the marks that change a letter are left (one tone a syllable).
    expect(new Set(spellings('thé'))).toEqual(new Set(['thé', 'thế']));
    expect(new Set(spellings('bán'))).toEqual(new Set(['bán', 'bắn', 'bấn']));
    // đ is d in that index, so d needs no spelling of its own.
    expect(spellings('dừ')).toEqual(['dừ']);
    // Only the stroke: d in that index, with any tone on i.
    expect(new Set(spellings('Đi'))).toEqual(new Set(['di', 'dì', 'dí', 'dỉ', 'dĩ', 'dị']));
    // Typed without marks, or with a mark Vietnamese does not use: the folded index.
    expect(spellings('the')).toBeNull();
    expect(spellings('naïve')).toBeNull();
    // Match accents: as typed.
    expect(spellings('con', { matchAccents: true })).toEqual(['con']);
    expect(spellings('Đi', { matchAccents: true })).toEqual(['di']);
  });

  it('uses the accented index only when it misses nothing', () => {
    expect(searchIndexFor(words('thế giới'))).toBe('exact');
    expect(searchIndexFor(words('thế gioi'))).toBe('folded');
    expect(searchIndexFor(words('thê'))).toBe('exact');
    expect(ftsQuery(words('thé xe'), true)).toBe('("thé"* OR "thế"*) AND "xe"*');
    expect(searchIndexFor(words('con'), { matchAccents: true })).toBe('exact');
    expect(searchIndexFor([], { matchAccents: true })).toBe('folded');
  });

  it('asks FTS5 for whole tokens with Match whole word', () => {
    expect(ftsQuery(words('Dự án'), false, { wholeWord: true })).toBe('"du" AND "an"');
    expect(ftsQuery(words('Đi xa'), true, { matchAccents: true })).toBe('"di"* AND "xa"*');
  });
});

describe('the quick check rejects nothing the rules accept (P13.5b)', () => {
  /** The rules spelt out letter by letter, without matchSearch's quick check. */
  function reference(text: string, query: string, options: MatchOptions): boolean {
    const tokens = [...text.normalize('NFC').matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((t) =>
      textLetters(t[0]),
    );
    return words(query).every((word) =>
      tokens.some(
        (token) =>
          word.letters.length <= token.length &&
          (!options.wholeWord || word.letters.length === token.length) &&
          word.letters.every((letter, i) => sameLetter(token[i]!, letter, options)),
      ),
    );
  }

  it('agrees with the rules for every toggle', () => {
    const texts = [
      'Thế giới THỂ thao thề the',
      'Đường dài đi DI dừ dư',
      'con còn Cơn CÓN connect',
      'Tiếng Việt viet VIỆT',
      'Việt x̂ naïve café',
      '東京 2026 ghi-chú',
    ];
    const queries = [
      'the',
      'thê',
      'thế',
      'THỂ',
      'd',
      'đ',
      'dừ',
      'con',
      'Còn',
      'viêt',
      'việt',
      'x̂',
      'naive',
      'café',
      '東京',
      '2026 ghi',
      'chú',
      'cafe',
    ];
    for (const matchCase of [false, true]) {
      for (const wholeWord of [false, true]) {
        for (const matchAccents of [false, true]) {
          const options = { matchCase, wholeWord, matchAccents };
          for (const text of texts) {
            for (const query of queries) {
              const nfc = text.normalize('NFC');
              expect(
                matchSearch(nfc, words(query), options) !== null,
                `${query} in ${text} ${JSON.stringify(options)}`,
              ).toBe(reference(text, query, options));
            }
          }
        }
      }
    }
  });
});
