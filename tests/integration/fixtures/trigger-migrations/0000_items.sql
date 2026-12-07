CREATE TABLE `items` (
	`id` integer PRIMARY KEY NOT NULL,
	`title` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `item_log` (
	`item_id` integer NOT NULL,
	`kind` text NOT NULL
);
