CREATE TABLE `bases_mat_med` (
	`id` int AUTO_INCREMENT NOT NULL,
	`nome` varchar(120) NOT NULL,
	`fonte` enum('brasindice','simpro','tnumm','tabela_propria') NOT NULL,
	`base_preco` enum('pf','pmc','pmvg','auto','nao_aplica') NOT NULL DEFAULT 'pf',
	`percentual_padrao` decimal(7,2) NOT NULL DEFAULT '0.00',
	`descricao` varchar(500),
	`padrao_sistema` enum('sim','nao') NOT NULL DEFAULT 'nao',
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`atualizado_por_id` int,
	`atualizado_por_nome` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bases_mat_med_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_bases_mat_med_nome` UNIQUE(`nome`)
);
--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `brasindice_base_mat_med_id` int;--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `brasindice_base_preco` enum('pf','pmc','pmvg','auto','tabela_propria','nao_aplica');--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `brasindice_restrito_base_mat_med_id` int;--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `brasindice_restrito_base_preco` enum('pf','pmvg','tabela_propria');--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `brasindice_restrito_margem_deflator` decimal(7,2);--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `simpro_base_mat_med_id` int;--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `simpro_base_preco` enum('pf','pmc','pmvg','auto','tabela_propria','nao_aplica');--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `tnumm_base_mat_med_id` int;--> statement-breakpoint
ALTER TABLE `contrato_regras_auditoria` ADD `tnumm_base_preco` enum('pf','pmc','pmvg','auto','tabela_propria','nao_aplica');--> statement-breakpoint
CREATE INDEX `idx_bases_mat_med_fonte_ativo` ON `bases_mat_med` (`fonte`,`ativo`);