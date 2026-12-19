// Contract between the renderer, the preload bridge, the main process and the data worker.
// Types only: the renderer imports this file, so it must not pull in Node or zod code.
import type {
  ApplyChangesRequest,
  ApplyChangesResult,
  BlockRow,
  ConvertChoices,
  ConvertNotice,
  DatabaseProps,
  LinkPreview,
  RecordValues,
  Topic,
  TopicColor,
  TermStatus,
  TopicSource,
  ViewLayout,
} from '@mynote/model';
import type { ShortcutOverrides } from './shortcuts';
import type { TranslationResult, TranslationSettings } from './translation';
import type {
  AssetInfo,
  Backlink,
  BareLinks,
  BlockLocation,
  DatabaseDetails,
  DatabaseQueryResult,
  DayChanges,
  EditedDay,
  EditedPageRow,
  JournalConversionPreview,
  JournalConversionResult,
  MonthView,
  ReadDay,
  ReadWeek,
  TopicItem,
  TopicPageRef,
  TopicView,
  TopicWeek,
  YearDay,
  YearMonth,
  YearView,
  YearWeek,
  RecordDetails,
  PageListEntry,
  PagePath,
  PageSummary,
  Position,
  ResolvedTarget,
  SavedSite,
  SearchHit,
  SidebarPage,
  CollectedTerm,
  PageTerm,
  TermDetails,
  VocabularyTerm,
  StudyOverview,
  TrashEntry,
  TreeChange,
} from '@mynote/store';

export type {
  AssetInfo,
  ConvertChoices,
  ConvertNotice,
  JournalConversionPreview,
  JournalConversionResult,
  SearchHit,
  SavedSite,
  Backlink,
  BareLinks,
  BlockLocation,
  DatabaseDetails,
  DatabaseQueryResult,
  DayChanges,
  EditedDay,
  EditedPageRow,
  MonthView,
  ReadDay,
  ReadWeek,
  TopicItem,
  TopicPageRef,
  TopicView,
  TopicWeek,
  YearDay,
  YearMonth,
  YearView,
  YearWeek,
  RecordDetails,
  PageListEntry,
  PagePath,
  PageSummary,
  Position,
  ResolvedTarget,
  SidebarPage,
  CollectedTerm,
  PageTerm,
  TermDetails,
  VocabularyTerm,
  TermStatus,
  StudyOverview,
  TrashEntry,
  TreeChange,
};

/** The single IPC channel for requests. The main process routes by operation name. */
export const BRIDGE_CHANNEL = 'mynote:request';
/** Main → renderer: save everything now (the window is closing). Carries a token. */
export const FLUSH_CHANNEL = 'mynote:flush';
/** Renderer → main: the flush with this token is done (saved, or written to a recovery file). */
export const FLUSHED_CHANNEL = 'mynote:flushed';
/** Main → renderer: a `mynote://` link arrived (launch argument or second instance, §9.1). */
export const DEEP_LINK_CHANNEL = 'mynote:deep-link';
/** Main → renderer: how far turning the password lock on or off has got (§4.3). */
export const LOCK_PROGRESS_CHANNEL = 'mynote:lock-progress';
/** Main → renderer: what a web tab shows, a page asking for a new tab, or a key it passed on. */
export const WEB_TAB_CHANNEL = 'mynote:web-tab';
/** Main → renderer: a right-click the page left alone, with what Chromium knows of the spot
 * (spelling, editing), for MyNote's own menu (PLAN.md P13.6). */
export const TEXT_MENU_CHANNEL = 'mynote:text-menu';

/** A failure the user can be told about in plain words (ARCHITECTURE.md §1 goal 8). */
export interface BridgeError {
  /** Stable machine-readable code, e.g. `workspace-locked`, `invalid-request`, `internal`. */
  code: string;
  message: string;
}

export type BridgeResult<T> = { ok: true; value: T } | { ok: false; error: BridgeError };

/** One line of an import report (§11.2): what was changed or left out, how often, and where. */
export interface ImportIssue {
  code: string;
  message: string;
  count: number;
  examples: string[];
}

export interface ImportReport {
  pages: number;
  databases: number;
  records: number;
  blocks: number;
  files: number;
  issues: ImportIssue[];
}

/** A finished import: its top-level pages (at the end of the sidebar) and its report. */
export interface ImportResult {
  runId: string;
  rootIds: string[];
  report: ImportReport;
  change: TreeChange;
}

/** Import → Repair from a Notion export (PLAN.md P11.10): what the export changed. */
export interface NotionRepairResult {
  /** Pages read from the export, and pages left out (too large to read). */
  pages: number;
  skipped: number;
  /** Code runs that became inline equations, images that got their width, blocks changed. */
  equations: number;
  images: number;
  /** Embeds kept as plain-text addresses that became bookmarks or embeds (P11.12). */
  links: number;
  /** Pages that got Notion's built-in icon as an emoji (P11.12). */
  icons: number;
  blocks: number;
  change: TreeChange;
}

/** Column types offered when a CSV becomes a database (§11.2); `skip` leaves the column out. */
export const CSV_COLUMN_TYPES = [
  'text',
  'number',
  'select',
  'multiSelect',
  'date',
  'checkbox',
  'url',
  'skip',
] as const;
export type CsvColumnType = (typeof CSV_COLUMN_TYPES)[number];

/** What a CSV holds, for the dialog where the person picks the title column and the types. */
export interface CsvPreview {
  columns: string[];
  /** The first rows, as text. */
  sample: string[][];
  rowCount: number;
  /** Suggested decimal separator (from the delimiter); the person confirms it. */
  decimal: '.' | ',';
}

/** A CSV chosen in the system dialog, waiting for its column choices; `token` names it. */
export interface CsvChosen extends CsvPreview {
  token: string;
  name: string;
}

export interface CsvChoices {
  titleColumn: number;
  types: CsvColumnType[];
  dateOrder: 'dmy' | 'mdy';
  decimal: '.' | ',';
}

/** What an archive holds or was made of (§11.3). */
export interface ArchiveSummary {
  pages: number;
  blocks: number;
  assets: number;
}

/** Export everything: where it went (the file name only), or `saved: false` when cancelled. */
export type ArchiveExportResult =
  { saved: false } | ({ saved: true; name: string } & ArchiveSummary);

