export { StoreError, type StoreErrorCode } from './errors';
export { acquireWriterLock, LOCK_FILE, type WriterLock } from './lock';
export {
  applyKey,
  databaseInfo,
  DATABASE_FILE,
  openWorkspace,
  rekey,
  type DatabaseInfo,
  type OpenWorkspaceOptions,
  type SqliteConnection,
  type Workspace,
  type WorkspaceDb,
} from './workspace';
export * as schema from './schema';
