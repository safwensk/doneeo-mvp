ALTER TABLE `job_learning_cases` ADD `review_examples_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `job_learning_cases` ADD `reviewed_at` text;