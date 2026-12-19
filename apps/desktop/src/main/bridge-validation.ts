import {
  applyChangesRequestSchema,
  isIsoDate,
  isMonthKey,
  isWeekStart,
  MAX_ASSET_BYTES,
  PAGE_WIDTH_MAX,
  PAGE_WIDTH_MIN,
  parseWebUrl,
  MAX_TOPIC_NAME,
  MAX_TOPICS_PER_BLOCK,
  TOPIC_COLORS,
  TOPIC_SOURCES,
  TOPIC_VIEW_MAX_WEEKS,
  TERM_MEANING_MAX,
  TERM_PHRASE_MAX,
  TERM_SENTENCE_MAX,
} from '@mynote/model';
import { z } from 'zod';
import {
  CSV_COLUMN_TYPES,
  EDIT_COMMANDS,
  LOCK_IDLE_CHOICES,
  MAX_SPELLCHECK_LANGUAGES,
  THEME_CHOICES,
  TOPIC_RANGES,
  VOCABULARY_SORTS,
  WEB_TAB_COMMANDS,
  type BridgeResult,
  type OperationName,
} from '../shared/bridge';
import { MAX_TRANSLATION_CHARS, TRANSLATION_LANGUAGES } from '../shared/translation';
import { shortcutOverridesSchema as shortcutOverrides } from './shortcuts';
import { isZoomStep } from '../shared/zoom';

const empty = z.object({}).strict();
/** The toggles of find and search (PLAN.md P13.5b). */
export const findOptions = z
  .object({ matchCase: z.boolean(), wholeWord: z.boolean(), matchAccents: z.boolean() })
  .strict();
/** A spellcheck language code as Electron lists them (`en-US`, `vi`, `en-GB-oxendict`). */
export const spellcheckLanguage = z
  .string()
  .max(32)
  .regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/);
/** One word for the personal dictionary or a replacement: no spaces or line breaks. */
export const spellcheckWord = z.string().min(1).max(100).regex(/^\S+$/u);
const id = z.uuid();
const position = z
  .object({ before: id.optional(), after: id.optional() })
  .strict()
  .refine((p) => p.before === undefined || p.after === undefined, 'before or after, not both');
const title = z.string().max(10_000);
/** The answers to a Journal conversion's review (§14.3): a week per page, a day per block. */
const convertChoices = z
  .object({
    weekStarts: z
      .record(id, z.string().refine(isWeekStart))
      .refine((r) => Object.keys(r).length <= 10_000)
      .optional(),
    intoDay: z
      .record(id, z.string().refine(isIsoDate))
      .refine((r) => Object.keys(r).length <= 10_000)
      .optional(),
  })
  .strict();
/** Trimmed and checked again by the store; spaces inside are collapsed there. */
const topicName = z
  .string()
  .min(1)
  .max(MAX_TOPIC_NAME * 2);
/** Property, option and view IDs; the worker checks the rest against the registry. */
const key = z.string().min(1).max(64);
const recordValues = z
  .record(
    key,
    z.union([
      z.string().max(100_000),
      z.number().finite(),
      z.boolean(),
      z.array(key).max(500),
      z.null(),
    ]),
  )
  .refine((v) => Object.keys(v).length <= 200, 'too many values');
const icon = z.string().min(1).max(64);
/** Any password the person types; one that is set must have at least 8 characters (§4.3). */
const password = z.string().min(1).max(1_000);
const newPassword = z.string().min(8).max(1_000);
/** 24 characters from the recovery alphabet, dashes and spaces allowed (`keys.ts`). */
const recoveryKey = z
  .string()
  .max(64)
  .refine(
    (v) => /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{24}$/.test(v.toUpperCase().replace(/[\s-]/g, '')),
    'not a recovery key',
  );
const lockSecret = z.union([z.object({ password }).strict(), z.object({ recoveryKey }).strict()]);

/** Largest recovery document accepted, as JSON (a 10,000-block page is a few megabytes). */
export const MAX_RECOVERY_BYTES = 64 * 1024 * 1024;

const bytes = z
  .instanceof(Uint8Array)
  .refine((value) => value.byteLength > 0 && value.byteLength <= MAX_ASSET_BYTES, 'size');
/** A saved site's icon: a small PNG the renderer drew. */
const siteIcon = z
  .instanceof(Uint8Array)
  .refine((value) => value.byteLength > 0 && value.byteLength <= 256 * 1024, 'size');
const webUrl = z
  .string()
  .max(8_192)
  .refine((value) => parseWebUrl(value) !== null, 'not a web address');