/** An archive or backup opened as a new workspace in a folder; `token` switches to it. */
export interface ArchiveOpened extends ArchiveSummary {
  token: string;
  /** The new workspace folder's name. */
  folder: string;
  /** The copy got a new workspace ID, because its own was already known on this device. */
  newWorkspaceId: boolean;
}

/** Back up now (§11.4): the backup folder's name, or `saved: false` when cancelled. */
export type BackupResult =
  { saved: false } | ({ saved: true; name: string; missingAssets: number } & ArchiveSummary);

/** Restore a backup: an encrypted backup asks for its password first; `token` names the folder. */
export interface BackupNeedsPassword {
  needsPassword: true;
  token: string;
  /** The backup folder's name. */
  name: string;
}

/** A workspace the person can switch to; `token` names it for `workspace.switch`, once. */
export interface KnownWorkspace {
  name: string;
  /** The workspace in the profile folder (`<profile>/workspace`). */
  isDefault: boolean;
  /** Its password lock is on: it opens on the password screen. */
  locked: boolean;
  token: string;
}

/** The open workspace and the others known on this device, most recently opened first. */
export interface WorkspaceList {
  current: { name: string; isDefault: boolean; locked: boolean };
  others: KnownWorkspace[];
}

/** What opens an encrypted workspace: its password, or its recovery key. */
export type LockSecret = { password: string } | { recoveryKey: string };

/** Choices for locking after inactivity, in minutes; null never locks by itself. */
export const LOCK_IDLE_CHOICES = [1, 5, 15, 30, 60] as const;
export const DEFAULT_LOCK_IDLE_MINUTES = 15;

/** The password lock of the open workspace (§4.3). */
export interface LockStatus {
  /** The workspace is encrypted. */
  enabled: boolean;
  /** Encrypted and not unlocked: the window shows the password screen. */
  locked: boolean;
  /** Milliseconds before another password may be tried, after several wrong ones. */
  waitMs: number;
  /** Wrong passwords in a row. */
  failedAttempts: number;
  /** Lock after this many minutes without use; null never. */
  idleMinutes: number | null;
  /** Lock when the computer sleeps or the session is locked. */
  lockOnSleep: boolean;
  /** The workspace's name, as the workspace menu shows it. */
  workspaceName: string;
}

/** Where turning the password lock on or off stands, for the progress bar. */
export interface LockProgress {
  step: 'files' | 'database' | 'check' | 'cleanup';
  done: number;
  total: number;
}

export interface PingResult {
  workspaceId: string;
  database: {
    sqliteVersion: string;
    cipherVersion: string;
    journalMode: string;
    fts5: boolean;
  };
}

export interface WorkspaceInfo {
  workspaceId: string;
  rootId: string;
  /** The Journal (§14.3): a view names it as it names a page, and shows its weeks. */
  journalId: string;
  /** The English study block (§14.6), shown like a page; absent until it is set up. */
  studyId?: string;
  /** Top-level pages in sidebar order. */
  pages: SidebarPage[];
  /** Stored assets whose file was missing when the workspace opened (§6.9). */
  missingAssets: number;
}

export interface LoadedTree {
  root: BlockRow;
  rows: BlockRow[];
  /** ms since the epoch (§6.2). */
  createdAt: number;
  /** Latest change to the page's own content (§6.2). */
  editedAt: number;
}

/** The editor's document as BlockNote reports it, kept when a save fails for good (§8.4). */
export interface RecoveryEntry {
  pageId: string;
  savedAt: number;
  /** BlockNote blocks (JSON). Restored into the editor, then saved like any edit. */
  blocks: unknown[];
}

/**
 * Where a page was scrolled to (PLAN.md P13.2): the block at the top of the view and how far its
 * top edge was from the view's top (negative once it is partly scrolled past). Restoring by the
 * block keeps the place when content above it loads with another height.
 */
export interface ScrollAnchor {
  blockId: string;
  offset: number;
}

/** What a tab shows (§9.2): a page, maybe a side peek, and where each was scrolled to. */
/** A date range of the topic view, counted back from today. */
export const TOPIC_RANGES = ['all', '30d', '12m', 'year', 'lastYear'] as const;
export type TopicRange = (typeof TOPIC_RANGES)[number];

/**
 * What a Journal tab shows besides its weeks (§14.3): a month, a year, or a topic with its
 * filters. No mode is the weeks.
 */
export type JournalMode =
  | { kind: 'month'; month: string }
  | { kind: 'year'; year: number }
  | {
      kind: 'topic';
      topicId: string;
      /** This level only: sub-topics left out. */
      only?: true;
      /** All time when left out. */
      range?: TopicRange;
      /** Sources switched off. */
      hide?: TopicSource[];
    };

/** How the vocabulary view lists terms (§14.6). */
export const VOCABULARY_SORTS = ['newest', 'oldest', 'phrase', 'topic'] as const;
export type VocabularySort = (typeof VOCABULARY_SORTS)[number];

/**
 * What a tab on the study block shows besides its page (§14.6): the vocabulary view with its
 * search, filters and sort. Kept with the tab like a Journal mode.
 */
export interface StudyMode {
  kind: 'vocabulary';
  /** The search box's text. */
  search?: string;
  /** A Topics record's ID, or 'none' for terms without a topic. */
  topic?: string;
  status?: TermStatus;
  /** Only terms without a meaning. */
  noMeaning?: true;
  /** Newest first when left out. */
  sort?: VocabularySort;
}

export interface View {
  main: string;
  peek?: string;
  /** A Journal view: the Monday of the week at its top, for the tab's title (§14.3). */
  journalWeek?: string;
  /** A Journal view's month, year or topic; the weeks when left out (§14.3). */
  journal?: JournalMode;
  /** A study tab's vocabulary view; the study page when left out (§14.6). */
  study?: StudyMode;
  scroll?: {
    main: number;
    peek?: number;
    mainAnchor?: ScrollAnchor;
    peekAnchor?: ScrollAnchor;
  };
}

export interface Tab {
  id: string;
  /** Capped at 50 views each. */
  back: View[];
  current: View;
  forward: View[];
}

export interface TabSession {
  tabs: Tab[];
  activeTabId: string;
  peekWidth: number;
}

