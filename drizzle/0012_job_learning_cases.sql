CREATE TABLE `job_learning_cases` (
	`case_id` text NOT NULL,
	`work_case_id` text NOT NULL,
	`requirement_ref` text NOT NULL,
	`features_json` text NOT NULL,
	`label_source` text DEFAULT 'customer_confirmed_plan' NOT NULL,
	`review_status` text DEFAULT 'pending' NOT NULL,
	`confirmed_at` text NOT NULL,
	`completed_at` text,
	`completion_source` text,
	PRIMARY KEY(`work_case_id`, `requirement_ref`),
	FOREIGN KEY (`work_case_id`) REFERENCES `work_cases`(`work_case_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_learning_cases_case_id_unique` ON `job_learning_cases` (`case_id`);--> statement-breakpoint
CREATE INDEX `job_learning_cases_review_idx` ON `job_learning_cases` (`review_status`,`confirmed_at`);