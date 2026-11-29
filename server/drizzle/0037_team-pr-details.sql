CREATE TABLE `team_pr_details` (
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`part` text NOT NULL,
	`data` text NOT NULL,
	`read_at` integer NOT NULL,
	PRIMARY KEY(`repo`, `number`, `part`)
);
