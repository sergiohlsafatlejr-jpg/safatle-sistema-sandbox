# 0153 — Limpeza de estruturas vazias e sem uso (restrita)

## Estado e limites desta entrega

A Pull Request desta migração versiona o schema, a SQL gerada pelo Drizzle, o executor restrito, os testes e este documento. **Nada foi aplicado em produção.** A aplicação depende da autorização de Sergio para a revisão exata desta PR e de uma janela exclusiva. Enquanto o histórico Drizzle estiver divergente, `db:migrate` geral e `db:push` continuam proibidos; a 0153 só pode ser aplicada pelo executor `scripts/migrations/0153-limpeza-estruturas-vazias-restrita.mjs`.

A reserva está registrada na Issue privada #34 (MIGRAÇÃO RESERVADA 0153).

## Escopo

A migração remove apenas estruturas que, no inventário somente leitura de produção (26/11/2026), estavam **vazias** e **sem nenhuma referência** em `server/`, `client/`, `shared/` ou `scripts/`, fora de testes.

**15 tabelas** retiradas do schema. Dessas, 12 existem fisicamente no banco, todas com 0 linhas: `contratos_tabelas_fechadas`, `contratos_tabelas_valores`, `demonstrativoItens`, `recebimento_unificado`, `staging_faturamento_easyvision`, `staging_faturamento_omni`, `staging_faturamento_promedico`, `staging_faturamento_warleine`, `gesthor_atendimentos_staging`, `omni_atendimentos_staging`, `sincronizacao_log` e `stagion_faturado_urologico`. As outras 3 existem só no schema e não no banco: `retorno_tiss_unificado`, `atendimentos_historico` e `atendimentos_parados_staging`. O executor pula essas 3 por estarem ausentes; a remoção do schema apenas elimina a declaração morta.

**35 colunas**, todas com 0 valores não nulos, sem índice, sem chave primária e sem FK:

| Tabela | Colunas |
| --- | --- |
| `argumentosConvenio` (4) | `argumentoCustomizado`, `vezesUtilizado`, `vezesDeferido`, `vezesIndeferido` |
| `atendimentos` (1) | `tipoSaida` |
| `conciliacao` (6) | `dadoTasyId`, `atendimentoTasy`, `dataTasy`, `pacienteTasy`, `dataDemo`, `pacienteDemo` |
| `contratos` (2) | `docxUrl`, `docxKey` |
| `historicoContestacoes` (1) | `taxaSucessoCalculada` |
| `insightsIA` (3) | `codigoItemSugerido`, `descricaoItemSugerido`, `quantidadeSugerida` |
| `lotes_faturamento` (1) | `excel_key` |
| `tabelaCbhpm` (1) | `filmeRadiologico` |
| `tasy_faturado_staging` (16) | `dtReferencia`, `nmUsuario`, `dtAtualizacao`, `statusProt`, `tipoProt`, `docConvenio`, `stEntrada`, `dtInicio`, `dtFim`, `valoresRaw`, `vlProduzido`, `vlMedico`, `vlAmaior`, `tReceb`, `linhaOriginal`, `parseNotas` |

**Mantidos de propósito:**

- As tabelas `stagion_atendimentos_parados_{hemolabor,iad_normalizada,irg,materniadeela}`. Estão vazias, mas continuam declaradas no schema e são referenciadas pelo `server/atendimentosParadosService.ts`.
- As colunas `xml_importacao_lotes.versao_fluxo` e `contas_convenio_resumo.isOutlierValor`, porque contêm dados.
- As tabelas `banco_*`, que dependem da 0135, ainda pendente.

## Artefatos exatos

| Artefato | SHA-256 |
| --- | --- |
| `drizzle/0153_limpeza_estruturas_vazias.sql` (50 statements: 15 `DROP TABLE` e 35 `DROP COLUMN`) | `8273bcfd31a1bb00bfce07cb15a0c66ceb86a0bc5a8d489bd442511a20d08479` |
| `drizzle/meta/0153_snapshot.json` | `ab608eceec38c2bb6432d659a7c29645579afad0ed42a8dd1d1c7f276f4442c8` |
| `drizzle/meta/_journal.json` (idx 153, tag `0153_limpeza_estruturas_vazias`, when `1795721918902`) | `8937c65ee5e6dc0a7916027999fa734058e301e5f598acfbc519c2662ed83456` |

Os artefatos foram gerados com `drizzle-kit generate --name limpeza_estruturas_vazias`, e o `drizzle-kit check` passou. O executor fixa os três hashes e recusa qualquer divergência.

## Ledger

- **Antes:** `__drizzle_migrations` com 113 linhas; a última é o marker da 0152 (hash `f764ea41…7e34`, created_at `1795647948689`).
- **Depois:** 114 linhas; a última é o marker da 0153, com hash igual ao SHA-256 da SQL e created_at `1795721918902`.
- **Reaplicação:** o executor recusa qualquer reaplicação (`ledger_tamanho:114`).

## Executor restrito e salvaguardas

