import {
  blockSearchText,
  foldAccents,
  foldForSearch,
  ftsQuery,
  hiddenSearchTerms,
  matchSearch,
  matchText,
  parseSearchQuery,
  searchSnippet,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const words = (query: string) => parseSearchQuery(query);
const matches = (text: string, query: string) => matchText(text.normalize('NFC'), words(query));
/** The matched parts of a text, for readable expectations. */
const marked = (text: string, query: string) =>
  (matches(text, query) ?? []).map(([s, e]) => text.normalize('NFC').slice(s, e));

describe('query words (§6.9)', () => {
  it('splits on anything but letters and digits, lowercases, and keeps the order typed', () => {
    expect(words('  Dự-án, MỚI!  2026 ')).toEqual([
      { text: 'dự', folded: 'du', exact: true },
      { text: 'án', folded: 'an', exact: true },
      { text: 'mới', folded: 'moi', exact: true },
      { text: '2026', folded: '2026', exact: false },
    ]);
  });

  it('treats đ as an accented letter and decomposed input like composed input', () => {
    expect(words('Đi')).toEqual([{ text: 'đi', folded: 'di', exact: true }]);
    expect(words('Việt')).toEqual([{ text: 'việt', folded: 'viet', exact: true }]);
  });

  it('drops repeats, empty queries and lone marks', () => {
    expect(words('note note Note')).toHaveLength(1);
    expect(words('  ,;  ')).toEqual([]);
    expect(words('́')).toEqual([]);
  });

  it('asks FTS5 for every word as a prefix, all required, without accents', () => {
    expect(ftsQuery(words('Dự án "x" OR y*'))).toBe('"du"* "an"* "x"* "or"* "y"*');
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

  it('matches accents exactly for a word typed with them, whatever the case', () => {
    expect(matches('Bạn bè', 'bạn')).not.toBeNull();
    expect(matches('BẠN BÈ', 'bạn')).not.toBeNull();
    expect(matches('Bán hàng', 'bạn')).toBeNull();
    expect(matches('ban hàng', 'bán')).toBeNull();
    expect(matches('di chơi', 'đi')).toBeNull();
    expect(matches('Đi chơi', 'đi')).not.toBeNull();
    // A partly accented word is still exact: "viêt" is not "việt".
    expect(matches('Tiếng Việt', 'viêt')).toBeNull();
    expect(marked('Tiếng Việt', 'việ')).toEqual(['Việ']);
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
