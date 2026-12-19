import { describe, expect, it } from 'vitest';
import { validateRequest } from '../../../apps/desktop/src/main/bridge-validation';

describe('bridge request validation', () => {
  it('accepts a known operation with a valid payload', () => {
    expect(validateRequest('ping', {})).toEqual({ ok: true, value: { op: 'ping', payload: {} } });
  });

  it('refuses unknown operations, including inherited property names', () => {
    for (const op of ['nope', 'toString', '__proto__', 42, null]) {
      expect(validateRequest(op, {})).toMatchObject({
        ok: false,
        error: { code: 'invalid-request' },
      });
    }
  });

  it('refuses payloads that do not match the schema', () => {
    expect(validateRequest('ping', { extra: true })).toMatchObject({ ok: false });
    expect(validateRequest('ping', 'text')).toMatchObject({ ok: false });
    expect(validateRequest('ping', undefined)).toMatchObject({ ok: false });
  });

  it('sets up a Journal week only from a Monday', () => {
    expect(validateRequest('journal.setUpWeek', { weekStart: '2026-12-14' })).toMatchObject({
      ok: true,
    });
    for (const weekStart of ['2026-12-15', '2026-02-30', '14/12/2026', 20261214]) {
      expect(validateRequest('journal.setUpWeek', { weekStart })).toMatchObject({ ok: false });
    }
  });

  it("takes a week's title and a Journal tab's week", () => {
    const id = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    expect(validateRequest('journal.setWeekTitle', { id, title: 'Recital' })).toMatchObject({
      ok: true,
    });
    expect(validateRequest('journal.setWeekTitle', { id, title: '' })).toMatchObject({ ok: true });
    for (const payload of [{ id: 'x', title: 'a' }, { id }, { id, title: 'a'.repeat(2_001) }]) {
      expect(validateRequest('journal.setWeekTitle', payload)).toMatchObject({ ok: false });
    }
    const session = (journalWeek: unknown) => ({
      workspaceId: id,
      session: {
        tabs: [{ id, back: [], current: { main: id, journalWeek }, forward: [] }],
        activeTabId: id,
        peekWidth: 520,
      },
    });
    expect(validateRequest('uiState.save', session('2026-12-14'))).toMatchObject({ ok: true });
    expect(validateRequest('uiState.save', session('2026-12-15'))).toMatchObject({ ok: false });
  });

  it('takes the Edited pages reads and switch (P14.5)', () => {
    const pageId = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    const ok = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: true });
    const refused = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: false });
    ok('journal.editedPages', { from: '2026-12-14', to: '2026-12-20' });
    refused('journal.editedPages', { from: '2026-13-01', to: '2026-12-20' });
    refused('journal.editedPages', { from: '2026-12-14' });
    ok('history.dayChanges', { pageId, day: '2026-12-15' });
    refused('history.dayChanges', { pageId: 'x', day: '2026-12-15' });
    refused('history.dayChanges', { pageId, day: 'today' });
    ok('editedPages.get', {});
    ok('editedPages.set', { on: true });
    refused('editedPages.set', { on: 'yes' });
  });

  it('takes topic operations and a page’s topics (P14.6)', () => {
    const id = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    const other = '1c9f6e8d-4a5b-4c8f-8d2e-3b7f9a1c2d4e';
    const ok = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: true });
    const refused = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: false });
    ok('topics.list', {});
    ok('topics.create', { name: 'Piano', parentId: id, color: 'purple' });
    ok('topics.create', { id, name: 'Music' });
    refused('topics.create', { name: '' });
    refused('topics.create', { name: 'Music', color: 'teal' });
    refused('topics.create', { name: 'x'.repeat(201) });
    ok('topics.update', { id, name: 'Music theory' });
    ok('topics.update', { id, color: 'green' });
    refused('topics.update', { id: 'x', name: 'Music' });
    ok('topics.move', { id, parentId: null });
    ok('topics.move', { id, parentId: other, before: other });
    refused('topics.move', { id });
    ok('topics.delete', { id, children: 'lift' });
    ok('topics.delete', { id, children: 'delete' });
    refused('topics.delete', { id, children: 'keep' });
    ok('pages.update', { id, topics: [other] });
    ok('pages.update', { id, topics: [] });
    refused('pages.update', { id, topics: ['music'] });
    refused('pages.update', { id, topics: Array.from({ length: 51 }, () => other) });
  });

  it('takes the read-only views’ requests and a Journal tab’s mode (P14.7)', () => {
    const id = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    const ok = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: true });
    const refused = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: false });
    ok('journal.month', { month: '2026-12' });
    refused('journal.month', { month: '2026-13' });
    refused('journal.month', { month: '2026-1' });
    ok('journal.year', { year: 2026 });
    refused('journal.year', { year: 2026.5 });
    refused('journal.year', { year: 99 });
    const view = { topicId: id, subTopics: true, sources: ['journal', 'pages'] };
    ok('topics.view', view);
    ok('topics.view', { ...view, from: '2026-01-01', to: '2026-12-31', before: '2026-12-14' });
    ok('topics.view', { ...view, weeks: 52 });
    refused('topics.view', { ...view, weeks: 53 });
    refused('topics.view', { ...view, sources: ['web'] });
    refused('topics.view', { ...view, before: '2026-12-15' });
    refused('topics.view', { ...view, topicId: 'music' });

    const session = (journal: unknown) => ({
      workspaceId: id,
      session: {
        tabs: [{ id, back: [], current: { main: id, journal }, forward: [] }],
        activeTabId: id,
        peekWidth: 520,
      },
    });
    ok('uiState.save', session({ kind: 'month', month: '2026-12' }));
    ok('uiState.save', session({ kind: 'year', year: 2026 }));
    ok('uiState.save', session({ kind: 'topic', topicId: id }));
    ok(
      'uiState.save',
      session({ kind: 'topic', topicId: id, only: true, range: '12m', hide: ['mentions'] }),
    );
    refused('uiState.save', session({ kind: 'week' }));
    refused('uiState.save', session({ kind: 'topic', topicId: id, range: 'forever' }));
    refused('uiState.save', session({ kind: 'month', month: '2026-12', extra: 1 }));
  });

  it("takes a page's layout: a width of 30–100 % and an alignment, or null", () => {
    const id = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    for (const layout of [
      { width: 30 },
      { width: 100, align: 'right' },
      { align: 'center' },
      null,
    ]) {
      expect(validateRequest('pages.update', { id, layout })).toMatchObject({ ok: true });
    }
    for (const layout of [
      { width: 29 },
      { width: 101 },
      { width: 50.5 },
      { align: 'top' },
      { width: 50, extra: 1 },
      'wide',
    ]) {
      expect(validateRequest('pages.update', { id, layout })).toMatchObject({ ok: false });
    }
  });

  it('caps clipboard text at 1,000,000 characters', () => {
    expect(validateRequest('clipboard.writeText', { text: 'const a = 1;' })).toMatchObject({
      ok: true,
    });
    expect(validateRequest('clipboard.writeText', { text: 'x'.repeat(1_000_001) })).toMatchObject({
      ok: false,
    });
    expect(validateRequest('clipboard.writeText', { text: 1 })).toMatchObject({ ok: false });
  });

  it('takes only zoom steps for the zoom of note pages, and zoom commands for web tabs', () => {
    expect(validateRequest('pageZoom.set', { zoom: 1.25 })).toMatchObject({ ok: true });
    expect(validateRequest('pageZoom.set', { zoom: 2 / 3 })).toMatchObject({ ok: true });
    for (const zoom of [1.2, 0, -1, 50, Number.NaN, '1.5']) {
      expect(validateRequest('pageZoom.set', { zoom })).toMatchObject({ ok: false });
    }
    const tabId = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    expect(validateRequest('web.command', { tabId, command: 'zoomIn' })).toMatchObject({
      ok: true,
    });
    expect(validateRequest('web.command', { tabId, command: 'zoom' })).toMatchObject({ ok: false });
  });

  it('checks find in a web tab (PLAN.md P13.5)', () => {
    const tabId = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    const find = { tabId, text: 'hai', forward: true, next: false, matchCase: false };
    expect(validateRequest('web.find', find)).toMatchObject({ ok: true });
    for (const bad of [
      { ...find, text: '' },
      { ...find, text: 'x'.repeat(257) },
      { ...find, forward: 'yes' },
      { ...find, tabId: 'not an id' },
      { ...find, extra: 1 },
    ]) {
      expect(validateRequest('web.find', bad)).toMatchObject({ ok: false });
    }
    expect(validateRequest('web.stopFind', { tabId, keep: true })).toMatchObject({ ok: true });
    expect(validateRequest('web.stopFind', { tabId })).toMatchObject({ ok: false });
  });

  it('checks the toggles of find and search (PLAN.md P13.5b)', () => {
    const options = { matchCase: true, wholeWord: false, matchAccents: true };
    expect(validateRequest('findOptions.set', { options })).toMatchObject({ ok: true });
    expect(validateRequest('search.query', { query: 'a', options })).toMatchObject({ ok: true });
    for (const bad of [
      { matchCase: true },
      { ...options, extra: true },
      { ...options, wholeWord: 1 },
    ]) {
      expect(validateRequest('findOptions.set', { options: bad })).toMatchObject({ ok: false });
      expect(validateRequest('search.query', { query: 'a', options: bad })).toMatchObject({
        ok: false,
      });
    }
  });

  it('checks spellcheck settings, words and editing commands (PLAN.md P13.6)', () => {
    expect(validateRequest('spellcheck.get', {})).toMatchObject({ ok: true });
    expect(validateRequest('spellcheck.set', { enabled: false })).toMatchObject({ ok: true });
    expect(
      validateRequest('spellcheck.set', { languages: ['en-US', 'vi', 'en-GB-oxendict'] }),
    ).toMatchObject({ ok: true });
    for (const bad of [
      { languages: [] },
      { languages: ['../../x'] },
      { languages: ['EN'] },
      { languages: Array.from({ length: 9 }, () => 'en') },
      { enabled: 'yes' },
      { extra: true },
    ]) {
      expect(validateRequest('spellcheck.set', bad)).toMatchObject({ ok: false });
    }
    expect(validateRequest('spellcheck.addWord', { word: 'MyNote' })).toMatchObject({ ok: true });
    expect(validateRequest('spellcheck.removeWord', { word: 'thế' })).toMatchObject({ ok: true });
    for (const word of ['', 'two words', 'line\nbreak', 'x'.repeat(101)]) {
      expect(validateRequest('spellcheck.addWord', { word })).toMatchObject({ ok: false });
    }
    expect(validateRequest('spellcheck.replace', { word: 'hệ ló' })).toMatchObject({ ok: true });
    expect(validateRequest('spellcheck.replace', { word: 'a\nb' })).toMatchObject({ ok: false });
    for (const command of ['cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll']) {
      expect(validateRequest('edit.run', { command })).toMatchObject({ ok: true });
    }
    for (const command of ['undo', 'replaceMisspelling', 'delete']) {
      expect(validateRequest('edit.run', { command })).toMatchObject({ ok: false });
    }
  });

  it('takes a Journal conversion’s preview and its reviewed choices (P14.8)', () => {
    const id = '0b8f5e7c-3f4a-4b7e-9c1d-2a6e8f0b1c3d';
    const hash = 'a'.repeat(64);
    const ok = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: true });
    const refused = (op: Parameters<typeof validateRequest>[0], payload: unknown) =>
      expect(validateRequest(op, payload)).toMatchObject({ ok: false });
    const choices = { weekStarts: { [id]: '2026-01-05' }, intoDay: { [id]: '2025-12-30' } };
    ok('journal.convertPreview', { rootId: id, today: '2026-12-16' });
    ok('journal.convertPreview', { rootId: id, today: '2026-12-16', choices });
    ok('journal.convert', { rootId: id, today: '2026-12-16', choices, sourceHash: hash });
    refused('journal.convertPreview', { rootId: 'journal', today: '2026-12-16' });
    refused('journal.convertPreview', { rootId: id, today: '2026-02-30' });
    // A week starts on a Monday; a day is a real date; nothing else is a choice.
    refused('journal.convertPreview', {
      rootId: id,
      today: '2026-12-16',
      choices: { weekStarts: { [id]: '2026-01-06' } },
    });
    refused('journal.convertPreview', {
      rootId: id,
      today: '2026-12-16',
      choices: { intoDay: { [id]: 'tomorrow' } },
    });
    refused('journal.convertPreview', { rootId: id, today: '2026-12-16', choices: { all: true } });
    refused('journal.convert', { rootId: id, today: '2026-12-16' });
    refused('journal.convert', { rootId: id, today: '2026-12-16', sourceHash: 'abc' });
  });

  it('takes collecting and a term’s meaning within their limits (P15.5)', () => {
    const blockId = '11111111-1111-4111-8111-111111111111';
    const pageId = '22222222-2222-4222-8222-222222222222';
    const collect = {
      phrase: 'work out',
      sentence: 'I work out daily.',
      start: 2,
      end: 10,
      blockId,
      pageId,
    };
    expect(validateRequest('terms.collect', collect)).toMatchObject({ ok: true });
    for (const bad of [
      { ...collect, start: 10, end: 2 },
      { ...collect, end: 99 },
      { ...collect, phrase: 'x'.repeat(201) },
      { ...collect, sentence: 'x'.repeat(2_001), end: 10 },
      { ...collect, extra: true },
    ]) {
      expect(validateRequest('terms.collect', bad)).toMatchObject({ ok: false });
    }
    expect(validateRequest('terms.update', { id: blockId, meaning: '' })).toMatchObject({
      ok: true,
    });
    expect(
      validateRequest('terms.update', { id: blockId, meaning: 'x'.repeat(501) }),
    ).toMatchObject({ ok: false });
    expect(
      validateRequest('terms.update', { id: blockId, phrase: 'wind down', status: 'known' }),
    ).toMatchObject({ ok: true });
    for (const bad of [
      { id: blockId, phrase: '' },
      { id: blockId, phrase: 'x'.repeat(201) },
      { id: blockId, status: 'forgotten' },
      { id: blockId, meaning: 'x', extra: 1 },
    ]) {
      expect(validateRequest('terms.update', bad)).toMatchObject({ ok: false });
    }
  });

  it('checks the chip row, term view and chip menu payloads', () => {
    const blockId = '11111111-1111-4111-8111-111111111111';
    const pageId = '22222222-2222-4222-8222-222222222222';
    expect(validateRequest('terms.forPage', { pageId })).toMatchObject({ ok: true });
    expect(validateRequest('terms.forPage', { pageId: 'x' })).toMatchObject({ ok: false });
    expect(validateRequest('terms.get', { id: blockId })).toMatchObject({ ok: true });
    expect(validateRequest('terms.removeFromPage', { id: blockId, pageId })).toMatchObject({
      ok: true,
    });
    expect(validateRequest('terms.removeFromPage', { id: blockId })).toMatchObject({ ok: false });
    expect(validateRequest('terms.delete', { id: blockId })).toMatchObject({ ok: true });
    expect(validateRequest('terms.restore', { id: blockId, all: true })).toMatchObject({
      ok: false,
    });
  });

  it("checks the vocabulary list and a tab's vocabulary view", () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(validateRequest('terms.list', {})).toMatchObject({ ok: true });
    expect(validateRequest('terms.list', { all: true })).toMatchObject({ ok: false });
    const session = (study: unknown) => ({
      workspaceId: id,
      session: {
        tabs: [{ id, back: [], current: { main: id, peek: id, study }, forward: [] }],
        activeTabId: id,
        peekWidth: 520,
      },
    });
    const ok = (study: unknown) =>
      expect(validateRequest('uiState.save', session(study))).toMatchObject({ ok: true });
    const refused = (study: unknown) =>
      expect(validateRequest('uiState.save', session(study))).toMatchObject({ ok: false });
    ok({ kind: 'vocabulary' });
    ok({
      kind: 'vocabulary',
      search: 'wind',
      topic: id,
      status: 'learning',
      noMeaning: true,
      sort: 'phrase',
    });
    ok({ kind: 'vocabulary', topic: 'none' });
    refused({ kind: 'flashcards' });
    refused({ kind: 'vocabulary', topic: 'sports' });
    refused({ kind: 'vocabulary', status: 'forgotten' });
    refused({ kind: 'vocabulary', noMeaning: false });
    refused({ kind: 'vocabulary', sort: 'random' });
    refused({ kind: 'vocabulary', search: 'x'.repeat(501) });
  });
});
