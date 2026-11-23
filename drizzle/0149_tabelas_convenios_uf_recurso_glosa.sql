CREATE TABLE `contrato_regras_auditoria` (
	`id` int AUTO_INCREMENT NOT NULL,
	`contrato_id` int NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`convenio_id` int NOT NULL,
	`mat_med_base_preco` enum('pf','pmc','pmvg','auto') NOT NULL DEFAULT 'pf',
	`brasindice_margem_deflator` decimal(7,2) NOT NULL DEFAULT '0.00',
	`simpro_margem_deflator` decimal(7,2) NOT NULL DEFAULT '0.00',
	`tnumm_margem_deflator` decimal(7,2) NOT NULL DEFAULT '0.00',
	`priorizar_tabela_fixa_sobre_catalogo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`prazo_envio_dias` int,
	`alerta_preventivo_percentual` int NOT NULL DEFAULT 80,
	`permite_acrescimo_urgencia` enum('sim','nao') NOT NULL DEFAULT 'nao',
	`percentual_acrescimo_urgencia` decimal(6,2) NOT NULL DEFAULT '30.00',
	`hora_inicio_noturno` varchar(5) NOT NULL DEFAULT '22:00',
	`hora_fim_noturno` varchar(5) NOT NULL DEFAULT '07:00',
	`horario_especial_fds` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`aplica_acrescimo_em` enum('todos_procedimentos','honorarios_e_sadt','consultas_ps') NOT NULL DEFAULT 'honorarios_e_sadt',
	`origem_configuracao` enum('manual','inferido_pdf','padrao_sistema') NOT NULL DEFAULT 'padrao_sistema',
	`observacoes_regra` varchar(1000),
	`atualizado_por_id` int,
	`atualizado_por_nome` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `contrato_regras_auditoria_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_cra_contrato_id` UNIQUE(`contrato_id`)
);
--> statement-breakpoint
CREATE TABLE `recursos_glosa_conciliacao_justificativas` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimentoId` int NOT NULL,
	`conciliacaoId` int NOT NULL,
	`numeroGuia` varchar(50) NOT NULL,
	`codigoProcedimento` varchar(50),
	`justificativa` text NOT NULL,
	`valorRecurso` decimal(12,2),
	`classificacaoGlosa` varchar(30) NOT NULL DEFAULT 'recursar',
	`origemSugestao` varchar(30) NOT NULL DEFAULT 'manual',
	`atualizadoPorId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `recursos_glosa_conciliacao_justificativas_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_rg_conc_id` UNIQUE(`estabelecimentoId`,`conciliacaoId`)
);
--> statement-breakpoint
ALTER TABLE `convenios` ADD `tipo_tabela_mat_med` enum('tabela_propria','brasindice_simpro','hibrida','somente_brasindice','somente_simpro') DEFAULT 'hibrida' NOT NULL;--> statement-breakpoint
ALTER TABLE `convenios` ADD `categoria_hospital_padrao` varchar(20);--> statement-breakpoint
ALTER TABLE `estabelecimentos` ADD `uf` varchar(2) DEFAULT 'GO';--> statement-breakpoint
ALTER TABLE `tabelasPreco` ADD `codigoAlternativo` varchar(50);--> statement-breakpoint
ALTER TABLE `catalogo_brasindice_simpro` ADD `uf` varchar(2) DEFAULT 'BR' NOT NULL;--> statement-breakpoint
ALTER TABLE `catalogo_brasindice_simpro` ADD `aliquota_icms` decimal(5,2);--> statement-breakpoint
ALTER TABLE `catalogo_brasindice_simpro` ADD `restrito_hospitalar` enum('sim','nao') DEFAULT 'nao' NOT NULL;--> statement-breakpoint
ALTER TABLE `catalogo_brasindice_simpro` ADD `generico` enum('sim','nao') DEFAULT 'nao' NOT NULL;--> statement-breakpoint
ALTER TABLE `catalogo_brasindice_simpro` ADD `registro_anvisa` varchar(32);--> statement-breakpoint
ALTER TABLE `catalogo_brasindice_simpro` ADD `lista_pis_cofins` varchar(16);--> statement-breakpoint
CREATE INDEX `idx_cra_estab_convenio` ON `contrato_regras_auditoria` (`estabelecimento_id`,`convenio_id`);--> statement-breakpoint
CREATE INDEX `idx_rg_conc_guia` ON `recursos_glosa_conciliacao_justificativas` (`estabelecimentoId`,`numeroGuia`);--> statement-breakpoint
CREATE INDEX `idx_cat_bs_fonte_uf_codigo` ON `catalogo_brasindice_simpro` (`fonte`,`uf`,`codigo`,`vigencia_inicio`);