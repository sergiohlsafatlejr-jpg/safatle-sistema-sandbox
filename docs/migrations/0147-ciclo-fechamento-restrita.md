# Migração Restrita 0147 — Ciclo de Fechamento por Convênio na Esteira

- **Tag:** `0147_ciclo_fechamento_convenios_esteira`
- **Marker (`when`):** `1795005130058`
- **SQL SHA-256:** `30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8`
- **Contrato físico exato:** `{"statements":16,"newTables":1,"newTableColumns":11,"alteredTables":2,"addedColumns":12,"primaryKeys":1,"uniqueIndexes":1,"secondaryIndexes":3,"emptyNewTables":true}`
- **Tabelas novas:** `["convenio_calendario_fechamento"]`
- **Tabelas alteradas:** `["convenios","fabrica_contas"]`
- **Tabelas predecessoras verificadas:** `[]`
- **Executor restrito (modelo 0146):** `scripts/migrations/0147-ciclo-fechamento-restrita.mjs`
- **Suíte offline inerte + negativos 0146:** `tests/scripts/0147-ciclo-fechamento-restrita.test.mjs`

## Controles materiais preservados (modelo 0146)

1. Import 100% inerte; árvore Git limpa (`status --porcelain=v1 --untracked-files=all`) e pins SHA-256 imutáveis.
2. Validação integral do layout de `__drizzle_migrations`, do digest histórico (`ddba1fe0...`) das 107 linhas anteriores e da preservação linha a linha pós-`COMMIT`.
3. Certificado TLS X.509 conferido contra hostname/fingerprint, sessões independentes registradas e `BEGIN PESSIMISTIC`.
4. Validação pré-DDL completa do contrato físico esperado de todas as tabelas preexistentes/predecessoras contra `drizzle/meta/0146_snapshot.json` (colunas, tipos, nulabilidade, defaults, `auto_increment`/`on update`, índices `PRIMARY`/secundários e ausência de FKs indevidas), seguida de confirmação pós-DDL e pós-`COMMIT` de preservação integral e invariância de `COUNT(*)` nas tabelas alteradas na janela exclusiva.
5. Revalidação contínua de janela, revisão, artefatos e manifesto antes de cada DDL, antes do `FOR UPDATE`/`INSERT` do marker e antes do `COMMIT`, diferenciando ACKs enviados (`ddlCount`) de prova física independente (`ddlVerifiedCount`).
