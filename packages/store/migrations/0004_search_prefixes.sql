-- Search indexes (ARCHITECTURE.md §6.9). `blocks_fts` is rebuilt with prefix indexes, so a short
-- word typed (every query word is a prefix) reads one index entry instead of merging every word
-- that starts with it. `blocks_fts_exact` keeps accents, for queries whose words are all typed
-- with accents. Both read blocks.search_text; the triggers keep both in step per row.
DROP TABLE `blocks_fts`;
--> statement-breakpoint
CREATE VIRTUAL TABLE `blocks_fts` USING fts5(
  search_text,
  content = 'blocks',
  content_rowid = 'seq',
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '1 2 3 4 5 6'
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `blocks_fts_exact` USING fts5(
  search_text,
  content = 'blocks',
  content_rowid = 'seq',
  tokenize = 'unicode61 remove_diacritics 0',
  prefix = '1 2 3 4 5 6'
);
--> statement-breakpoint
DROP TRIGGER `blocks_fts_insert`;
--> statement-breakpoint
DROP TRIGGER `blocks_fts_delete`;
--> statement-breakpoint
DROP TRIGGER `blocks_fts_update`;
--> statement-breakpoint
CREATE TRIGGER `blocks_fts_insert` AFTER INSERT ON `blocks` BEGIN
  INSERT INTO blocks_fts(rowid, search_text) VALUES (new.seq, new.search_text);
  INSERT INTO blocks_fts_exact(rowid, search_text) VALUES (new.seq, new.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_fts_delete` AFTER DELETE ON `blocks` BEGIN
  INSERT INTO blocks_fts(blocks_fts, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
  INSERT INTO blocks_fts_exact(blocks_fts_exact, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_fts_update` AFTER UPDATE OF search_text ON `blocks` BEGIN
  INSERT INTO blocks_fts(blocks_fts, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
  INSERT INTO blocks_fts_exact(blocks_fts_exact, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
  INSERT INTO blocks_fts(rowid, search_text) VALUES (new.seq, new.search_text);
  INSERT INTO blocks_fts_exact(rowid, search_text) VALUES (new.seq, new.search_text);
END;
--> statement-breakpoint
INSERT INTO blocks_fts(blocks_fts) VALUES ('rebuild');
--> statement-breakpoint
INSERT INTO blocks_fts_exact(blocks_fts_exact) VALUES ('rebuild');