/** A captured clipboard sample, sanitized in the renderer before it is sent. */
export interface ClipboardSampleFile {
  description: string;
  captured: 'real';
  isTrusted: boolean;
  formats: Record<string, string>;
}

/** A deep link for the renderer: open this block, or tell the user it is another workspace's. */
export type DeepLinkEvent = { kind: 'open'; blockId: string } | { kind: 'foreign' };

/** Every named operation: its payload and its result. New operations are added here first. */
export interface Operations {
  ping: { payload: Record<string, never>; result: PingResult };
  'workspace.info': { payload: Record<string, never>; result: WorkspaceInfo };
  'blocks.loadTree': { payload: { rootId: string }; result: LoadedTree };
  'blocks.applyChanges': { payload: ApplyChangesRequest; result: ApplyChangesResult };
  'blocks.move': {
    payload: {
      id: string;
      parentId: string;
      position?: Position;
      sortKey?: string;
      /** Also bring back a page that is in the trash (a page cut in one editor, pasted in another). */
      revive?: boolean;
    };
    result: { previous: BlockRow; change: TreeChange };
  };
  /** Move to on several selected blocks: each to the end of the new parent, in order. */
  'blocks.moveMany': { payload: { ids: string[]; parentId: string }; result: TreeChange };
  'blocks.trash': { payload: { id: string }; result: TreeChange };
  'blocks.restore': { payload: { id: string }; result: TreeChange };
  'blocks.turnIntoPage': { payload: { id: string; rootId: string }; result: TreeChange };
  'blocks.resolve': { payload: { ids: string[] }; result: ResolvedTarget[] };
  'blocks.locate': { payload: { id: string }; result: BlockLocation };
  'pages.children': { payload: { parentId: string }; result: SidebarPage[] };
  'pages.all': { payload: Record<string, never>; result: PageListEntry[] };
  'pages.create': {
    payload: { id?: string; parentId: string; position?: Position; title?: string };
    result: { page: BlockRow; change: TreeChange };
  };
  'pages.update': {
    payload: {
      id: string;
      title?: string;
      icon?: string | null;
      /** Null for the default layout; `align: 'center'` is stored as no alignment. */
      layout?: { width?: number; align?: 'left' | 'center' | 'right' } | null;
      /** The page's topics, each defined by the Journal; an empty list removes them (§14.3). */
      topics?: string[];
      /** Locks the page against editing, or unlocks it (§6.3). */
      locked?: boolean;
    };
    result: PageSummary;
  };
  /** Duplicate (after the original, numbered title), or a pasted copy at a place (same title). */
  'pages.duplicate': {
    payload: { id: string; parentId?: string; position?: Position };
    result: { page: BlockRow; change: TreeChange };
  };
  'pages.path': { payload: { id: string }; result: PagePath };
  /** `/table view`, `/list view`: a database with one view of that layout (§6.7). */
  'databases.create': {
    payload: { id?: string; parentId: string; position?: Position; layout: ViewLayout };
    result: { database: BlockRow; change: TreeChange };
  };
  /** Title, schema or views; the whole lists are sent and checked together. */
  'databases.update': {
    payload: {
      id: string;
      title?: string;
      properties?: DatabaseProps['properties'];
      views?: DatabaseProps['views'];
    };
    result: DatabaseDetails;
  };
  'databases.query': {
    payload: { id: string; viewId?: string; offset?: number; limit?: number };
    result: DatabaseQueryResult;
  };
  'records.add': {
    payload: {
      databaseId: string;
      id?: string;
      position?: Position;
      title?: string;
      values?: Record<string, unknown>;
    };
    result: { record: BlockRow };
  };
  /** Sets values by property ID; null clears one. */
  'records.update': {
    payload: { id: string; values: Record<string, unknown> };
    result: { id: string; values: RecordValues };
  };
  /** The record's database and values, or null when the page is not a record. */
  'records.get': { payload: { id: string }; result: RecordDetails | null };
  'pages.backlinks': { payload: { id: string }; result: Backlink[] };
  /** Page titles, then block text, matching a query (§6.9); at most `limit` (default 50). */
  'search.query': {
    payload: { query: string; limit?: number; options?: FindOptions };
    result: SearchHit[];
  };
  /** Stores pasted or dropped bytes as an asset (§6.9); identical bytes are stored once. */
  'assets.add': { payload: { bytes: Uint8Array; source: 'paste' | 'drop' }; result: AssetInfo };
  /** Size and media type of stored assets (unknown IDs are left out). */
  'assets.describe': { payload: { ids: string[] }; result: AssetInfo[] };
  /** `/image`, `/file`: a file chosen in the system dialog, stored as an asset; null when cancelled. */
  'assets.choose': {
    payload: { kind: 'image' | 'file' };
    result: { asset: AssetInfo; name: string } | null;
  };
  /** Import → Notion export: a ZIP chosen in the system dialog, imported; null when cancelled. */
  'import.notion': { payload: Record<string, never>; result: ImportResult | null };
  /**
   * Import → Repair from a Notion export: a ZIP chosen in the system dialog, read again to fix
   * what an earlier import of it lost (inline equations, image widths); null when cancelled.
   */
  'import.notionRepair': { payload: Record<string, never>; result: NotionRepairResult | null };
  /** Import → Markdown: files (or a ZIP of them) or a folder chosen in the system dialog. */
  'import.markdown': { payload: { from: 'files' | 'folder' }; result: ImportResult | null };
  /** Import → CSV, step 1: a file chosen in the system dialog and read for its columns. */
  'import.csvChoose': { payload: Record<string, never>; result: CsvChosen | null };
  /** Import → CSV, step 2: the chosen file (by its token) imported with the person's choices. */
  'import.csv': { payload: CsvChoices & { token: string }; result: ImportResult };
  /** Export everything: the whole workspace as a MyNote archive, saved where the person chooses. */
  'archive.export': { payload: Record<string, never>; result: ArchiveExportResult };
  /** Open a MyNote archive as a new workspace in an empty folder; null when cancelled. */
  'archive.open': { payload: Record<string, never>; result: ArchiveOpened | null };
  /** Back up now: a backup folder of the whole workspace, inside a folder the person chooses. */
  'backup.create': { payload: Record<string, never>; result: BackupResult };
  /**
   * Restore a backup into an empty folder as a new workspace; null when cancelled. An encrypted
   * backup that does not share this workspace's key asks for its password first.
   */
  'backup.restore': {
    payload: Record<string, never>;
    result: ArchiveOpened | BackupNeedsPassword | null;
  };
  /** Restore an encrypted backup (named by its token) with its password. */
  'backup.restoreEncrypted': {
    payload: { token: string; password: string };
    result: ArchiveOpened | null;
  };
  /** The password lock's state and settings (§4.3). */
  'lock.status': { payload: Record<string, never>; result: LockStatus };
  /** Unlocks the workspace; after several wrong tries, refused (`wait`) until the delay passes. */
  'lock.unlock': { payload: LockSecret; result: null };
  /** Saves what is pending, closes the workspace, drops the key and reloads the window. */
  'lock.lockNow': { payload: Record<string, never>; result: null };
  /** A new recovery key, to show the person before it is used. */
  'lock.newRecoveryKey': { payload: Record<string, never>; result: { recoveryKey: string } };
  /** Turns the lock on: the database and every stored file are encrypted. */
  'lock.enable': {
    payload: { password: string; recoveryKey: string };
    result: { skippedFiles: number };
  };
  /** Turns the lock off with the password: everything is decrypted again. */
  'lock.disable': { payload: { password: string }; result: { skippedFiles: number } };
  /** Changes the password, with the current password or the recovery key. */
  'lock.changePassword': { payload: { current: LockSecret; next: string }; result: null };
  /** Whether the password is right (before a new recovery key is made). */
  'lock.checkPassword': { payload: { password: string }; result: { ok: boolean } };
  /** Replaces the recovery key; the old one stops working. */
  'lock.setRecoveryKey': { payload: { password: string; recoveryKey: string }; result: null };
  /** Saves the recovery key as a text file where the person chooses. */
  'lock.saveRecoveryKey': { payload: { recoveryKey: string }; result: { saved: boolean } };
  /** Locking after inactivity and on sleep, for this device. */
  'lock.settings': {
    payload: { idleMinutes?: number | null; lockOnSleep?: boolean };
    result: null;
  };
  /** The open workspace and the others the person can switch to. */
  'workspace.list': { payload: Record<string, never>; result: WorkspaceList };
  /**
   * Switches to a workspace named by a token (an opened archive or backup, or one from
   * `workspace.list`); the window reloads.
   */
  'workspace.switch': { payload: { token: string }; result: null };
  /** Save a copy…: writes the asset to a place chosen in the system dialog. */
  'assets.saveCopy': { payload: { id: string; name?: string }; result: { saved: boolean } };
  /** Show in folder: the asset's file in the system file manager. */
  'assets.showInFolder': { payload: { id: string }; result: null };
  /** Copy image: the stored image on the clipboard as a picture. */
  'assets.copyImage': { payload: { id: string }; result: null };
  /** Fetches a link preview after the user chose Mention, Bookmark or Embed (§10). */
  'previews.fetch': {
    payload: { url: string; kind: 'mention' | 'bookmark' | 'embed' };
    result: LinkPreview;
  };
  /** Play: YouTube's privacy-enhanced player in an isolated window (§10). */
  'player.open': { payload: { url: string }; result: null };
  /** Opens a web link in the default browser. */
  'links.open': { payload: { url: string }; result: null };
  /**
   * The computer's Chromium browsers and their profiles (PLAN.md P12.1), read afresh; each
   * listing gives new tokens and voids the last ones.
   */
  'links.browsers': { payload: Record<string, never>; result: BrowserChoice[] };
  /** Opens a web link in a browser profile named by a token from `links.browsers`. */
  'links.openIn': { payload: { token: string; url: string }; result: null };
  /**
   * Web tabs (PLAN.md P12.2): shows one tab's page at `bounds` (window coordinates, CSS pixels)
   * and hides the others; `tabId: null` hides them all. A tab the main process does not hold (new,
   * unloaded or duplicated) loads `url`. `focus` gives the page the keyboard.
   */
  'web.show': {
    payload: { tabId: string | null; url?: string; bounds?: WebTabBounds; focus?: boolean };
    result: null;
  };
  /** Loads an http(s) address in a web tab, creating its page when needed. */
  'web.navigate': { payload: { tabId: string; url: string }; result: null };
  'web.command': { payload: { tabId: string; command: WebTabCommand }; result: null };
  /**
   * Find in a web tab's page (PLAN.md P13.5), Chromium's own find: `next` false starts a new
   * search for `text`, true goes to the next (`forward`) or previous match. Results arrive as
   * `found` events.
   */
  'web.find': {
    payload: { tabId: string; text: string; forward: boolean; next: boolean; matchCase: boolean };
    result: null;
  };
  /** Ends a find; `keep` leaves the current match selected (Escape), as in Chrome. */
  'web.stopFind': { payload: { tabId: string; keep: boolean }; result: null };
  /** Closes a web tab's page for good. */
  'web.close': { payload: { tabId: string }; result: null };
  /** A picture of the tab's page (a JPEG data URL), shown while something covers it. */
  'web.snapshot': { payload: { tabId: string }; result: string | null };
  /** Clear private data: cookies, storage and the cache of every web tab. */
  'web.clearData': { payload: Record<string, never>; result: null };
  /**
   * A native menu at a point of the window (CSS pixels); answers the chosen item's id, or null.
   * Drawn by the system above web tabs, so the page goes on playing (PLAN.md P12.2).
   */
  'menu.popup': {
    payload: { x: number; y: number; items: NativeMenuItem[] };
    result: string | null;
  };
  /**
   * Turn links into mentions (PLAN.md P11.11): the workspace's links whose text is their own
   * address, counted before anything is fetched; under `rootId` only when given (the Journal).
   */
  'links.findBare': { payload: { rootId?: string }; result: BareLinks };
  /** Turns the bare links with these addresses into web mentions, in one transaction. */
  'links.mention': {
    payload: { previews: { source: string; preview: LinkPreview }[]; rootId?: string };
    result: { links: number; blocks: number; change: TreeChange };
  };
  /** Sites saved to the web tabs' start page, in order (PLAN.md P12.3). */
  'sites.list': { payload: Record<string, never>; result: SavedSite[] };
  /**
   * Saves a site after the others; `icon` is a PNG stored as an asset, `iconAssetId` one already
   * stored (Undo after removing a site).
   */
  'sites.add': {
    payload: { url: string; title: string; icon?: Uint8Array; iconAssetId?: string };
    result: SavedSite;
  };
  /** Changes a site; `icon: null` removes its icon. */
  'sites.update': {
    payload: { id: string; url?: string; title?: string; icon?: Uint8Array | null };
    result: SavedSite;
  };
  'sites.remove': { payload: { id: string }; result: null };
  /** Moves a site before `beforeId` (null: to the end); answers the new order. */
  'sites.move': { payload: { id: string; beforeId: string | null }; result: SavedSite[] };
  /**
   * Sets up the week starting on this Monday when it does not exist yet: the week, a block for
   * its own items and seven days, in one transaction (§14.3). `created` is false when it existed.
   */
  'journal.setUpWeek': {
    payload: { weekStart: string };
    result: { week: BlockRow; created: boolean };
  };
  /**
   * The English study block and what the sidebar lists under it (§14.6): its pages and the Topics
   * records. Null until it is set up.
   */
  'study.get': { payload: Record<string, never>; result: StudyOverview | null };
  /**
   * Sets up English study in one transaction (§14.6): the study block, a Topics database in it
   * and the vocabulary. Refused when it exists.
   */
  'study.setUp': { payload: Record<string, never>; result: { studyId: string } };
  /**
   * Collects a phrase (§14.6): finds the term by its key or makes it, and adds the place it was
   * met, in one transaction. Only on a page in the study area, for a block on that page.
   */
  'terms.collect': {
    payload: {
      phrase: string;
      sentence: string;
      start: number;
      end: number;
      blockId: string;
      pageId: string;
    };
    result: CollectedTerm;
  };
  /**
   * Changes a term's meaning (empty clears it), phrase (its key must stay unique) or status
   * (§14.6).
   */
  'terms.update': {
    payload: { id: string; meaning?: string; phrase?: string; status?: TermStatus };
    result: CollectedTerm;
  };
  /** The live terms met on a page, in the order collected there (§14.6, the chip row). */
  'terms.forPage': { payload: { pageId: string }; result: PageTerm[] };
  /** A live term with its places, for the term view (§14.6). */
  'terms.get': { payload: { id: string }; result: TermDetails };
  /** Every live term, newest first, for the vocabulary view (§14.6). */
  'terms.list': { payload: Record<string, never>; result: VocabularyTerm[] };
  /** Takes a page's places off a term; deletes it when nothing else is left (§14.6). */
  'terms.removeFromPage': { payload: { id: string; pageId: string }; result: { deleted: boolean } };
  /** Deletes a term with its note; `terms.restore` undoes it. */
  'terms.delete': { payload: { id: string }; result: void };
  'terms.restore': { payload: { id: string }; result: void };
  /** A week's own title (§14.3); blank removes it. Answers the week as stored. */
  'journal.setWeekTitle': { payload: { id: string; title: string }; result: BlockRow };
  /** The pages edited on each day of a range, with their counts (§14.3 Edited pages). */
  'journal.editedPages': { payload: { from: string; to: string }; result: EditedDay[] };
  /** One page's changes on one day, for the side peek's tints (§14.3). */
  'history.dayChanges': { payload: { pageId: string; day: string }; result: DayChanges };
  /** The month view (§14.3): the month's weeks, their own blocks and a line per day. */
  'journal.month': { payload: { month: string }; result: MonthView };
  /** The year view (§14.3): counts per day, per month and in all. */
  'journal.year': { payload: { year: number }; result: YearView };
  /**
   * Converting a Notion journal already in the workspace (§14.3, PLAN.md P14.8): what would be
   * written and every guess made, without writing.
   */
  'journal.convertPreview': {
    payload: { rootId: string; today: string; choices?: ConvertChoices };
    result: JournalConversionPreview;
  };
  /** Writes the reviewed conversion in one transaction; the source pages stay as they were. */
  'journal.convert': {
    payload: { rootId: string; today: string; choices?: ConvertChoices; sourceHash: string };
    result: JournalConversionResult;
  };
  /** The topic view (§14.3): a few weeks of a topic's items, newest first. */
  'topics.view': {
    payload: {
      topicId: string;
      subTopics: boolean;
      from?: string;
      to?: string;
      sources: TopicSource[];
      before?: string;
      weeks?: number;
    };
    result: TopicView;
  };
  /** The topic tree and how many live blocks and pages carry each topic (§14.3). */
  'topics.list': {
    payload: Record<string, never>;
    result: { topics: Topic[]; uses: Record<string, number> };
  };
  /** A new topic at the end of its level; a sub-topic takes its parent's colour by default. */
  'topics.create': {
    payload: { id?: string; name: string; color?: TopicColor; parentId?: string };
    result: Topic;
  };
  'topics.update': { payload: { id: string; name?: string; color?: TopicColor }; result: Topic };
  /** Under another topic (null: the top level), before a sibling or last. Answers the tree. */
  'topics.move': {
    payload: { id: string; parentId: string | null; before?: string };
    result: Topic[];
  };
  /** Its sub-topics move up a level (`lift`) or go with it (`delete`). */
  'topics.delete': {
    payload: { id: string; children: 'lift' | 'delete' };
    result: { topics: Topic[]; removed: string[] };
  };
  'trash.list': { payload: Record<string, never>; result: TrashEntry[] };
  'trash.purge': { payload: { ids?: string[] }; result: { purged: number } };
  'recovery.save': { payload: RecoveryEntry; result: null };
  'recovery.list': { payload: Record<string, never>; result: RecoveryEntry[] };
  'recovery.discard': { payload: { pageId: string }; result: null };
  'uiState.load': { payload: { workspaceId: string }; result: TabSession | null };
  'uiState.save': { payload: { workspaceId: string; session: TabSession }; result: null };
  /** The theme setting for this device (§9.3): light, dark, or following Windows. */
  'theme.get': { payload: Record<string, never>; result: ThemeChoice };
  'theme.set': { payload: { theme: ThemeChoice }; result: null };
  /** The zoom of note pages for this device (PLAN.md P13.3), a factor from `ZOOM_STEPS`. */
  'pageZoom.get': { payload: Record<string, never>; result: number };
  'pageZoom.set': { payload: { zoom: number }; result: null };
  /** The toggles of Ctrl+F and Ctrl+K for this device (PLAN.md P13.5b). */
  'findOptions.get': { payload: Record<string, never>; result: FindOptions };
  'findOptions.set': { payload: { options: FindOptions }; result: null };
  /** The Journal's Edited pages switch for this device (§14.3). */
  'editedPages.get': { payload: Record<string, never>; result: boolean };
  'editedPages.set': { payload: { on: boolean }; result: null };
  /** Spellcheck on this device (PLAN.md P13.6): the setting, the languages Windows can check and
   * the personal dictionary. */
  'spellcheck.get': { payload: Record<string, never>; result: SpellcheckState };
  'spellcheck.set': {
    payload: { enabled?: boolean; languages?: string[] };
    result: SpellcheckState;
  };
  'spellcheck.addWord': { payload: { word: string }; result: null };
  'spellcheck.removeWord': { payload: { word: string }; result: null };
  /** Replaces the misspelt word at the caret (the one the right-click menu was opened on). */
  'spellcheck.replace': { payload: { word: string }; result: null };
  /** Translation of selected text on this device (§14.6): the setting, and a translation. */
  'translation.get': { payload: Record<string, never>; result: TranslationSettings };
  'translation.set': { payload: Partial<TranslationSettings>; result: TranslationSettings };
  /** Fails with a `TranslationErrorCode` (`translation-off` while the setting is off). */
  'translation.translate': { payload: { text: string }; result: TranslationResult };
  /** Keyboard shortcuts changed on this device (§9.5): only the keys that differ from the
   * defaults. `set` replaces them all; it fails when two commands would share a key. */
  'shortcuts.get': { payload: Record<string, never>; result: ShortcutOverrides };
  'shortcuts.set': { payload: { overrides: ShortcutOverrides }; result: ShortcutOverrides };
  /** An editing command on the focused text, as the browser's own menu runs it. */
  'edit.run': { payload: { command: EditCommand }; result: null };
  /** Copy link to block (§9.1): the main process writes the `mynote://` link to the clipboard. */
  'clipboard.copyBlockLink': { payload: { blockId: string }; result: { link: string } };
  /** Plain text to the clipboard (a code block's Copy): written by the main process, which works
   * whether or not the window has the focus. */
  'clipboard.writeText': { payload: { text: string }; result: null };
  /**
   * Ctrl+C on one image block: the picture for other apps and the block (`blocks`, MyNote's
   * clipboard payload) for MyNote; `id` is the image's asset.
   */
  'clipboard.copyImageBlock': { payload: { id: string; blocks: string }; result: null };
  /** The blocks `clipboard.copyImageBlock` put beside the picture, or null. */
  'clipboard.readBlocks': { payload: Record<string, never>; result: string | null };
  /** The renderer can take deep links now; queued ones are delivered. */
  'deepLinks.ready': { payload: Record<string, never>; result: null };
  /**
   * Development builds only: saves a sanitized clipboard sample (A17, Notion fixtures) to
   * `<profile>/clipboard-samples/`. Refused in packaged builds.
   */
  'dev.saveClipboardSample': { payload: { sample: ClipboardSampleFile }; result: { path: string } };
}

