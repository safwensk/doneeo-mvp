CREATE TABLE `confirmed_plan_templates` (
	`source_key` text PRIMARY KEY NOT NULL,
	`signature` text NOT NULL,
	`definition_json` text NOT NULL,
	`confirmed_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `confirmed_plan_templates_signature_idx` ON `confirmed_plan_templates` (`signature`,`confirmed_at`,`source_key`);