# Migração Restrita 0148 — Central de Relatórios Inteligentes (Portal, PDF e E-mail) + Catálogo Brasíndice/SIMPRO/TNUMM e Satélite TISS

- **Tag:** `0148_central_relatorios_e_catalogo_tiss`
- **Marker (`when`):** `1795218448268`
- **SQL SHA-256:** `fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4`
- **Pré-requisito obrigatório no ledger TiDB:** `0147_ciclo_fechamento_convenios_esteira` (`when: 1795005130058`)
- **Executor restrito:** `scripts/migrations/0148-relatorios-catalogo-restrita.mjs`
- **Suíte offline:** `tests/scripts/0148-relatorios-catalogo-restrita.test.mjs`

## Objetos criados (100% aditivos, zero FKs, zero DDL destrutiva)

- **Novas tabelas (5):** `relatorios_assinaturas_automaticas`, `relatorios_entregas_log`, `relatorios_inteligentes_gerados`, `catalogo_brasindice_simpro`, `xml_itens_auditoria_tiss`
- **Total de colunas novas:** 89
- **Total de statements SQL:** 18

## Governança (Issue #34)

1. Aguardar conclusão e `MIGRAÇÃO LIBERADA` de `0147_ciclo_fechamento_convenios_esteira`.
2. Registrar `MIGRAÇÃO RESERVADA` única para `0148_central_relatorios_e_catalogo_tiss` na Issue #34 com aceite explícito de Sergio sobre o SHA exato.
3. Executar `preflightRestricted0148` + `applyRestricted0148` em janela exclusiva sobre conexões TLS verificadas.
4. Confirmar catálogo e marker em conexão independente antes de registrar `MIGRAÇÃO LIBERADA` e publicar.