export type OperationName = keyof Operations;

export const THEME_CHOICES = ['light', 'dark', 'system'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

/** Every operation name, for the preload's allow-list. The type check below keeps it complete. */
export const OPERATION_NAMES = [
  'ping',
  'workspace.info',
  'blocks.loadTree',
  'blocks.applyChanges',
  'blocks.move',
  'blocks.moveMany',
  'blocks.trash',
  'blocks.restore',
  'blocks.turnIntoPage',
  'blocks.resolve',
  'blocks.locate',
  'pages.children',
  'pages.all',
  'pages.create',
  'pages.update',
  'pages.duplicate',
  'pages.path',
  'pages.backlinks',
  'search.query',
  'assets.add',
  'assets.describe',
  'assets.choose',
  'import.notion',
  'import.notionRepair',
  'import.markdown',
  'import.csvChoose',
  'import.csv',
  'archive.export',
  'archive.open',
  'backup.create',
  'backup.restore',
  'backup.restoreEncrypted',
  'lock.status',
  'lock.unlock',
  'lock.lockNow',
  'lock.newRecoveryKey',
  'lock.enable',
  'lock.disable',
  'lock.changePassword',
  'lock.checkPassword',
  'lock.setRecoveryKey',
  'lock.saveRecoveryKey',
  'lock.settings',
  'workspace.list',
  'workspace.switch',
  'assets.saveCopy',
  'assets.showInFolder',
  'assets.copyImage',
  'previews.fetch',
  'player.open',
  'links.open',
  'links.browsers',
  'links.openIn',
  'web.show',
  'web.navigate',
  'web.command',
  'web.find',
  'web.stopFind',
  'web.close',
  'web.snapshot',
  'web.clearData',
  'menu.popup',
  'databases.create',
  'databases.update',
  'databases.query',
  'records.add',
  'records.update',
  'records.get',
  'links.findBare',
  'links.mention',
  'sites.list',
  'sites.add',
  'sites.update',
  'sites.remove',
  'sites.move',
  'journal.setUpWeek',
  'study.get',
  'study.setUp',
  'terms.collect',
  'terms.update',
  'terms.forPage',
  'terms.get',
  'terms.list',
  'terms.removeFromPage',
  'terms.delete',
  'terms.restore',
  'journal.setWeekTitle',
  'journal.editedPages',
  'history.dayChanges',
  'journal.month',
  'journal.year',
  'journal.convertPreview',
  'journal.convert',
  'topics.view',
  'topics.list',
  'topics.create',
  'topics.update',
  'topics.move',
  'topics.delete',
  'trash.list',
  'trash.purge',
  'recovery.save',
  'recovery.list',
  'recovery.discard',
  'uiState.load',
  'uiState.save',
  'theme.get',
  'theme.set',
  'pageZoom.get',
  'pageZoom.set',
  'findOptions.get',
  'findOptions.set',
  'editedPages.get',
  'editedPages.set',
  'spellcheck.get',
  'spellcheck.set',
  'spellcheck.addWord',
  'spellcheck.removeWord',
  'spellcheck.replace',
  'translation.get',
  'translation.set',
  'translation.translate',
  'shortcuts.get',
  'shortcuts.set',
  'edit.run',
  'clipboard.copyBlockLink',
  'clipboard.writeText',
  'clipboard.copyImageBlock',
  'clipboard.readBlocks',
  'deepLinks.ready',
  'dev.saveClipboardSample',
] as const satisfies readonly OperationName[];
type Missing = Exclude<OperationName, (typeof OPERATION_NAMES)[number]>;
const complete: Missing extends never ? true : Missing = true;
void complete;

/** Operations answered by the main process itself; every other operation goes to the worker. */
export const MAIN_OPERATIONS = [
  'recovery.save',
  'recovery.list',
  'recovery.discard',
  'uiState.load',
  'uiState.save',
  'theme.get',
  'theme.set',
  'pageZoom.get',
  'pageZoom.set',
  'findOptions.get',
  'findOptions.set',
  'editedPages.get',
  'editedPages.set',
  'spellcheck.get',
  'spellcheck.set',
  'spellcheck.addWord',
  'spellcheck.removeWord',
  'spellcheck.replace',
  'translation.get',
  'translation.set',
  'translation.translate',
  'shortcuts.get',
  'shortcuts.set',
  'edit.run',
  'clipboard.copyBlockLink',
  'clipboard.writeText',
  'clipboard.copyImageBlock',
  'clipboard.readBlocks',
  'deepLinks.ready',
  'dev.saveClipboardSample',
  'assets.choose',
  'import.notion',
  'import.notionRepair',
  'import.markdown',
  'import.csvChoose',
  'import.csv',
  'archive.export',
  'archive.open',
  'backup.create',
  'backup.restore',
  'backup.restoreEncrypted',
  'lock.status',
  'lock.unlock',
  'lock.lockNow',
  'lock.newRecoveryKey',
  'lock.enable',
  'lock.disable',
  'lock.changePassword',
  'lock.checkPassword',
  'lock.setRecoveryKey',
  'lock.saveRecoveryKey',
  'lock.settings',
  'workspace.list',
  'workspace.switch',
  'assets.saveCopy',
  'assets.showInFolder',
  'assets.copyImage',
  'previews.fetch',
  'player.open',
  'links.open',
  'links.browsers',
  'links.openIn',
  'web.show',
  'web.navigate',
  'web.command',
  'web.find',
  'web.stopFind',
  'web.close',
  'web.snapshot',
  'web.clearData',
  'menu.popup',
] as const;
export type MainOperationName = (typeof MAIN_OPERATIONS)[number];
export type WorkerOperationName = Exclude<OperationName, MainOperationName>;

/** History and loading, and zoom (PLAN.md P13.3), which Chromium keeps per site in the private
 * session. */
export const WEB_TAB_COMMANDS = [
  'back',
  'forward',
  'reload',
  'stop',
  'zoomIn',
  'zoomOut',
  'zoomReset',
] as const;
export type WebTabCommand = (typeof WEB_TAB_COMMANDS)[number];

/** Where a web tab's page is drawn, in the window's CSS pixels. */
export interface WebTabBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a web tab shows (PLAN.md P12.2), sent whenever it changes. */
export interface WebTabStatus {
  tabId: string;
  url: string;
  title: string;
  /** The site's icon as a data URL (the app's own page loads nothing from the web). */
  favicon?: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The page could not be opened; MyNote draws its own error page. */
  error?: { code: number; description: string; url: string };
  /** The page's zoom factor (1 when it is not loaded). */
  zoom: number;
}

/** Match case, whole words and every accent, in Ctrl+F and Ctrl+K (PLAN.md P13.5b). */
export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
  matchAccents: boolean;
}

