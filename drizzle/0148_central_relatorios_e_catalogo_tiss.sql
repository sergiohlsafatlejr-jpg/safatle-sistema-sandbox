CREATE TABLE `relatorios_assinaturas_automaticas` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`user_id` int NOT NULL,
	`nome_destinatario` varchar(255),
	`tipos_relatorios_json` json NOT NULL,
	`canal_entrega` varchar(20) NOT NULL DEFAULT 'email',
	`frequencia` enum('mensal','semanal') NOT NULL DEFAULT 'mensal',
	`dia_execucao` int NOT NULL DEFAULT 5,
	`hora_execucao` int NOT NULL DEFAULT 8,
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`ultima_competencia_enviada` varchar(30),
	`ultimo_envio_em` timestamp,
	`criado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `relatorios_assinaturas_automaticas_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `relatorios_entregas_log` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`user_id` int,
	`assinatura_id` int,
	`tipo_relatorio` varchar(60) NOT NULL,
	`competencia_referencia` varchar(30) NOT NULL,
	`canal` varchar(20) NOT NULL,
	`destino_mascarado` varchar(120),
	`chave_idempotencia` varchar(128) NOT NULL,
	`external_message_id` varchar(128),
	`status` enum('enviado','erro','ignorado') NOT NULL DEFAULT 'enviado',
	`detalhe_erro` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `relatorios_entregas_log_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_rel_entrega_idempotencia` UNIQUE(`chave_idempotencia`)
);
--> statement-breakpoint
CREATE TABLE `relatorios_inteligentes_gerados` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`tipo_relatorio` varchar(60) NOT NULL,
	`competencia_referencia` varchar(20) NOT NULL,
	`competencia_comparacao` varchar(20),
	`parametros_hash` varchar(64) NOT NULL,
	`snapshot_json` json NOT NULL,
	`feedback_json` json NOT NULL,
	`gerado_por_ia` int NOT NULL DEFAULT 1,
	`gerado_por_user_id` int,
	`canal_origem` varchar(30) NOT NULL DEFAULT 'portal',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `relatorios_inteligentes_gerados_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `catalogo_brasindice_simpro` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int,
	`fonte` enum('brasindice','simpro','tnumm') NOT NULL,
	`tipo_item` enum('medicamento','material','dieta','gas','outros') NOT NULL DEFAULT 'medicamento',
	`edicao` varchar(40) NOT NULL,
	`codigo` varchar(64) NOT NULL,
	`codigo_tuss` varchar(64),
	`codigo_ean` varchar(32),
	`codigo_tiss_tabela` varchar(8),
	`descricao` varchar(500) NOT NULL,
	`laboratorio` varchar(200),
	`apresentacao` varchar(255),
	`unidade` varchar(40),
	`fator_fracionamento` decimal(14,6) NOT NULL DEFAULT '1.000000',
	`valor_pf` decimal(14,4),
	`valor_pmc` decimal(14,4),
	`valor_pmvg` decimal(14,4),
	`valor_unitario_pf` decimal(14,4),
	`valor_unitario_pmc` decimal(14,4),
	`valor_unitario_pmvg` decimal(14,4),
	`vigencia_inicio` date NOT NULL,
	`vigencia_fim` date,
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`origem_arquivo` varchar(255),
	`importado_por_id` int,
	`importado_por_nome` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `catalogo_brasindice_simpro_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `xml_itens_auditoria_tiss` (
	`id` int AUTO_INCREMENT NOT NULL,
	`arquivo_id` int NOT NULL,
	`sequencial_item` int NOT NULL,
	`estabelecimento_id` int,
	`convenio_id` int,
	`numero_guia_prestador` varchar(50),
	`numero_guia_operadora` varchar(50),
	`codigo_tabela` varchar(8),
	`codigo_item` varchar(50) NOT NULL,
	`unidade_medida` varchar(20),
	`reducao_acrescimo` decimal(10,4),
	`hora_inicial` varchar(12),
	`hora_final` varchar(12),
	`via_acesso` varchar(8),
	`tecnica_utilizada` varchar(8),
	`carater_atendimento` varchar(8),
	`data_inicio_faturamento` varchar(16),
	`data_final_faturamento` varchar(16),
	`data_registro_transacao` varchar(16),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `xml_itens_auditoria_tiss_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_xml_iat_arquivo_seq` UNIQUE(`arquivo_id`,`sequencial_item`)
);
--> statement-breakpoint
CREATE INDEX `idx_rel_assinatura_estab_ativo` ON `relatorios_assinaturas_automaticas` (`estabelecimento_id`,`ativo`);--> statement-breakpoint
CREATE INDEX `idx_rel_assinatura_user` ON `relatorios_assinaturas_automaticas` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_rel_entrega_estab_created` ON `relatorios_entregas_log` (`estabelecimento_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_rel_int_estab_tipo_comp` ON `relatorios_inteligentes_gerados` (`estabelecimento_id`,`tipo_relatorio`,`competencia_referencia`);--> statement-breakpoint
CREATE INDEX `idx_rel_int_estab_hash` ON `relatorios_inteligentes_gerados` (`estabelecimento_id`,`parametros_hash`);--> statement-breakpoint
CREATE INDEX `idx_cat_bs_fonte_codigo` ON `catalogo_brasindice_simpro` (`fonte`,`codigo`,`vigencia_inicio`);--> statement-breakpoint
CREATE INDEX `idx_cat_bs_tuss` ON `catalogo_brasindice_simpro` (`codigo_tuss`);--> statement-breakpoint
CREATE INDEX `idx_cat_bs_ean` ON `catalogo_brasindice_simpro` (`codigo_ean`);--> statement-breakpoint
CREATE INDEX `idx_cat_bs_estab_fonte_edicao` ON `catalogo_brasindice_simpro` (`estabelecimento_id`,`fonte`,`edicao`);--> statement-breakpoint
CREATE INDEX `idx_cat_bs_vigencia_ativo` ON `catalogo_brasindice_simpro` (`fonte`,`ativo`,`vigencia_inicio`);--> statement-breakpoint
CREATE INDEX `idx_xml_iat_estab_guia_item` ON `xml_itens_auditoria_tiss` (`estabelecimento_id`,`numero_guia_prestador`,`codigo_item`);--> statement-breakpoint
CREATE INDEX `idx_xml_iat_convenio_guia` ON `xml_itens_auditoria_tiss` (`convenio_id`,`numero_guia_prestador`);--> statement-breakpoint
CREATE INDEX `idx_xml_iat_arquivo` ON `xml_itens_auditoria_tiss` (`arquivo_id`);