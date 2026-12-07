CREATE TABLE `planner_ai_attempts` (
	`work_case_id` text NOT NULL,
	`scope_fingerprint` text NOT NULL,
	`claimed_at` text NOT NULL,
	PRIMARY KEY(`work_case_id`, `scope_fingerprint`),
	FOREIGN KEY (`work_case_id`) REFERENCES `work_cases`(`work_case_id`) ON UPDATE no action ON DELETE cascade
);
