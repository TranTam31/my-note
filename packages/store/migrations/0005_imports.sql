CREATE TABLE `import_origins` (
	`import_run_id` text NOT NULL,
	`source_system` text NOT NULL,
	`source_id` text NOT NULL,
	`local_id` text NOT NULL,
	PRIMARY KEY(`import_run_id`, `source_system`, `source_id`),
	FOREIGN KEY (`import_run_id`) REFERENCES `import_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `import_origins_local` ON `import_origins` (`local_id`);--> statement-breakpoint
CREATE TABLE `import_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`name` text NOT NULL,
	`report` text NOT NULL,
	`created_at` integer NOT NULL
);
