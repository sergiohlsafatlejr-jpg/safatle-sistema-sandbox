DROP TABLE `contratos_tabelas_fechadas`;--> statement-breakpoint
DROP TABLE `contratos_tabelas_valores`;--> statement-breakpoint
DROP TABLE `demonstrativoItens`;--> statement-breakpoint
DROP TABLE `recebimento_unificado`;--> statement-breakpoint
DROP TABLE `retorno_tiss_unificado`;--> statement-breakpoint
DROP TABLE `staging_faturamento_easyvision`;--> statement-breakpoint
DROP TABLE `staging_faturamento_omni`;--> statement-breakpoint
DROP TABLE `staging_faturamento_promedico`;--> statement-breakpoint
DROP TABLE `staging_faturamento_warleine`;--> statement-breakpoint
DROP TABLE `atendimentos_historico`;--> statement-breakpoint
DROP TABLE `atendimentos_parados_staging`;--> statement-breakpoint
DROP TABLE `gesthor_atendimentos_staging`;--> statement-breakpoint
DROP TABLE `omni_atendimentos_staging`;--> statement-breakpoint
DROP TABLE `sincronizacao_log`;--> statement-breakpoint
DROP TABLE `stagion_faturado_urologico`;--> statement-breakpoint
ALTER TABLE `argumentosConvenio` DROP COLUMN `argumentoCustomizado`;--> statement-breakpoint
ALTER TABLE `argumentosConvenio` DROP COLUMN `vezesUtilizado`;--> statement-breakpoint
ALTER TABLE `argumentosConvenio` DROP COLUMN `vezesDeferido`;--> statement-breakpoint
ALTER TABLE `argumentosConvenio` DROP COLUMN `vezesIndeferido`;--> statement-breakpoint
ALTER TABLE `atendimentos` DROP COLUMN `tipoSaida`;--> statement-breakpoint
ALTER TABLE `conciliacao` DROP COLUMN `dadoTasyId`;--> statement-breakpoint
ALTER TABLE `conciliacao` DROP COLUMN `atendimentoTasy`;--> statement-breakpoint
ALTER TABLE `conciliacao` DROP COLUMN `dataTasy`;--> statement-breakpoint
ALTER TABLE `conciliacao` DROP COLUMN `pacienteTasy`;--> statement-breakpoint
ALTER TABLE `conciliacao` DROP COLUMN `dataDemo`;--> statement-breakpoint
ALTER TABLE `conciliacao` DROP COLUMN `pacienteDemo`;--> statement-breakpoint
ALTER TABLE `contratos` DROP COLUMN `docxUrl`;--> statement-breakpoint
ALTER TABLE `contratos` DROP COLUMN `docxKey`;--> statement-breakpoint
ALTER TABLE `historicoContestacoes` DROP COLUMN `taxaSucessoCalculada`;--> statement-breakpoint
ALTER TABLE `insightsIA` DROP COLUMN `codigoItemSugerido`;--> statement-breakpoint
ALTER TABLE `insightsIA` DROP COLUMN `descricaoItemSugerido`;--> statement-breakpoint
ALTER TABLE `insightsIA` DROP COLUMN `quantidadeSugerida`;--> statement-breakpoint
ALTER TABLE `lotes_faturamento` DROP COLUMN `excel_key`;--> statement-breakpoint
ALTER TABLE `tabelaCbhpm` DROP COLUMN `filmeRadiologico`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `dtReferencia`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `nmUsuario`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `dtAtualizacao`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `statusProt`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `tipoProt`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `docConvenio`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `stEntrada`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `dtInicio`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `dtFim`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `valoresRaw`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `vlProduzido`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `vlMedico`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `vlAmaior`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `tReceb`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `linhaOriginal`;--> statement-breakpoint
ALTER TABLE `tasy_faturado_staging` DROP COLUMN `parseNotas`;