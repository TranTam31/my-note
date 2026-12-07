CREATE TABLE `applied_batches` (
	`batch_id` text PRIMARY KEY NOT NULL,
	`request_hash` text NOT NULL,
	`result` text NOT NULL,
	`applied_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `applied_batches_time` ON `applied_batches` (`applied_at`);--> statement-breakpoint
CREATE TABLE `block_links` (
	`source_id` text NOT NULL,
	`target_id` text NOT NULL,
	PRIMARY KEY(`source_id`, `target_id`)
);
--> statement-breakpoint
CREATE INDEX `block_links_target` ON `block_links` (`target_id`);--> statement-breakpoint
CREATE TABLE `blocks` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`type` text NOT NULL,
	`parent_id` text,
	`sort_key` text NOT NULL,
	`content` text,
	`props` text DEFAULT '{}' NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`parent_id`) REFERENCES `blocks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `blocks_id_unique` ON `blocks` (`id`);--> statement-breakpoint
CREATE INDEX `blocks_children` ON `blocks` (`parent_id`,`sort_key`);--> statement-breakpoint
CREATE INDEX `blocks_containers` ON `blocks` (`type`) WHERE type IN ('page', 'database');--> statement-breakpoint
CREATE INDEX `blocks_deleted` ON `blocks` (`deleted_at`) WHERE deleted_at IS NOT NULL;