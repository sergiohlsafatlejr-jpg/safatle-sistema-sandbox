CREATE TABLE `convenio_estabelecimento_config` (
	`id` int AUTO_INCREMENT NOT NULL,
	`convenio_id` int NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`codigo_interno` varchar(50),
	`modo_fechamento` enum('mes_civil','regra_fixa','calendario_mensal') NOT NULL DEFAULT 'mes_civil',
	`periodicidade_fechamento` enum('mensal','quinzenal') NOT NULL DEFAULT 'mensal',
	`dia_fechamento_1` int,
	`dia_fechamento_2` int,
	`sla_minimo_hospital_horas` int NOT NULL DEFAULT 60,
	`prazo_vencimento_guia_dias` int NOT NULL DEFAULT 25,
	`prazo_recurso_glosa` int NOT NULL DEFAULT 30,
	`tipo_tabela_mat_med` enum('tabela_propria','brasindice_simpro','hibrida','somente_brasindice','somente_simpro') NOT NULL DEFAULT 'hibrida',
	`categoria_hospital_padrao` varchar(20),
	`observacoes` text,
	`atualizado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `convenio_estabelecimento_config_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_conv_estab_cfg` UNIQUE(`convenio_id`,`estabelecimento_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_conv_estab_cfg_estab_ativo` ON `convenio_estabelecimento_config` (`estabelecimento_id`,`ativo`);
--> statement-breakpoint
CREATE TABLE `convenio_planos` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`convenio_id` int NOT NULL,
	`codigo` varchar(50),
	`subplano` varchar(120),
	`categoria` varchar(80),
	`nome` varchar(120) NOT NULL,
	`acomodacao_padrao` enum('enfermaria','apartamento','uti','ambulatorial','outros') NOT NULL DEFAULT 'enfermaria',
	`fator_honorarios` decimal(6,4) NOT NULL DEFAULT '1.0000',
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`atualizado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `convenio_planos_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_conv_plano_estab_conv_nome` UNIQUE(`estabelecimento_id`,`convenio_id`,`nome`)
);
--> statement-breakpoint
CREATE INDEX `idx_conv_plano_estab_conv` ON `convenio_planos` (`estabelecimento_id`,`convenio_id`,`ativo`);
--> statement-breakpoint
CREATE TABLE `edicoes_tabela_preco` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int,
	`nome` varchar(160) NOT NULL,
	`tipo` enum('procedimentos','diarias','taxas','mat_med') NOT NULL,
	`fonte` enum('cbhpm','amb','tuss','tabela_propria') NOT NULL DEFAULT 'tabela_propria',
	`versao` varchar(40),
	`vigencia_inicio` date NOT NULL,
	`descricao` varchar(500),
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`atualizado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `edicoes_tabela_preco_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_edicao_tab_estab_tipo_ativo` ON `edicoes_tabela_preco` (`estabelecimento_id`,`tipo`,`ativo`);
--> statement-breakpoint
CREATE INDEX `idx_edicao_tab_nome` ON `edicoes_tabela_preco` (`nome`);
--> statement-breakpoint
CREATE TABLE `edicoes_tabela_preco_itens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`edicao_tabela_id` int NOT NULL,
	`codigo` varchar(50) NOT NULL,
	`codigo_alternativo` varchar(50),
	`nome` varchar(500) NOT NULL,
	`grupo_especialidade` varchar(120),
	`porte` varchar(40),
	`numero_auxiliares` int,
	`uco` decimal(12,4),
	`filme_m2` decimal(10,4),
	`valor_porte_anestesico` decimal(12,2),
	`valor_base` decimal(12,2) NOT NULL,
	`unidade` varchar(40),
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `edicoes_tabela_preco_itens_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_edicao_item_edicao_codigo` ON `edicoes_tabela_preco_itens` (`edicao_tabela_id`,`codigo`);
--> statement-breakpoint
CREATE INDEX `idx_edicao_item_edicao_alt` ON `edicoes_tabela_preco_itens` (`edicao_tabela_id`,`codigo_alternativo`);
--> statement-breakpoint
CREATE INDEX `idx_edicao_item_edicao_grupo` ON `edicoes_tabela_preco_itens` (`edicao_tabela_id`,`grupo_especialidade`);
--> statement-breakpoint
CREATE TABLE `convenio_tabelas_vinculo` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`convenio_id` int NOT NULL,
	`plano_id` int,
	`contrato_id` int,
	`edicao_tabela_id` int NOT NULL,
	`tipo_item` enum('procedimentos','diarias','taxas','mat_med') NOT NULL,
	`fator_ch` decimal(10,4),
	`fator_uco` decimal(10,4),
	`valor_filme` decimal(10,4),
	`percentual_ajuste` decimal(7,2) NOT NULL DEFAULT '0.00',
	`vigencia_inicio` date NOT NULL,
	`prioridade` int NOT NULL DEFAULT 10,
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`observacoes` varchar(500),
	`atualizado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `convenio_tabelas_vinculo_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_conv_tab_vinc_estab_conv_tipo` ON `convenio_tabelas_vinculo` (`estabelecimento_id`,`convenio_id`,`tipo_item`,`ativo`);
--> statement-breakpoint
CREATE INDEX `idx_conv_tab_vinc_edicao` ON `convenio_tabelas_vinculo` (`edicao_tabela_id`);
--> statement-breakpoint
CREATE TABLE `convenio_excecoes_preco` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`convenio_id` int NOT NULL,
	`plano_id` int,
	`escopo` enum('item','grupo_especialidade','tipo_atendimento') NOT NULL DEFAULT 'item',
	`tipo_item` enum('procedimentos','diarias','taxas','mat_med') NOT NULL,
	`codigo_item` varchar(50),
	`grupo_especialidade` varchar(120),
	`tipo_atendimento` enum('internacao','ps','ambulatorial','sadt'),
	`modo_calculo` enum('valor_fixo','percentual_ajuste','nao_coberto') NOT NULL DEFAULT 'valor_fixo',
	`valor_fixo` decimal(12,2),
	`percentual_ajuste` decimal(7,2),
	`vigencia_inicio` date NOT NULL,
	`motivo` varchar(500),
	`ativo` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`atualizado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `convenio_excecoes_preco_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_conv_exc_estab_conv_escopo` ON `convenio_excecoes_preco` (`estabelecimento_id`,`convenio_id`,`escopo`,`ativo`);
--> statement-breakpoint
CREATE INDEX `idx_conv_exc_codigo` ON `convenio_excecoes_preco` (`codigo_item`);
--> statement-breakpoint
CREATE TABLE `convenio_regras_vinculo` (
	`id` int AUTO_INCREMENT NOT NULL,
	`estabelecimento_id` int NOT NULL,
	`convenio_id` int NOT NULL,
	`plano_id` int,
	`regra_negocio_id` int NOT NULL,
	`ativo_no_convenio` enum('sim','nao') NOT NULL DEFAULT 'sim',
	`override_acao` enum('alerta','bloquear','sugerir_adicao','sugerir_remocao'),
	`override_prioridade` int,
	`override_observacao` varchar(500),
	`vigencia_inicio` date,
	`atualizado_por_id` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `convenio_regras_vinculo_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_conv_regra_vinc_estab_conv_regra` UNIQUE(`estabelecimento_id`,`convenio_id`,`regra_negocio_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_conv_regra_vinc_estab_conv` ON `convenio_regras_vinculo` (`estabelecimento_id`,`convenio_id`,`ativo_no_convenio`);
