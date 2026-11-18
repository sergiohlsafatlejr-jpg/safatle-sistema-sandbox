# Procedimento Restrito — Migração `0147_ciclo_fechamento_convenios_esteira`

## Escopo estrutural exato

- **Tag no Drizzle Journal:** `0147_ciclo_fechamento_convenios_esteira` (`idx: 147`, `when: 1795005130058`)
- **Arquivo SQL imutável:** `drizzle/0147_ciclo_fechamento_convenios_esteira.sql`
- **SHA-256 SQL:** `30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8`
- **Executor restrito:** `scripts/migrations/0147-ciclo-fechamento-restrita.mjs`
- **Natureza das operações:** **100% aditiva** (`0` `DROP`, `0` `TRUNCATE`, `0` `DELETE`, `0` `UPDATE` em massa, `0` DDL em runtime/startup).

### Objetos criados / estendidos (16 statements DDL)

1. **Nova tabela `convenio_calendario_fechamento`** (11 colunas, PK `id`, `UNIQUE uq_conv_cal_fechamento (convenio_id, competencia, janela)`, índices `idx_conv_cal_comp` e `idx_conv_cal_estab`).
2. **Tabela `convenios` (+6 colunas compatíveis com defaults seguros):**
   - `modo_fechamento` (`enum('mes_civil','regra_fixa','calendario_mensal') NOT NULL DEFAULT 'mes_civil'`)
   - `periodicidade_fechamento` (`enum('mensal','quinzenal') NOT NULL DEFAULT 'mensal'`)
   - `dia_fechamento_1` (`int NULL`)
   - `dia_fechamento_2` (`int NULL`)
   - `sla_minimo_hospital_horas` (`int NOT NULL DEFAULT 60`)
   - `prazo_vencimento_guia_dias` (`int NOT NULL DEFAULT 25`)
3. **Tabela `fabrica_contas` (+6 colunas compatíveis + 1 índice composto):**
   - `competencia_origem` (`varchar(7) NULL`)
   - `data_corte_origem` (`date NULL`)
   - `competencia_faturamento` (`varchar(7) NULL`)
   - `janela_fechamento` (`int DEFAULT 1`)
   - `data_corte_convenio` (`date NULL`)
   - `motivo_represamento_janela` (`enum('nenhum','atraso_hospital_pos_corte','atraso_hospital_sla_curto','atraso_esteira_safatle') NOT NULL DEFAULT 'nenhum'`)
   - Índice `idx_fab_contas_comp_fat (competencia_faturamento, data_corte_convenio)`

> **Preservação de registros históricos:** contas anteriores permanecem intactas com colunas de janela nulas e são avaliadas dinamicamente em memória por `avaliarCicloFechamentoConta` sem necessidade de backfill massivo durante a janela de DDL.

## Controles obrigatórios de execução (Issue #34)

1. **Proibição de migrador geral:** não executar `pnpm db:migrate` nem `pnpm db:push` em produção enquanto o histórico legado do Drizzle permanecer divergente.
2. **Reserva única na Issue #34:** registrar `MIGRAÇÃO RESERVADA` exclusivamente para `0147_ciclo_fechamento_convenios_esteira`, vinculada ao SHA exato aprovado por Sergio.
3. **Ordem de implantação em produção:**
   - Executar `preflightRestricted0147` (somente leitura em duas conexões TLS independentes TiDB).
   - Sob janela exclusiva e backup/exceção autorizada por Sergio, executar `applyRestricted0147` uma única vez.
   - Confirmar retorno `applied_and_independently_verified` e registrar `MIGRAÇÃO LIBERADA` na Issue #34 antes de publicar (`Publish`) o código da Onda 2 no WebDev.
4. **Parada fechada em incidente:** se qualquer um dos 16 statements falhar, o executor interrompe imediatamente sem gravar o marker em `__drizzle_migrations` e bloqueia nova tentativa no processo (`noRetry: true`), preservando evidências para inspeção manual.
