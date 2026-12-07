-- Hand-written custom migration: a trigger body with several statements must reach SQLite intact.
CREATE TRIGGER `items_audit` AFTER INSERT ON `items` BEGIN
  INSERT INTO `item_log` (`item_id`, `kind`) VALUES (new.id, 'insert');
  INSERT INTO `item_log` (`item_id`, `kind`) VALUES (new.id, 'audit');
END;
--> statement-breakpoint
CREATE VIRTUAL TABLE `items_fts` USING fts5(title, content='items', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
--> statement-breakpoint
CREATE TRIGGER `items_fts_insert` AFTER INSERT ON `items` BEGIN
  INSERT INTO `items_fts`(rowid, title) VALUES (new.id, new.title);
END;
