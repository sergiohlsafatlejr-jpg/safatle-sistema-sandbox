# Migração 0149 — Tabelas de Preço Multi-Convênio, Catálogo UF/ICMS, Regras Contratuais e Esteira de Recurso de Glosa

- **Tag:** `0149_tabelas_convenios_uf_recurso_glosa`
- **Marker (`when`):** `1795218755190`
- **SQL SHA-256:** `29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23`
- **Pré-requisito obrigatório no ledger TiDB:** `0148_central_relatorios_e_catalogo_tiss` (`when: 1795218448268`)

## Objetos criados e colunas adicionadas (100% aditivos, zero FKs, zero DDL destrutiva)

- **Novas tabelas (2):**
  - `contrato_regras_auditoria` (isolada por `estabelecimento_id` + `convenio_id`, `UNIQUE(contrato_id)`)
  - `recursos_glosa_conciliacao_justificativas` (isolada por `estabelecimentoId` + `conciliacaoId`, `UNIQUE(estabelecimentoId, conciliacaoId)`)
- **Colunas adicionadas (10, todas anuláveis ou com default compatível):**
  - `convenios`: `tipo_tabela_mat_med` (`DEFAULT 'hibrida'`), `categoria_hospital_padrao` (`NULL`)
  - `estabelecimentos`: `uf` (`DEFAULT 'GO'`)
  - `tabelasPreco`: `codigoAlternativo` (`NULL`)
  - `catalogo_brasindice_simpro`: `uf` (`DEFAULT 'BR'`), `aliquota_icms` (`NULL`), `restrito_hospitalar` (`DEFAULT 'nao'`), `generico` (`DEFAULT 'nao'`), `registro_anvisa` (`NULL`), `lista_pis_cofins` (`NULL`)
- **Índices adicionados (3, sem `DROP INDEX`):**
  - `idx_cra_estab_convenio` em `contrato_regras_auditoria (estabelecimento_id, convenio_id)`
  - `idx_rg_conc_guia` em `recursos_glosa_conciliacao_justificativas (estabelecimentoId, numeroGuia)`
  - `idx_cat_bs_fonte_uf_codigo` em `catalogo_brasindice_simpro (fonte, uf, codigo, vigencia_inicio)`
- **Total de statements SQL:** 15 (`CREATE TABLE`, `ALTER TABLE ... ADD`, `CREATE INDEX`; zero `DROP`, `DELETE` ou `TRUNCATE`).

## Governança (Issue #34)

1. Aguardar conclusão e `MIGRAÇÃO LIBERADA` de `0147` (PR #209) e `0148_central_relatorios_e_catalogo_tiss` (PR #216).
2. Registrar `MIGRAÇÃO RESERVADA` única para `0149_tabelas_convenios_uf_recurso_glosa` na Issue #34 com aceite explícito de Sergio sobre a revisão e SHA exatos.
3. Aplicar somente por procedimento restrito aprovado por Sergio (nunca `pnpm db:migrate` geral nem `db:push` em produção), com preflight físico/histórico TLS e pós-validação independente antes de registrar `MIGRAÇÃO LIBERADA`.
