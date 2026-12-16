CREATE TABLE `block_topics` (
	`block_id` text NOT NULL,
	`topic_id` text NOT NULL,
	PRIMARY KEY(`block_id`, `topic_id`)
);
--> statement-breakpoint
CREATE INDEX `block_topics_topic` ON `block_topics` (`topic_id`);--> statement-breakpoint
-- Kept in step with `blocks.props.topics` by triggers (ARCHITECTURE.md §14.3), so every write
-- path (editor batches, page operations, imports, restores) keeps it without code of its own. The
-- WHEN clauses keep untagged writes to one JSON lookup. The Journal's `topics` prop is the tree.
CREATE TRIGGER `blocks_topics_insert` AFTER INSERT ON `blocks`
WHEN NEW.type <> 'journal' AND json_type(NEW.props, '$.topics') = 'array'
BEGIN
  INSERT OR IGNORE INTO `block_topics` (`block_id`, `topic_id`)
    SELECT NEW.id, value FROM json_each(NEW.props, '$.topics') WHERE type = 'text';
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_topics_update` AFTER UPDATE OF `props`, `type` ON `blocks`
WHEN json_type(OLD.props, '$.topics') IS NOT NULL OR json_type(NEW.props, '$.topics') IS NOT NULL
BEGIN
  DELETE FROM `block_topics` WHERE `block_id` = OLD.id;
  INSERT OR IGNORE INTO `block_topics` (`block_id`, `topic_id`)
    SELECT NEW.id, value FROM json_each(NEW.props, '$.topics')
    WHERE NEW.type <> 'journal' AND json_type(NEW.props, '$.topics') = 'array' AND type = 'text';
END;
--> statement-breakpoint
CREATE TRIGGER `blocks_topics_delete` AFTER DELETE ON `blocks`
WHEN json_type(OLD.props, '$.topics') IS NOT NULL
BEGIN
  DELETE FROM `block_topics` WHERE `block_id` = OLD.id;
END;
--> statement-breakpoint
INSERT OR IGNORE INTO `block_topics` (`block_id`, `topic_id`)
  SELECT b.id, j.value FROM `blocks` b, json_each(b.props, '$.topics') j
  WHERE b.type <> 'journal' AND json_type(b.props, '$.topics') = 'array' AND j.type = 'text';