export const NO_FIND_OPTIONS: FindOptions = {
  matchCase: false,
  wholeWord: false,
  matchAccents: false,
};

/** Spellcheck on this device (PLAN.md P13.6), kept in `settings.json`. */
export interface SpellcheckSettings {
  enabled: boolean;
  /** Language codes from Electron's list, in the order chosen. */
  languages: string[];
}

/** Whether Windows can check a language: `loading` until Chromium says. */
export type SpellcheckLanguageStatus = 'ready' | 'unavailable' | 'loading';

export interface SpellcheckState extends SpellcheckSettings {
  /** Every language code Electron knows. Windows checks those it has installed; the others would
   * need a download, which MyNote never makes. */
  available: string[];
  status: Record<string, SpellcheckLanguageStatus>;
  /** The personal dictionary, sorted. */
  words: string[];
}

/** At most this many spellcheck languages at once. */
export const MAX_SPELLCHECK_LANGUAGES = 8;

export const EDIT_COMMANDS = ['cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll'] as const;
export type EditCommand = (typeof EDIT_COMMANDS)[number];

/** A right-click the page did not handle itself (PLAN.md P13.6), from Chromium's context menu
 * parameters. Coordinates are the window's CSS pixels. */
export interface TextMenuEvent {
  x: number;
  y: number;
  editable: boolean;
  /** The misspelt word under the pointer, or empty. */
  misspelledWord: string;
  suggestions: string[];
  /** Some text is selected. */
  selection: boolean;
  can: Record<EditCommand, boolean>;
}

