CREATE TABLE `job_learning_observations` (
	`work_case_id` text NOT NULL,
	`stage` text NOT NULL,
	`case_id` text NOT NULL,
	`state_version` integer NOT NULL,
	`outcome` text NOT NULL,
	`observation_json` text NOT NULL,
	`observed_at` text NOT NULL,
	PRIMARY KEY(`work_case_id`, `stage`),
	FOREIGN KEY (`work_case_id`) REFERENCES `work_cases`(`work_case_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "learning_observation_stage_check" CHECK("job_learning_observations"."stage" IN ('intake','local_plan','architect','plan_review','plan_confirmed')),
	CONSTRAINT "learning_observation_state_version_check" CHECK("job_learning_observations"."state_version" > 0),
	CONSTRAINT "learning_observation_outcome_check" CHECK("job_learning_observations"."outcome" IN ('needs_information','blocked','ready','confirmed'))
);
--> statement-breakpoint
CREATE INDEX `job_learning_observations_latest_idx` ON `job_learning_observations` (`stage`,`observed_at`,`case_id`);--> statement-breakpoint
CREATE TABLE `learning_job_sheets` (
	`case_id` text PRIMARY KEY NOT NULL,
	`external_id` text NOT NULL,
	`content_hash` text NOT NULL,
	`title` text NOT NULL,
	`request_text` text NOT NULL,
	`tasks_json` text NOT NULL,
	`examples_json` text NOT NULL,
	`imported_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `learning_job_sheets_external_id_unique` ON `learning_job_sheets` (`external_id`);--> statement-breakpoint
CREATE INDEX `learning_job_sheets_import_idx` ON `learning_job_sheets` (`imported_at`,`external_id`);--> statement-breakpoint
CREATE TABLE `learning_sheet_question_hints` (
	`case_id` text NOT NULL,
	`action` text NOT NULL,
	`question_key` text NOT NULL,
	PRIMARY KEY(`case_id`, `action`, `question_key`),
	FOREIGN KEY (`case_id`) REFERENCES `learning_job_sheets`(`case_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `learning_sheet_question_hints_action_idx` ON `learning_sheet_question_hints` (`action`,`question_key`);