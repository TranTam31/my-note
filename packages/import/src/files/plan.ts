// What every file importer produces (ARCHITECTURE.md §11.2): blocks with their final IDs, where
// they came from, and a report of everything changed or left out. Nothing here writes: a plan
// goes to the store's `writeImport` in one transaction.
import { createHash } from 'node:crypto';
import type { ZipArchive } from './zip';

/** A block to import, with its final ID and whole subtree; the store's `ImportBlock`. */
export interface ImportBlock {
  id: string;
  type: string;
  props: unknown;
  content: unknown;
  children: ImportBlock[];
  createdAt?: number | undefined;
}

export interface ImportOrigin {
  sourceSystem: string;
  sourceId: string;
  localId: string;
}

export type ImportIssueCode =
  | 'unsupported-type'
  | 'columns-flattened'
  | 'property-as-text'
  | 'value-simplified'
  | 'invalid-value'
  | 'missing-file'
  | 'missing-page'
  | 'unresolved-link'
  | 'file-skipped'
  | 'page-unreadable'
  | 'icon-dropped';

export interface ImportIssue {
  code: ImportIssueCode;
  message: string;
  count: number;
  /** Up to ten page titles, property or file names it concerns. */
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

export interface ImportPlan {
  roots: ImportBlock[];
  origins: ImportOrigin[];
  report: ImportReport;
}

/** The files of an import: a ZIP or a folder. Names are relative and use `/`. */
export interface ExportSource {
  readonly names: readonly string[];
  read(name: string): Promise<Uint8Array>;
}

export function zipExportSource(zip: ZipArchive): ExportSource {
  return {
    names: zip.entries.filter((e) => !e.isDirectory).map((e) => e.name),
    read: (name) => {
      const entry = zip.get(name);
      if (!entry) throw new Error(`No ${name} in the archive.`);
      return zip.read(entry);
    },
  };
}

/** A version 8 UUID from the run and a source key (the same shape as `migrationId`). */
export function deriveId(runId: string, key: string): string {
  const bytes = createHash('sha256')
    .update(`mynote-import\u0000${runId}\u0000${key}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Counts and issues as an import goes; each issue is listed once with its examples. */
export class ReportBuilder {
  private readonly issues = new Map<string, ImportIssue>();
  pages = 0;
  databases = 0;
  records = 0;
  blocks = 0;
  files = 0;

  add(code: ImportIssueCode, message: string, example?: string, count = 1): void {
    const key = `${code}\u0000${message}`;
    const issue = this.issues.get(key) ?? { code, message, count: 0, examples: [] };
    issue.count += count;
    if (example && issue.examples.length < 10 && !issue.examples.includes(example))
      issue.examples.push(example);
    this.issues.set(key, issue);
  }

  result(): ImportReport {
    return {
      pages: this.pages,
      databases: this.databases,
      records: this.records,
      blocks: this.blocks,
      files: this.files,
      issues: [...this.issues.values()],
    };
  }
}

/** "$1,200.00", "1.200,5", "12 %" → a number, or null. */
export function parseNumberText(text: string): number | null {
  let s = text.replace(/[^\d.,\-−]/g, '').replace('−', '-');
  if (!/\d/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if ((s.match(/\./g) ?? []).length > 1) {
    s = s.replace(/\./g, '');
  }
  const value = Number(s);
  return Number.isFinite(value) ? value : null;
}
