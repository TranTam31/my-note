CREATE TABLE `term_sources` (
	`term_id` text NOT NULL,
	`page_id` text NOT NULL,
	`block_id` text NOT NULL,
	PRIMARY KEY(`term_id`, `block_id`)
);
--> statement-breakpoint
CREATE INDEX `term_sources_page` ON `term_sources` (`page_id`);--> statement-breakpoint
-- Kept in step with each term's `props.contexts` by triggers (ARCHITECTURE.md §14.6), so every
-- write path (term operations, archives, restores) keeps it without code of its own. The WHEN
-- clauses leave every other type's writes alone.
CREATE TRIGGER `blocks_term_sources_insert` AFTER INSERT ON `blocks`
WHEN NEW.type = 'term'
BEGIN
  INSERT OR IGNORE INTO `term_sources` (`term_id`, `page_id`, `block_id`)
    SELECT NEW.id, json_extract(value, '$.pageId'), json_extract(value, '$.blockId')
    FROM json_each(NEW.props, '$.contexts')
    WHERE json_type(value, '$.pageId') = 'text' AND json_type(value, '$.blockId') = 'text';
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_term_sources_update` AFTER UPDATE OF `props`, `type` ON `blocks`
WHEN OLD.type = 'term' OR NEW.type = 'term'
BEGIN
  DELETE FROM `term_sources` WHERE `term_id` = OLD.id;
  INSERT OR IGNORE INTO `term_sources` (`term_id`, `page_id`, `block_id`)
    SELECT NEW.id, json_extract(value, '$.pageId'), json_extract(value, '$.blockId')
    FROM json_each(NEW.props, '$.contexts')
    WHERE NEW.type = 'term'
      AND json_type(value, '$.pageId') = 'text' AND json_type(value, '$.blockId') = 'text';
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_term_sources_delete` AFTER DELETE ON `blocks`
WHEN OLD.type = 'term'
BEGIN
  DELETE FROM `term_sources` WHERE `term_id` = OLD.id;
END;
--> statement-breakpoint
-- A live term's key is unique (§14.6). The store checks it first and says why; this index is the
-- last guard, and finds a term by its key. Queries repeat its WHERE terms to use it.
CREATE UNIQUE INDEX `blocks_term_keys` ON `blocks` (json_extract(`props`, '$.key'))
  WHERE `type` = 'term' AND `deleted_at` IS NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO `term_sources` (`term_id`, `page_id`, `block_id`)
  SELECT b.id, json_extract(j.value, '$.pageId'), json_extract(j.value, '$.blockId')
  FROM `blocks` b, json_each(b.props, '$.contexts') j
  WHERE b.type = 'term'
    AND json_type(j.value, '$.pageId') = 'text' AND json_type(j.value, '$.blockId') = 'text';