export type WebTabEvent =
  | { kind: 'status'; status: WebTabStatus }
  /** A page asked for a new window (`window.open`, a target-blank link): a web tab instead. */
  | { kind: 'open'; url: string; front: boolean }
  /** A key for MyNote pressed while a web page had the keyboard (Ctrl+T, Ctrl+W, …). */
  | {
      kind: 'key';
      key: string;
      code: string;
      ctrl: boolean;
      shift: boolean;
      alt: boolean;
      meta: boolean;
    }
  /** The page's zoom was changed by a key or Ctrl+scroll in the page: show the indicator. */
  | { kind: 'zoomed'; tabId: string }
  /** Where a find in the page stands (PLAN.md P13.5): the current match from 1, of `total`. */
  | { kind: 'found'; tabId: string; current: number; total: number }
  /** Translate was asked in a web page while translation is off: open its setting (§14.6). */
  | { kind: 'translationOff' };

/** A browser that can open links as one of its profiles (PLAN.md P12.1). */
/** One item of a native menu (`menu.popup`). */
export interface NativeMenuItem {
  id: string;
  label: string;
  disabled?: boolean;
  /** A separator line above this item. */
  separated?: boolean;
  /** A grey heading line above this item. */
  heading?: string;
  /** A round picture (a PNG data URL) or a coloured dot (`#rrggbb`) before the label. */
  picture?: string;
  color?: string;
}

