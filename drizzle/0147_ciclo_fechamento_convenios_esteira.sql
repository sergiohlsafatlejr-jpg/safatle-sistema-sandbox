CREATE TABLE `convenio_calendario_fechamento` (
	`id` int AUTO_INCREMENT NOT NULL,
	`convenio_id` int NOT NULL,
	`estabelecimento_id` int,
	`competencia` varchar(7) NOT NULL,
	`janela` int NOT NULL DEFAULT 1,
	`data_inicio_periodo` date,
	`data_fechamento` date NOT NULL,
	`observacao` varchar(255),
	`atualizado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `convenio_calendario_fechamento_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_conv_cal_fechamento` UNIQUE(`convenio_id`,`competencia`,`janela`)
);
--> statement-breakpoint
ALTER TABLE `convenios` ADD `modo_fechamento` enum('mes_civil','regra_fixa','calendario_mensal') DEFAULT 'mes_civil' NOT NULL;--> statement-breakpoint
ALTER TABLE `convenios` ADD `periodicidade_fechamento` enum('mensal','quinzenal') DEFAULT 'mensal' NOT NULL;--> statement-breakpoint
ALTER TABLE `convenios` ADD `dia_fechamento_1` int;--> statement-breakpoint
ALTER TABLE `convenios` ADD `dia_fechamento_2` int;--> statement-breakpoint
ALTER TABLE `convenios` ADD `sla_minimo_hospital_horas` int DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE `convenios` ADD `prazo_vencimento_guia_dias` int DEFAULT 25 NOT NULL;--> statement-breakpoint
ALTER TABLE `fabrica_contas` ADD `competencia_origem` varchar(7);--> statement-breakpoint
ALTER TABLE `fabrica_contas` ADD `data_corte_origem` date;--> statement-breakpoint
ALTER TABLE `fabrica_contas` ADD `competencia_faturamento` varchar(7);--> statement-breakpoint
ALTER TABLE `fabrica_contas` ADD `janela_fechamento` int DEFAULT 1;--> statement-breakpoint
ALTER TABLE `fabrica_contas` ADD `data_corte_convenio` date;--> statement-breakpoint
ALTER TABLE `fabrica_contas` ADD `motivo_represamento_janela` enum('nenhum','atraso_hospital_pos_corte','atraso_hospital_sla_curto','atraso_esteira_safatle') DEFAULT 'nenhum' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_conv_cal_comp` ON `convenio_calendario_fechamento` (`convenio_id`,`competencia`);--> statement-breakpoint
CREATE INDEX `idx_conv_cal_estab` ON `convenio_calendario_fechamento` (`estabelecimento_id`);--> statement-breakpoint
CREATE INDEX `idx_fab_contas_comp_fat` ON `fabrica_contas` (`competencia_faturamento`,`data_corte_convenio`);