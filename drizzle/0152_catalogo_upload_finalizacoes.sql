CREATE TABLE `catalogo_upload_finalizacoes` (
	`session_id` varchar(48) NOT NULL,
	`user_id` int NOT NULL,
	`estabelecimento_id` int,
	`manifest_hash` varchar(64) NOT NULL,
	`execution_id` varchar(48) NOT NULL,
	`metadata_json` text NOT NULL,
	`parts_json` text NOT NULL,
	`estado` enum('processando','terminal','incerto') NOT NULL DEFAULT 'processando',
	`expires_at` bigint NOT NULL,
	`started_at` bigint NOT NULL,
	`finished_at` bigint,
	`response_status` int,
	`response_json` text,
	`response_hash` varchar(64),
	`updated_at` bigint NOT NULL,
	CONSTRAINT `catalogo_upload_finalizacoes_session_id` PRIMARY KEY(`session_id`),
	CONSTRAINT `uq_cuf_execution` UNIQUE(`execution_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_cuf_user_scope` ON `catalogo_upload_finalizacoes` (`user_id`,`estabelecimento_id`);