CREATE TABLE `block_history` (
	`block_id` text NOT NULL,
	`day` text NOT NULL,
	`page_id` text NOT NULL,
	`kind` text NOT NULL,
	`before` text,
	PRIMARY KEY(`block_id`, `day`)
);
--> statement-breakpoint
CREATE INDEX `block_history_page` ON `block_history` (`page_id`,`day`);--> statement-breakpoint
CREATE INDEX `block_history_day` ON `block_history` (`day`);