const fileName = z.string().min(1).max(1_000);

const MAX_HISTORY = 50;
const journalMode = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('month'), month: z.string().refine(isMonthKey) }).strict(),
  z.object({ kind: z.literal('year'), year: z.number().int().min(1000).max(9999) }).strict(),
  z
    .object({
      kind: z.literal('topic'),
      topicId: id,
      only: z.literal(true).optional(),
      range: z.enum(TOPIC_RANGES).optional(),
      hide: z.array(z.enum(TOPIC_SOURCES)).max(TOPIC_SOURCES.length).optional(),
    })
    .strict(),
]);
const studyMode = z
  .object({
    kind: z.literal('vocabulary'),
    search: z.string().max(500).optional(),
    topic: z.union([id, z.literal('none')]).optional(),
    status: z.enum(['new', 'learning', 'known']).optional(),
    noMeaning: z.literal(true).optional(),
    sort: z.enum(VOCABULARY_SORTS).optional(),
  })
  .strict();
const MAX_TABS = 100;
const scrollAnchor = z.object({ blockId: id, offset: z.number().min(-1e6).max(1e6) }).strict();
const view = z
  .object({
    main: id,
    peek: id.optional(),
    journalWeek: z.string().refine(isWeekStart).optional(),
    journal: journalMode.optional(),
    study: studyMode.optional(),
    scroll: z
      .object({
        main: z.number().nonnegative().max(1e9),
        peek: z.number().nonnegative().max(1e9).optional(),
        mainAnchor: scrollAnchor.optional(),
        peekAnchor: scrollAnchor.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/** The tab session saved to `ui-state.json` (§9.2). */
export const tabSessionSchema = z
  .object({
    tabs: z
      .array(
        z
          .object({
            id,
            back: z.array(view).max(MAX_HISTORY),
            current: view,
            forward: z.array(view).max(MAX_HISTORY),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_TABS),
    activeTabId: id,
    peekWidth: z.number().int().min(200).max(4000),
  })
  .strict();

/** Payload schema of every operation. The main process validates before forwarding (§4.1). */
const payloadSchemas: { [K in OperationName]: z.ZodType } = {
  ping: empty,
  'workspace.info': empty,
  'blocks.loadTree': z.object({ rootId: id }).strict(),
  'blocks.applyChanges': applyChangesRequestSchema,
  'blocks.move': z
    .object({
      id,
      parentId: id,
      position: position.optional(),
      sortKey: z.string().min(1).max(1_024).optional(),
      revive: z.boolean().optional(),
    })
    .strict(),
  'blocks.moveMany': z.object({ ids: z.array(id).min(1).max(10_000), parentId: id }).strict(),
  'blocks.trash': z.object({ id }).strict(),
  'blocks.restore': z.object({ id }).strict(),
  'blocks.turnIntoPage': z.object({ id, rootId: id }).strict(),
  'blocks.resolve': z.object({ ids: z.array(id).max(10_000) }).strict(),
  'blocks.locate': z.object({ id }).strict(),
  'pages.children': z.object({ parentId: id }).strict(),
  'pages.all': empty,
  'pages.create': z
    .object({
      id: id.optional(),
      parentId: id,
      position: position.optional(),
      title: title.optional(),
    })
    .strict(),
  'pages.update': z
    .object({
      id,
      title: title.optional(),
      icon: icon.nullable().optional(),
      layout: z
        .object({
          width: z.number().int().min(PAGE_WIDTH_MIN).max(PAGE_WIDTH_MAX).optional(),
          align: z.enum(['left', 'center', 'right']).optional(),
        })
        .strict()
        .nullable()
        .optional(),
      topics: z.array(id).max(MAX_TOPICS_PER_BLOCK).optional(),
      locked: z.boolean().optional(),
    })
    .strict(),
  'pages.duplicate': z
    .object({ id, parentId: id.optional(), position: position.optional() })
    .strict(),
  'pages.path': z.object({ id }).strict(),
  'databases.create': z
    .object({
      id: id.optional(),
      parentId: id,
      position: position.optional(),
      layout: z.enum(['table', 'list']),
    })
    .strict(),
  'databases.update': z
    .object({
      id,
      title: title.optional(),
      properties: z.array(z.unknown()).max(200).optional(),
      views: z.array(z.unknown()).max(50).optional(),
    })
    .strict(),
  'databases.query': z
    .object({
      id,
      viewId: key.optional(),
      offset: z.number().int().nonnegative().max(1e9).optional(),
      limit: z.number().int().min(1).max(10_000).optional(),
    })
    .strict(),
  'records.add': z
    .object({
      databaseId: id,
      id: id.optional(),
      position: position.optional(),
      title: title.optional(),
      values: recordValues.optional(),
    })
    .strict(),
  'records.update': z.object({ id, values: recordValues }).strict(),
  'records.get': z.object({ id }).strict(),
  'pages.backlinks': z.object({ id }).strict(),
  'search.query': z
    .object({
      query: z.string().max(1_000),
      limit: z.number().int().min(1).max(200).optional(),
      options: findOptions.optional(),
    })
    .strict(),
  'assets.add': z.object({ bytes, source: z.enum(['paste', 'drop']) }).strict(),
  'assets.describe': z.object({ ids: z.array(id).max(1_000) }).strict(),
  'assets.choose': z.object({ kind: z.enum(['image', 'file']) }).strict(),
  'import.notion': z.object({}).strict(),
  'import.notionRepair': z.object({}).strict(),
  'import.markdown': z.object({ from: z.enum(['files', 'folder']) }).strict(),
  'import.csvChoose': z.object({}).strict(),
  'archive.export': z.object({}).strict(),
  'archive.open': z.object({}).strict(),
  'backup.create': z.object({}).strict(),
  'backup.restore': z.object({}).strict(),
  'backup.restoreEncrypted': z.object({ token: z.string().min(1).max(100), password }).strict(),
  'lock.status': empty,
  'lock.unlock': lockSecret,
  'lock.lockNow': empty,
  'lock.newRecoveryKey': empty,
  'lock.enable': z.object({ password: newPassword, recoveryKey }).strict(),
  'lock.disable': z.object({ password }).strict(),
  'lock.changePassword': z.object({ current: lockSecret, next: newPassword }).strict(),
  'lock.checkPassword': z.object({ password }).strict(),
  'lock.setRecoveryKey': z.object({ password, recoveryKey }).strict(),
  'lock.saveRecoveryKey': z.object({ recoveryKey }).strict(),
  'lock.settings': z
    .object({
      idleMinutes: z
        .number()
        .refine((m) => (LOCK_IDLE_CHOICES as readonly number[]).includes(m), 'not a choice')
        .nullable()
        .optional(),
      lockOnSleep: z.boolean().optional(),
    })
    .strict(),
  'workspace.list': z.object({}).strict(),
  'workspace.switch': z.object({ token: z.string().min(1).max(100) }).strict(),
  'import.csv': z
    .object({
      token: z.string().min(1).max(100),
      titleColumn: z.number().int().min(0).max(1_000),
      types: z.array(z.enum(CSV_COLUMN_TYPES)).max(1_000),
      dateOrder: z.enum(['dmy', 'mdy']),
      decimal: z.enum(['.', ',']),
    })
    .strict(),
  'assets.saveCopy': z.object({ id, name: fileName.optional() }).strict(),
  'assets.showInFolder': z.object({ id }).strict(),
  'assets.copyImage': z.object({ id }).strict(),
  'previews.fetch': z
    .object({ url: webUrl, kind: z.enum(['mention', 'bookmark', 'embed']) })
    .strict(),
  'player.open': z.object({ url: webUrl }).strict(),
  'links.open': z.object({ url: webUrl }).strict(),
  'links.browsers': empty,
  'links.openIn': z.object({ token: z.string().uuid(), url: webUrl }).strict(),
  'web.show': z
    .object({
      tabId: id.nullable(),
      url: webUrl.optional(),
      bounds: z
        .object({
          x: z.number().finite().min(-100_000).max(100_000),
          y: z.number().finite().min(-100_000).max(100_000),
          width: z.number().finite().min(0).max(100_000),
          height: z.number().finite().min(0).max(100_000),
        })
        .strict()
        .optional(),
      focus: z.boolean().optional(),
    })
    .strict(),
  'web.navigate': z.object({ tabId: id, url: webUrl }).strict(),
  'web.command': z.object({ tabId: id, command: z.enum(WEB_TAB_COMMANDS) }).strict(),
  'web.find': z
    .object({
      tabId: id,
      text: z.string().min(1).max(256),
      forward: z.boolean(),
      next: z.boolean(),
      matchCase: z.boolean(),
    })
    .strict(),
  'web.stopFind': z.object({ tabId: id, keep: z.boolean() }).strict(),
  'web.close': z.object({ tabId: id }).strict(),
  'web.snapshot': z.object({ tabId: id }).strict(),
  'web.clearData': empty,
  'menu.popup': z
    .object({
      x: z.number().finite().min(0).max(100_000),
      y: z.number().finite().min(0).max(100_000),
      items: z
        .array(
          z
            .object({
              id: z.string().min(1).max(64),
              label: z.string().min(1).max(200),
              disabled: z.boolean().optional(),
              separated: z.boolean().optional(),
              heading: z.string().min(1).max(200).optional(),
              picture: z
                .string()
                .max(400_000)
                .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
                .optional(),
              color: z
                .string()
                .regex(/^#[0-9a-fA-F]{6}$/)
                .optional(),
            })
            .strict(),
        )
        .min(1)
        .max(60),
    })
    .strict(),
  'links.findBare': z.object({ rootId: id.optional() }).strict(),
  'sites.list': empty,
  'sites.add': z
    .object({
      url: webUrl,
      title: z.string().max(1_000),
      icon: siteIcon.optional(),
      iconAssetId: id.optional(),
    })
    .strict()
    .refine((value) => !(value.icon && value.iconAssetId), 'one icon'),
  'sites.update': z
    .object({
      id,
      url: webUrl.optional(),
      title: z.string().max(1_000).optional(),
      icon: siteIcon.nullable().optional(),
    })
    .strict(),
  'sites.remove': z.object({ id }).strict(),
  'sites.move': z.object({ id, beforeId: id.nullable() }).strict(),
  'journal.setUpWeek': z.object({ weekStart: z.string().refine(isWeekStart) }).strict(),
  'study.get': z.object({}).strict(),
  'study.setUp': z.object({}).strict(),
  'terms.collect': z
    .object({
      phrase: z.string().min(1).max(TERM_PHRASE_MAX),
      sentence: z.string().min(1).max(TERM_SENTENCE_MAX),
      start: z.number().int().min(0),
      end: z.number().int().min(1),
      blockId: id,
      pageId: id,
    })
    .strict()
    .refine((p) => p.start < p.end && p.end <= p.sentence.length),
  'terms.update': z
    .object({
      id,
      meaning: z.string().max(TERM_MEANING_MAX).optional(),
      phrase: z.string().min(1).max(TERM_PHRASE_MAX).optional(),
      status: z.enum(['new', 'learning', 'known']).optional(),
    })
    .strict(),
  'terms.forPage': z.object({ pageId: id }).strict(),
  'terms.get': z.object({ id }).strict(),
  'terms.list': z.object({}).strict(),
  'terms.removeFromPage': z.object({ id, pageId: id }).strict(),
  'terms.delete': z.object({ id }).strict(),
  'terms.restore': z.object({ id }).strict(),
  'journal.setWeekTitle': z.object({ id, title: z.string().max(2_000) }).strict(),
  'journal.editedPages': z
    .object({ from: z.string().refine(isIsoDate), to: z.string().refine(isIsoDate) })
    .strict(),
  'history.dayChanges': z.object({ pageId: id, day: z.string().refine(isIsoDate) }).strict(),
  'journal.month': z.object({ month: z.string().refine(isMonthKey) }).strict(),
  'journal.year': z.object({ year: z.number().int().min(1000).max(9999) }).strict(),
  'journal.convertPreview': z
    .object({ rootId: id, today: z.string().refine(isIsoDate), choices: convertChoices.optional() })
    .strict(),
  'journal.convert': z
    .object({
      rootId: id,
      today: z.string().refine(isIsoDate),
      choices: convertChoices.optional(),
      sourceHash: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  'topics.view': z
    .object({
      topicId: id,
      subTopics: z.boolean(),
      from: z.string().refine(isIsoDate).optional(),
      to: z.string().refine(isIsoDate).optional(),
      sources: z.array(z.enum(TOPIC_SOURCES)).max(TOPIC_SOURCES.length),
      before: z.string().refine(isWeekStart).optional(),
      weeks: z.number().int().min(1).max(TOPIC_VIEW_MAX_WEEKS).optional(),
    })
    .strict(),
  'topics.list': empty,
  'topics.create': z
    .object({
      id: id.optional(),
      name: topicName,
      color: z.enum(TOPIC_COLORS).optional(),
      parentId: id.optional(),
    })
    .strict(),
  'topics.update': z
    .object({ id, name: topicName.optional(), color: z.enum(TOPIC_COLORS).optional() })
    .strict(),
  'topics.move': z.object({ id, parentId: id.nullable(), before: id.optional() }).strict(),
  'topics.delete': z.object({ id, children: z.enum(['lift', 'delete']) }).strict(),
  'links.mention': z
    .object({
      previews: z
        .array(
          z
            .object({
              source: z.string().min(1).max(8_192),
              preview: z
                .object({
                  url: webUrl,
                  title: z.string().max(10_000),
                  description: z.string().max(10_000).optional(),
                  provider: z.string().max(10_000).optional(),
                  author: z.string().max(10_000).optional(),
                  thumbnailAssetId: id.optional(),
                  iconAssetId: id.optional(),
                })
                .strict(),
            })
            .strict(),
        )
        .max(200),
      rootId: id.optional(),
    })
    .strict(),
  'trash.list': empty,
  'trash.purge': z.object({ ids: z.array(id).max(10_000).optional() }).strict(),
  'recovery.save': z
    .object({
      pageId: id,
      savedAt: z.number().int().nonnegative(),
      blocks: z.array(z.unknown()).max(100_000),
    })
    .strict(),
  'recovery.list': empty,
  'recovery.discard': z.object({ pageId: id }).strict(),
  'uiState.load': z.object({ workspaceId: id }).strict(),
  'uiState.save': z.object({ workspaceId: id, session: tabSessionSchema }).strict(),
  'theme.get': empty,
  'theme.set': z.object({ theme: z.enum(THEME_CHOICES) }).strict(),
  'pageZoom.get': empty,
  'pageZoom.set': z.object({ zoom: z.number().finite().refine(isZoomStep) }).strict(),
  'findOptions.get': empty,
  'findOptions.set': z.object({ options: findOptions }).strict(),
  'editedPages.get': empty,
  'editedPages.set': z.object({ on: z.boolean() }).strict(),
  'spellcheck.get': empty,
  'spellcheck.set': z
    .object({
      enabled: z.boolean().optional(),
      languages: z.array(spellcheckLanguage).min(1).max(MAX_SPELLCHECK_LANGUAGES).optional(),
    })
    .strict(),
  'spellcheck.addWord': z.object({ word: spellcheckWord }).strict(),
  'translation.get': empty,
  'translation.set': z
    .object({
      enabled: z.boolean().optional(),
      from: z.enum(['auto', ...TRANSLATION_LANGUAGES]).optional(),
      to: z.enum(TRANSLATION_LANGUAGES).optional(),
    })
    .strict(),
  'translation.translate': z
    .object({ text: z.string().min(1).max(MAX_TRANSLATION_CHARS) })
    .strict(),
  'spellcheck.removeWord': z.object({ word: spellcheckWord }).strict(),
  // A suggestion may be two words ("hệ ló"): spaces allowed, line breaks not.
  'spellcheck.replace': z
    .object({
      word: z
        .string()
        .min(1)
        .max(200)
        .regex(/^[^\r\n]+$/u),
    })
    .strict(),
  'shortcuts.get': empty,
  'shortcuts.set': z.object({ overrides: shortcutOverrides }).strict(),
  'edit.run': z.object({ command: z.enum(EDIT_COMMANDS) }).strict(),
  'clipboard.copyBlockLink': z.object({ blockId: id }).strict(),
  'clipboard.writeText': z.object({ text: z.string().max(1_000_000) }).strict(),
  'clipboard.copyImageBlock': z.object({ id, blocks: z.string().max(8 * 1024 * 1024) }).strict(),
  'clipboard.readBlocks': empty,
  'deepLinks.ready': empty,
  'dev.saveClipboardSample': z
    .object({
      sample: z
        .object({
          description: z.string().max(1_000),
          captured: z.literal('real'),
          isTrusted: z.boolean(),
          formats: z.record(z.string().max(200), z.string().max(16 * 1024 * 1024)),
        })
        .strict(),
    })
    .strict(),
};

export type ValidRequest = { op: OperationName; payload: unknown };

export function validateRequest(op: unknown, payload: unknown): BridgeResult<ValidRequest> {
  if (typeof op !== 'string' || !Object.hasOwn(payloadSchemas, op)) {
    return invalid('Unknown operation.');
  }
  const name = op as OperationName;
  const parsed = payloadSchemas[name].safeParse(payload);
  if (!parsed.success) return invalid(`Invalid payload for ${name}.`);
  return { ok: true, value: { op: name, payload: parsed.data } };
}

function invalid(message: string): BridgeResult<never> {
  return { ok: false, error: { code: 'invalid-request', message } };
}
