# Migração Restrita `0154_arquitetura_convenios_precos_regras`

## Escopo
Migração **100% aditiva** (zero `DROP` ou `ALTER` em tabelas existentes), compatível com MySQL 8.0 (`utf8mb4_bin`), criando as 7 tabelas da arquitetura de Convênios em 2 camadas, Edições de Tabelas de Preço reutilizáveis, Exceções em Cascata e Vínculos de Regras da Biblioteca:

1. `convenio_estabelecimento_config`
2. `convenio_planos`
3. `edicoes_tabela_preco`
4. `edicoes_tabela_preco_itens`
5. `convenio_tabelas_vinculo`
6. `convenio_excecoes_preco`
7. `convenio_regras_vinculo`

## Execução (Issue #34)

```bash
# 1. Preflight somente-leitura
node scripts/migrations/0154-arquitetura-convenios-precos-regras-restrita.mjs --modo=preflight

# 2. Aplicação autorizada
MIGRACAO_0154_AUTORIZADA=sergio node scripts/migrations/0154-arquitetura-convenios-precos-regras-restrita.mjs \
  --modo=aplicar \
  --confirmo-sql-sha256=d042706b491cab1cf77a464211c4f90433959c6058e6ddf0040ee00a6cee1a23

# 3. Pós-check
node scripts/migrations/0154-arquitetura-convenios-precos-regras-restrita.mjs --modo=poscheck
```