export interface BrowserChoice {
  id: 'chrome' | 'edge' | 'brave';
  name: string;
  profiles: { token: string; name: string; color: string; picture?: string }[];
  /** Its incognito (Chrome, Brave) or InPrivate (Edge) window. */
  private: { token: string; label: string };
}

/**
 * Worker operations only the main process calls (the asset protocol, the file dialog, previews).
 * They are not in the preload's allow-list and have no payload schema, so the renderer cannot
 * reach them.
 */
export interface InternalOperations {
  'assets.import': { payload: { path: string; source: 'file' }; result: AssetInfo };
  'assets.store': { payload: { bytes: Uint8Array; source: 'preview' }; result: AssetInfo };
  /** Where an asset's file is; an encrypted one must be read with `assets.read` instead. */
  'assets.locate': {
    payload: { id: string };
    result: { path: string; mediaType: string; size: number; encrypted: boolean } | null;
  };
  /** An asset's plain bytes (decrypted when the workspace is encrypted), checked against its hash. */
  'assets.read': {
    payload: { id: string };
    result: { bytes: Uint8Array; mediaType: string; size: number } | null;
  };
  /** Imports the Notion export at `path` (a ZIP) at the end of the workspace's top level. */
  'import.notionExport': { payload: { path: string; name: string }; result: ImportResult };
  /** Reads the Notion export at `path` again and repairs the blocks imported from it. */
  'import.notionRepairExport': { payload: { path: string }; result: NotionRepairResult };
  /** Imports Markdown: a folder, one ZIP, or files from one folder. */
  'import.markdownFiles': {
    payload: { paths: string[]; kind: 'files' | 'folder' | 'zip'; name: string };
    result: ImportResult;
  };
  /** Reads the CSV at `path` for its columns and first rows. */
  'import.csvPreview': { payload: { path: string }; result: CsvPreview };
  /** Writes the whole workspace as an archive at `path`. */
  'archive.write': { payload: { path: string; app: string }; result: ArchiveSummary };
  /**
   * Builds a new workspace in the empty folder `dir` from the archive at `path`. A workspace ID
   * in `knownWorkspaceIds` is replaced with a new one.
   */
  'archive.restore': {
    payload: { path: string; dir: string; knownWorkspaceIds: string[] };
    result: ArchiveSummary & { workspaceId: string; newWorkspaceId: boolean };
  };
  /** Backs the workspace up into a new folder inside `parent`. */
  'backup.write': {
    payload: { parent: string; app: string };
    result: ArchiveSummary & { dir: string; missingAssets: number };
  };
  /**
   * Restores the backup folder `source` into the empty folder `dir` as a new workspace. An
   * encrypted backup opens with this workspace's key when they share it, else with `password`.
   */
  'backup.restoreFolder': {
    payload: { source: string; dir: string; knownWorkspaceIds: string[]; password?: string };
    result: ArchiveSummary & { workspaceId: string; newWorkspaceId: boolean };
  };
  /** Whether a backup is encrypted, and whether it opens (same key, or with `password`). */
  'backup.inspect': {
    payload: { source: string; password?: string };
    result: { encrypted: boolean; opens: boolean };
  };
  /** Whether the workspace is encrypted, and whether it is unlocked. Answered while locked. */
  'lock.status': {
    payload: Record<string, never>;
    result: { encrypted: boolean; unlocked: boolean };
  };
  /** Unlocks and opens the workspace; answers the key the main process seals recovery files with. */
  'lock.unlock': {
    payload: { secret: LockSecret };
    result: { recoveryFilesKey: Uint8Array | null };
  };
  /** Closes the workspace and drops its keys (only when it is encrypted). */
  'lock.lock': { payload: Record<string, never>; result: null };
  'lock.newRecoveryKey': { payload: Record<string, never>; result: string };
  'lock.enable': {
    payload: { password: string; recoveryKey: string };
    result: { skippedFiles: number; recoveryFilesKey: Uint8Array };
  };
  'lock.disable': { payload: { password: string }; result: { skippedFiles: number } };
  'lock.change': { payload: { current: LockSecret; next: string }; result: null };
  'lock.check': { payload: { password: string }; result: boolean };
  'lock.setRecoveryKey': { payload: { password: string; recoveryKey: string }; result: null };
  /** Imports the CSV at `path` as a page holding a database. */
  'import.csvFile': {
    payload: { path: string; name: string; choices: CsvChoices };
    result: ImportResult;
  };
}
export type InternalOperationName = keyof InternalOperations;