| Modo | O que faz |
| --- | --- |
| `preflight` | Somente leitura. Confere hashes, journal e ledger. Para cada tabela, exige 0 linhas, nenhuma FK entrante e nenhuma view dependente. Para cada coluna, exige 0 valores não nulos e nenhuma participação em índice, PK, FK ou view. Aceita como ausentes apenas as 3 tabelas listadas acima. |
| `backup` | Somente leitura. Grava fora do repositório o `SHOW CREATE TABLE` das 12 tabelas e das 9 tabelas que perdem colunas, a definição de cada coluna e um SQL de restauração (`CREATE TABLE IF NOT EXISTS` mais `ADD COLUMN … AFTER …`, na ordem física original). |
| `aplicar` | Exige ao mesmo tempo `--confirmo-sql-sha256=<hash da SQL>`, `MIGRACAO_0153_AUTORIZADA=sergio` e `--backup=<arquivo>`. O backup precisa cobrir as 47 estruturas. Refaz o preflight, obtém `GET_LOCK('safatle_migracao_0153')`, reconta linhas ou valores imediatamente antes de cada DDL (aborta se surgir qualquer dado), executa as 47 DDLs, confere que nada restou e só então grava o marker no ledger. |
| `poscheck` | Somente leitura. Confere o ledger com 114 linhas e o marker da 0153, e que nenhuma estrutura do escopo continua existindo. |

## Evidências desta PR

- **Preflight em produção (somente leitura, 26/11/2026):** aprovado. Ledger com 113 linhas, 47 DDLs a executar, 3 tabelas ausentes puladas, nenhum problema.
- **Backup de produção (somente leitura):** 47 estruturas cobertas, com 12 `CREATE TABLE` e 35 `ADD COLUMN`. Os arquivos ficam fora do repositório, no ambiente do agente, e não são versionados.
- **Ensaio de ida e volta em MySQL 8.0 local, sem dados:**
  1. reprodução das 21 tabelas de produção, a partir do backup, e do ledger de 113 linhas;
  2. `preflight`, `backup` e `aplicar` (47 DDLs, ledger com 114 linhas) e `poscheck` aprovados;
  3. reaplicação recusada;
  4. aplicação do SQL de restauração e remoção do marker, que resultaram em `SHOW CREATE TABLE` idêntico ao original nas 21 tabelas e ledger de volta a 113 linhas.
- **`tests/scripts/0153-limpeza-estruturas-vazias-restrita.test.mjs`:** 9/9 testes passando.
- **`pnpm check`:** 147 erros, os mesmos 147 da `main`, sem nenhum erro novo.
- **`drizzle-kit check`:** OK.
- **Vitest focado** (`warleineFaturamentoPiloto`, `atendimentosParadosService`, `iadStagingsHop`): 55/55 testes passando.
- **Ajustes de teste:**
  - `server/stagionFaturadoUrologico.test.ts` foi removido, porque testava a tabela removida;
  - `server/warleineFaturamentoPiloto.test.ts` agora exige que a staging legada `staging_faturamento_warleine` não esteja no schema. Isso é coerente com `scripts/validar-faturamento-warleine.ts`, que já reprovava a existência dessa tabela.
- **Testes da 0152:** passam a falhar só no pin do `_journal.json`, que avançou para a 0153. É o mesmo comportamento já existente na `main` para os testes da 0151 e da 0149.

**Limitação:** o ensaio foi feito em MySQL 8.0, não numa réplica TiDB. Ele valida a lógica do executor e a reversibilidade da estrutura, mas não substitui uma homologação em TiDB. Como todas as estruturas estão vazias, a perda de dados possível é nula; o risco residual se limita a diferenças de DDL entre os dois bancos.

## Procedimento de aplicação (somente Sergio ou delegado formal, em janela exclusiva)

```bash
node scripts/migrations/0153-limpeza-estruturas-vazias-restrita.mjs --modo=preflight
node scripts/migrations/0153-limpeza-estruturas-vazias-restrita.mjs --modo=backup --saida=<diretório fora do repositório>
MIGRACAO_0153_AUTORIZADA=sergio node scripts/migrations/0153-limpeza-estruturas-vazias-restrita.mjs \
  --modo=aplicar --confirmo-sql-sha256=8273bcfd31a1bb00bfce07cb15a0c66ceb86a0bc5a8d489bd442511a20d08479 \
  --backup=<diretório>/0153-backup-estrutura.sql
node scripts/migrations/0153-limpeza-estruturas-vazias-restrita.mjs --modo=poscheck
```

A credencial vem de `DATABASE_URL` no ambiente e nunca é impressa nem registrada. A conexão usa TLS 1.2 ou superior com verificação de certificado. Depois do `poscheck`, registre MIGRAÇÃO LIBERADA na Issue #34.

## Recuperação

1. **Falha no meio da aplicação:** o executor informa quantas DDLs foram executadas e qual foi a última, e não grava o marker. Aplique, a partir de `0153-restauracao.sql`, as instruções das estruturas já removidas (o `CREATE TABLE IF NOT EXISTS` é idempotente) e rode o `preflight` de novo antes de qualquer nova tentativa.
2. **Reversão total após o sucesso:** aplique `0153-restauracao.sql` por completo e remova o marker com `DELETE FROM __drizzle_migrations WHERE hash = '8273bcfd…8479'`. Depois, reverta esta PR para que o schema volte a declarar as estruturas.
3. **Dados:** nenhum dado precisa ser restaurado, porque todas as estruturas estavam vazias, e o executor verifica isso imediatamente antes de cada DDL.
