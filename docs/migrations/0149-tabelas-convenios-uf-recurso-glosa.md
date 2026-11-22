# Migração Restrita 0149 — Tabelas Multi-Convênio, Catálogo UF/ICMS, Regras Contratuais e Esteira de Recurso de Glosa

- **Tag:** `0149_tabelas_convenios_uf_recurso_glosa`
- **Marker (`when`):** `1795218755190`
- **SQL SHA-256:** `29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23`
- **Contrato físico exato:** `{"statements":15,"newTables":2,"newTableColumns":35,"alteredTables":4,"addedColumns":10,"primaryKeys":2,"uniqueIndexes":2,"secondaryIndexes":3,"emptyNewTables":true}`
- **Tabelas novas:** `["contrato_regras_auditoria","recursos_glosa_conciliacao_justificativas"]`
- **Tabelas alteradas:** `["catalogo_brasindice_simpro","convenios","estabelecimentos","tabelasPreco"]`
- **Tabelas predecessoras verificadas:** `[]`
- **Executor restrito (modelo 0146):** `scripts/migrations/0149-tabelas-convenios-restrita.mjs`
- **Suíte offline inerte + negativos 0146:** `tests/scripts/0149-tabelas-convenios-restrita.test.mjs`

## Controles materiais preservados (modelo 0146)

1. Import 100% inerte; árvore Git limpa (`status --porcelain=v1 --untracked-files=all`) e pins SHA-256 imutáveis.
2. Validação integral do layout de `__drizzle_migrations`, do digest histórico (`ddba1fe0...`) das 109 linhas anteriores e da preservação linha a linha pós-`COMMIT`.
3. Certificado TLS X.509 conferido contra hostname/fingerprint, sessões independentes registradas e `BEGIN PESSIMISTIC`.
4. Validação pré-DDL completa do contrato físico esperado de todas as tabelas preexistentes/predecessoras contra `drizzle/meta/0148_snapshot.json` (colunas, tipos, nulabilidade, defaults, `auto_increment`/`on update`, índices `PRIMARY`/secundários e ausência de FKs indevidas), seguida de confirmação pós-DDL e pós-`COMMIT` de preservação integral.
5. Revalidação contínua de janela, revisão, artefatos e manifesto antes de cada DDL, antes do `FOR UPDATE`/`INSERT` do marker e antes do `COMMIT`, diferenciando ACKs enviados (`ddlCount`) de prova física independente (`ddlVerifiedCount`).
