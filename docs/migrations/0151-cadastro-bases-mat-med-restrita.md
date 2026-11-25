# Migração Restrita 0151 — Cadastro Global de Bases MAT/MED e Regras Contratuais por Fonte

- **Tag:** `0151_cadastro_bases_mat_med`
- **Marker (`when`):** `1795612285702`
- **SQL SHA-256:** `ca9e7d3ec3c6b4e7432c00638a72130948826176793a42a99671df979dd6e61f`
- **Contrato físico exato:** `{"statements":11,"newTables":1,"newTableColumns":12,"alteredTables":1,"addedColumns":9,"primaryKeys":1,"uniqueIndexes":1,"secondaryIndexes":1,"emptyNewTables":true}`
- **Tabelas novas:** `["bases_mat_med"]`
- **Tabelas alteradas:** `["contrato_regras_auditoria"]`
- **Tabelas predecessoras verificadas:** `[]`
- **Executor restrito (modelo 0146):** `scripts/migrations/0151-cadastro-bases-mat-med-restrita.mjs`
- **Suíte offline inerte + negativos 0146:** `tests/scripts/0151-cadastro-bases-mat-med-restrita.test.mjs`

## Pré-requisito de ordem no ledger (`__drizzle_migrations`)

- Exige a migração `0150_permissoes_escopo_esteira` aplicada previamente (**111 linhas** no ledger antes da `0151`: 105 linhas legadas até `0144` com digest fixo `ddba1fe0...` + 6 markers `0145`–`0150`).
- Após commit verificado de forma independente, o ledger passa para **112 linhas**, preservando integralmente as 111 linhas anteriores.

## Controles materiais preservados (modelo 0146)

1. Import 100% inerte (sem CLI, sem leitura de ambiente, sem descoberta de alvo e sem retry); árvore Git limpa (`status --porcelain=v1 --untracked-files=all`) e pins SHA-256 imutáveis de `0144`–`0151`, snapshots `0149`–`0151`, `_journal.json`, `schema.ts` e `schema-catalogo-tiss.ts`.
2. Validação integral do layout de `__drizzle_migrations`, do digest histórico (`ddba1fe0...`) das 105 linhas legadas, da sequência estrita `0145`–`0150` e da preservação linha a linha pós-`COMMIT`.
3. Certificado TLS X.509 conferido contra hostname/fingerprint e janela de validade, sessões independentes registradas e `BEGIN PESSIMISTIC` no TiDB.
4. Validação pré-DDL completa do contrato físico esperado de `contrato_regras_auditoria` contra `drizzle/meta/0150_snapshot.json` (23 colunas em ordem estrita, tipos, nulabilidade, defaults, `auto_increment`/`on update`, índices `PRIMARY`/`uq_cra_contrato_id`/`idx_cra_estab_convenio` e ausência de FKs indevidas), mais ausência prévia de `bases_mat_med` e das 9 novas colunas.
5. Verificação pós-DDL e pós-`COMMIT` independente: `bases_mat_med` criada vazia (`COUNT(*) = 0`) com 12 colunas e 4 linhas de índice (`PRIMARY`, `uq_bases_mat_med_nome`, `idx_bases_mat_med_fonte_ativo`); `contrato_regras_auditoria` preservando integralmente as 23 colunas originais, índices e `COUNT(*)` invariante, com as 9 novas colunas nullable nas posições 24–32.
6. Revalidação contínua de janela exclusiva (`window.exclusive === true`, `window.reference`, `window.approvedBy === 'Sergio'`, duração máx. 300.000 ms), revisão, artefatos e manifesto aprovado por Sergio na Issue #34 (`authorization.approvedBy === 'Sergio'`, `reservation.preparationOnly === false`, prova de homologação `homologationVerified === true` + `homologationReference` ou exceção específica própria da `0151` nunca herdada da `0150`) antes de conectar, antes de cada DDL, antes do `FOR UPDATE`/`INSERT` do marker e antes do `COMMIT`, diferenciando ACKs enviados (`ddlCount`) de prova física independente (`ddlVerifiedCount`).

## Teste offline reproduzível

```bash
node --test tests/scripts/0151-cadastro-bases-mat-med-restrita.test.mjs
```

Não conecta a banco real nem depende de variáveis de ambiente. A aplicação em produção permanece bloqueada até aprovação explícita de Sergio na Issue #34 e execução pós-`0150`.
