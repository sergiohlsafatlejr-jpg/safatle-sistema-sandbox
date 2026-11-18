# Reconciliação PR #176 — diagnóstico sanitizado Busca Conta

## Revisões e escopo

Base imutável: `e3d6c94efaddc70d54fea0ac16b04fe2eb37bcc2`. Fonte: `github/pr176-reconcile-six`, SHA `95ad80de750af76baf80e2dd4114547d9ee2cb8f`. Merge-base original/base: `307ed9cd142e79ded363ecfef33ae6c4b4fb3bf3`. Worktree exclusiva: `/home/ubuntu/safatle-reconcile-six-pr176`; branch local: `reconcile/pr176-main-20261118`.

O delta original foi comparado arquivo a arquivo com a base. O leitor, os quatro conectores e as regressões de binds da base ainda correspondem ao código antecedente da PR #176; o classificador e o envelope de diagnóstico não existem na base. O router da Fábrica avançou desde a origem: foi alterada somente a chamada do helper Banco para transmitir a identidade já autenticada. Nenhum cherry-pick da branch completa foi feito.

A reconciliação é preparação LOCAL para revisão de Sergio e integração pelo reducer. Não autoriza push, merge, Publish, migração, acesso real ao ERP ou ativação de recursos.

## Delta útil e correções demonstradas

O diagnóstico é capturado no caminho existente de Busca Conta dos conectores PostgreSQL, MySQL, SQL Server e Oracle. As categorias, SQLSTATE e códigos de rede usam conjuntos fechados. Somente recusa PostgreSQL HBA reconhecida permite `sourceIp`: `node:net.isIP`, caracteres restritos, rejeição de nomes de host, octal, zonas IPv6, colchetes, controles e cláusulas ambíguas. Não há consulta externa de IP. O modo TLS descreve a configuração da tentativa, não prova negociação.

Exceções brutas não são anexadas a `cause`, mensagens ou stacks. Logs de conexão e leitura afetados não recebem SQL, dados, credenciais ou endpoint. Falhas de configuração inesperadas são convertidas em mensagem genérica, preservando as três precondições históricas conhecidas. Não há fallback de cache/snapshot. Cleanup após leitura bem-sucedida deve concluir antes do retorno; falha em rollback/release/close não substitui erro primário de conexão/consulta, e conexões de estado incerto são descartadas.

O diagnóstico exige cumulativamente identidade `role=admin`, ID válido, papel `admin` revalidado em `users` e vínculo único em `permissoesEstabelecimento` com `podeGerenciar=sim` no hospital exato. A revalidação ocorre após falha e cleanup. Permissão da Central, de outro hospital/usuário, vínculo ausente/ambíguo, operador com `gerenciar` ou falha na leitura durável ocultam os detalhes. Trata-se de gate específico desta funcionalidade; a autenticação/contexto e a função global de permissões NÃO foram modificados. A função global existente concede bypass a admin, por isso não foi usada para esta informação restrita.

## Diferenças intencionais em relação à PR antiga

1. **Nenhuma alteração de framework:** o import e `errorFormatter` de `server/_core/trpc.ts` da PR antiga foram excluídos. O diagnóstico autorizado é transmitido somente no `message` existente, que a UI já exibe. `RemoteAccountReadError.stack` fica `undefined`; o adapter tRPC real foi testado em memória, inclusive em modo de desenvolvimento, sem raw exception/cause/stack. **Não é entregue `data.remoteReadDiagnostic`**. Consumidores que precisem desse campo estruturado exigem escopo próprio; não há promessa de compatibilidade com uma PR ainda não integrada.
2. **Somente admin autorizado ao hospital:** `gerenciar` isolado e admin global sem vínculo explícito não autorizam detalhes. O original tratava `gerenciar` como suficiente; isso foi restringido conforme a autorização atual.
3. **API legada SQL Server preservada:** `executarQuery` mantém a mensagem histórica de consulta genérica. Só `executarQuerySomenteLeitura` classifica erros. Tipos de bind, compilação, parâmetros e retorno não mudam.
4. **Documentação antiga não reaplicada:** não reutilizar alegações de build/tsc, testes ou aprovação da revisão antiga. Os resultados desta revisão são os abaixo.

## Compatibilidade e sobreposição

Campos de sucesso `dados`, `configSource` e `fonteDados` permanecem intactos; o quarto argumento da leitura é opcional e chamadas antigas sem identidade recebem erro genérico. Mensagens operacionais genéricas continuam idênticas para usuários não autorizados. A mensagem legada PostgreSQL de conexão passa a ser estritamente genérica para não divulgar IP sem gate; o getter diagnóstico é apenas interno aos conectores.

Binds nativos, validação SQL read-only, transações, timeout, flags TLS, material CA, Oracle Thick Mode opcional, seleção de origem proprietária e limites existentes são preservados. `rejectUnauthorized:false` legado do PostgreSQL permanece **inalterado**; não é endosso nem correção de TLS. SQL Server continua dependendo de grants restritos do banco, sem inventar READ ONLY equivalente.

Sobreposição textual com PRs #186/#200: uma linha no helper Banco de `server/routers/fabricaFaturamentoRouter.ts` e regressões Banco no teste existente. O integrador deve conservar o quarto argumento de usuário ao combinar os deltas. Esta PR não altera modo XML/comparativo, preço, contrato/OCR, estado setorial ou políticas da Esteira.

