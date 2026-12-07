-- Full-text index over blocks.search_text (ARCHITECTURE.md §6.9). External content keyed by
-- blocks.seq; the triggers keep it in step per row. Used by search (P7), created now so the
-- schema is final. Each trigger is one statement: the breakpoints keep its body intact.
CREATE VIRTUAL TABLE `blocks_fts` USING fts5(
  search_text,
  content = 'blocks',
  content_rowid = 'seq',
  tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint
CREATE TRIGGER `blocks_fts_insert` AFTER INSERT ON `blocks` BEGIN
  INSERT INTO blocks_fts(rowid, search_text) VALUES (new.seq, new.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_fts_delete` AFTER DELETE ON `blocks` BEGIN
  INSERT INTO blocks_fts(blocks_fts, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_fts_update` AFTER UPDATE OF search_text ON `blocks` BEGIN
  INSERT INTO blocks_fts(blocks_fts, rowid, search_text) VALUES ('delete', old.seq, old.search_text);
  INSERT INTO blocks_fts(rowid, search_text) VALUES (new.seq, new.search_text);
END;
