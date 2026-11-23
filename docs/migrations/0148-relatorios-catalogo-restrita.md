# Migração Restrita 0148 — Central de Relatórios Inteligentes e Catálogo Brasíndice/SIMPRO/TISS

- **Tag:** `0148_central_relatorios_e_catalogo_tiss`
- **Marker (`when`):** `1795218448268`
- **SQL SHA-256:** `fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4`
- **Contrato físico exato:** `{"statements":18,"newTables":5,"newTableColumns":89,"alteredTables":0,"addedColumns":0,"primaryKeys":5,"uniqueIndexes":2,"secondaryIndexes":13,"emptyNewTables":true}`
- **Tabelas novas:** `["catalogo_brasindice_simpro","relatorios_assinaturas_automaticas","relatorios_entregas_log","relatorios_inteligentes_gerados","xml_itens_auditoria_tiss"]`
- **Tabelas alteradas:** `[]`
- **Tabelas predecessoras verificadas:** `["convenio_calendario_fechamento","convenios","fabrica_contas"]`
- **Executor restrito (modelo 0146):** `scripts/migrations/0148-relatorios-catalogo-restrita.mjs`
- **Suíte offline inerte + negativos 0146:** `tests/scripts/0148-relatorios-catalogo-restrita.test.mjs`

## Controles materiais preservados (modelo 0146)

1. Import 100% inerte; árvore Git limpa (`status --porcelain=v1 --untracked-files=all`) e pins SHA-256 imutáveis.
2. Validação integral do layout de `__drizzle_migrations`, do digest histórico (`ddba1fe0...`) das 108 linhas anteriores e da preservação linha a linha pós-`COMMIT`.
3. Certificado TLS X.509 conferido contra hostname/fingerprint, sessões independentes registradas e `BEGIN PESSIMISTIC`.
4. Validação pré-DDL completa do contrato físico esperado de todas as tabelas preexistentes/predecessoras contra `drizzle/meta/0147_snapshot.json` (colunas, tipos, nulabilidade, defaults, `auto_increment`/`on update`, índices `PRIMARY`/secundários e ausência de FKs indevidas), seguida de confirmação pós-DDL e pós-`COMMIT` de preservação integral.
5. Revalidação contínua de janela, revisão, artefatos e manifesto antes de cada DDL, antes do `FOR UPDATE`/`INSERT` do marker e antes do `COMMIT`, diferenciando ACKs enviados (`ddlCount`) de prova física independente (`ddlVerifiedCount`).