## Validação offline desta reconciliação

### Primeira regressão de produto na conclusão

Sobre o commit parcial local `1f3d246541bebe656f72125b5fcf6bf7c48fa18f`, a regressão já não commitada `PostgreSQL failed handshake probe discards checkout before ending pool and preserves primary failure` foi mantida integralmente. O vermelho foi reproduzido: checkout PostgreSQL obtido, `SELECT 1` rejeitado com `ETIMEDOUT`, mas zero chamadas a `client.release(true)` antes de `pool.end()`. O teste também injeta `ECONNRESET` no descarte para exigir preservação do diagnóstico primário. A rodada anterior de 506 testes não cobria esse caso.

A correção mínima retém o `pg.PoolClient` fora do bloco `try`, limpa a referência depois da liberação bem-sucedida e, na falha, tenta `release(true)` antes de `pool.end()`. Uma exceção do descarte não substitui o diagnóstico da conexão nem impede a tentativa de encerrar o pool. Não foram alterados binds, TLS/CA, timeouts, políticas ou guards. O mesmo teste passou depois da correção; seu arquivo manteve SHA-256 `b51a2d8fdd1bc478529976cdb25502e897adcd4eee2e95050bda409a2123f498` do início ao fim desta conclusão.

**Limite real do cleanup:** no caso regressivo, há uma única tentativa de descarte e uma única tentativa de encerramento, nessa ordem, sem retries. Isso limita a quantidade de tentativas, **não o tempo de `pool.end()`**, que continua aguardado sem um novo deadline. Se `release(true)` lançar, fica provada a tentativa e a preservação do erro, não o descarte efetivo de um socket real. A prova usa transportes mockados; não valida comportamento de pool/servidor PostgreSQL real.

### Resultado final das seis suítes

| Suíte | Testes aprovados |
|---|---:|
| `server/remoteAccountConnectorDiagnostic.test.ts` | 136 |
| `server/remoteAccountReadDiagnostic.test.ts` | 29 |
| `server/connectorNativeBindings.test.ts` | 38 |
| `server/issue168FabricaBancoRouter.test.ts` | 135 |
| `server/sqlQuerySafety.test.ts` | 157 |
| `server/easyvision.test.ts` | 12 |
| **Total** | **507 em 6 arquivos** |

Comando final: `node /home/ubuntu/.local/share/pnpm/.tools/pnpm/10.4.1/node_modules/pnpm/bin/pnpm.cjs exec vitest run` com as seis suítes acima, `--maxWorkers=1 --minWorkers=1 --no-cache`. Ambiente via `env -i`, `HOME=/home/ubuntu`, `PATH=/home/ubuntu/.nvm/versions/node/v22.13.0/bin:/usr/bin:/bin`, `DATABASE_URL` vazia, `JWT_SECRET` sintético e `NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs`. Versões efetivas: Node `v22.23.4`, pnpm `10.4.1`, Vitest `2.1.9`. A conclusão invocou diretamente o pnpm 10.4.1 previamente existente, sem instalar ou substituir dependências. `--no-cache` evita escrita de cache no `node_modules` compartilhado. Rodada final em `2026-11-18T00:59:33Z`: seis arquivos e 507 testes aprovados, código de saída 0, duração informada 6,63 s. A regressão isolada passou com 1 aprovado e 135 ignorados, código 0; antes da correção teve 1 falha e 135 ignorados, código 1. Logs privados: `vitest-handshake-red-completion.log`, `vitest-handshake-green-completion.log` e `vitest-six-green-completion.log` no diretório de evidências abaixo, com códigos registrados em arquivos `.exit` correspondentes.

As provas usam conectores reais com transportes mockados, fixtures Drizzle em memória, dois callers reais e adapter tRPC `fetchRequestHandler` em memória. **Zero listener/backend iniciado**, zero banco/ERP/storage/IA reais. A primeira rodada identificou dois defeitos de fixture (reset do construtor mockado e operador sem `podeVisualizar`); corrigiram-se as fixtures, sem mudar produto ou relaxar assertions para verde.

`git diff --check` aprovado. Não foram executados build, tsc completos ou db:check/db:migrate/db:push. Gates globais e eventuais provas Chromium com API interceptada ficam com o integrador. Não foi gerada prévia visual, pois não há mudança de UI. A UI mantém seus descartes de respostas antigas e mensagens de erro existentes.

## Imutáveis e limites

Zero delta em Drizzle/schema, SQL, migrações/scripts/ledger/executores, package.json, lockfile, Dockerfile, `server/_core`, autenticação/contexto/SDK, workers/crons/segredos. Nenhuma dependência ou binário novo. Nenhuma operação real de banco, ERP, SMTP, Inter, RPA/WhatsApp, IA ou storage. Não foram consultados `.env`, segredos ou logs de usuários. O WebDev preservado não foi acessado por comandos nem modificado; só o symlink de dependências autorizado foi utilizado com cache desativado.

Relatório sanitizado: `/home/ubuntu/reports/reconcile-six-20261118/pr176/RESULTADO.md`. Evidências técnicas privadas: `/home/ubuntu/private/reconcile-six-20261118/pr176/`. Validação offline não comprova configuração/IP fixo/TLS de produção, homologação hospitalar ou publicação.