export type Payload<K extends OperationName> = Operations[K]['payload'];
export type Result<K extends OperationName> = Operations[K]['result'];

/**
 * What the preload exposes on `window.mynote`: `call` for the named operations above (anything
 * else is refused in the preload and again in the main process), and the two main → renderer events.
 */
export interface MyNoteBridge {
  call<K extends OperationName>(op: K, payload: Payload<K>): Promise<BridgeResult<Result<K>>>;
  /** Registers the function the main process calls before the window closes. */
  onFlushRequest(handler: () => Promise<void>): void;
  /** Registers the handler for deep links (§9.1). */
  onDeepLink(handler: (event: DeepLinkEvent) => void): void;
  /** Registers the handler for progress while the password lock is turned on or off. */
  onLockProgress(handler: (progress: LockProgress) => void): void;
  /** Registers the handler for web tab events (PLAN.md P12.2). */
  onWebTab(handler: (event: WebTabEvent) => void): void;
  /** Registers the handler for right-clicks the page left to MyNote's text menu (PLAN.md P13.6). */
  onTextMenu(handler: (event: TextMenuEvent) => void): void;
}

/** Messages between the main process and the data worker (structured clone). */
export type WorkerRequest =
  | {
      kind: 'request';
      id: number;
      op: WorkerOperationName | InternalOperationName;
      payload: unknown;
    }
  | { kind: 'shutdown' };

export type WorkerMessage =
  | { kind: 'response'; id: number; result: BridgeResult<unknown> }
  | { kind: 'progress'; progress: LockProgress }
  | { kind: 'ready' }
  | { kind: 'closed' };
