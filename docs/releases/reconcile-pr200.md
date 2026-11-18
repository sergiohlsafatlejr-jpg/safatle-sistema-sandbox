# Reconciliação PR #200 — entrada ambulatorial XML puro

## Proveniência e escopo

Reconciliação local do original `8aa59e5cdcf7dee2dac41c55847167e5748d0e54` (`github/pr200-reconcile-six`) sobre a base `e3d6c94efaddc70d54fea0ac16b04fe2eb37bcc2`, na branch `reconcile/pr200-main-20261118`. A implementação reaplica o comportamento útil da PR sem regredir as guardas ambulatoriais existentes na base. Não é cherry-pick integral, migração de dados ou publicação.

A opção `entradaPuraSemComparativos` é opt-in, com `false` como padrão no contrato da API e no estado inicial da UI. Quando ativada, não carrega nem executa as camadas comparativas de preços, regras/gabaritos e campos TISS. A entrada continua exigindo XML extraível, hospital autorizado, perfil de setor, convênio canônico do hospital, identidade documental e snapshot vigente compatível.

## Comportamento e invariantes

No modo puro, contas, resumos e itens ficam `pendente`; a conta fica em `faturamento` / `fila`. Zero divergências e score zero significam **não avaliado**, nunca conformidade. Mesmo que o chamador envie `enviarDiretoSeConforme: true`, não há envio automático, protocolo gerado, data de envio ou histórico `enviado_convenio`. A UI neutraliza fast-track e exigência de senha durante esse modo, indica pendências, aplica o filtro correspondente e limpa o arquivo após sucesso.

A criação do XML protegido, materialização restrita, confirmação/ACK, snapshots, contas e histórico continuam dentro da transação obrigatória. Falhas não são ignoradas; UPDATE condicional com `affectedRows = 0` continua causando conflito e rollback. Não há fallback fora da transação.

Reentrada pura só é permitida sobre a mesma identidade em `faturamento` / `fila`, com auditoria `pendente`, zero divergências e sem protocolo/data de envio. Não substitui conta conforme, divergente, revisada, em andamento ou pendente que já esteja em outro setor. A guarda de setor foi reforçada na revisão final para evitar devolver silenciosamente uma guia movimentada ao Faturamento. Reentrada pura preserva o XML original e os erros históricos não corrigidos; não marca esses erros como corrigidos sem comparação. A validação posterior deve ocorrer pela reimportação explícita no modo normal, respeitando as guardas existentes.

O diagnóstico novo só publica `tipo`, etapa allowlist, IDs inteiros positivos seguros e uma categoria fixa. Não publica mensagem bruta, SQL, tabela/coluna extraída, beneficiário, credenciais, nome do erro, `code`, `errno` ou `sqlState` arbitrários. Ciclos/getters hostis são limitados e a falha do logger não muda a decisão de abortar.

## Revisão e regressões

Foram mantidos os asserts anteriores. As regressões adicionais cobrem: estados auditados/movimentados, pendente com divergências/data de envio, pendente fora do Faturamento, snapshot incompatível, UPDATE stale no modo puro, histórico que não afirma conformidade e categorias fixas nos consumidores reais do diagnóstico.

O harness `server/reconcilePr200Ui.test.ts` monta o componente real com React, React Query e cliente tRPC em Chromium `/usr/bin/chromium`, usando `pipe: true`. HTML, favicon e todas as APIs são interceptados; endpoints/origens inesperados abortam e fazem a prova falhar. Não há servidor HTTP ou backend. A fixture é fictícia e o bundle esbuild é apenas do harness, não um build global.

O teste comprova opt-in, flags efetivas, arquivo descartado, filtro pendente, checkbox de guia desabilitado, impossibilidade de selecionar pendentes pela seleção geral, lote inelegível sem botão de envio, ausência de badge `100% OK` e seleção do lote com hospital/convênio/competência/XML canônicos. Ao desativar o modo, comprova restauração das flags normais. A captura é evidência funcional de DOM; o harness não carrega a folha CSS da aplicação e não constitui validação de fidelidade visual.

## Testes finais

Execução em 2026-11-18 UTC: **6 arquivos, 133/133 testes, exit 0**.

| Arquivo | Testes |
| --- | ---: |
| `server/fabrica161Ambulatorial.test.ts` | 58 |
| `server/esteiraAmbulatorial.test.ts` | 3 |
| `server/services/issue161PrecoTemporal.test.ts` | 38 |
| `server/issue161SnapshotDataAmbulatorial.test.ts` | 26 |
| `server/services/esteiraErrorDiagnostico.test.ts` | 7 |
| `server/reconcilePr200Ui.test.ts` | 1 |

Ambiente limpo via `env -i`, `DATABASE_URL=''`, JWT sintético, Node `v22.23.4`, pnpm `10.4.1`, `NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs`, `--maxWorkers=1 --minWorkers=1`. Chromium reportou `Chrome/151.0.7922.71`; evidências finais mostram zero erros de página e zero requisições inesperadas. O aviso de metadados `pnpm` em `package.json` foi preservado, sem alterar package/lockfile.

Registros privados em `/home/ubuntu/private/reconcile-six-20261118/pr200`: baseline `104/104`; primeira execução do porte `120/124` com quatro falhas de fixture; tentativas isoladas `57/59` e `58/59`; diagnóstico isolado `7/7`; harness inicial `1/1`; nova suíte `130/131` com seletor de teste que confundiu rótulo do formulário e badge; correção precisa do seletor `131/131`; guarda final de setor `133/133`. Todos os logs históricos foram preservados. A nova regressão verifica os badges reais em vez de remover a verificação ou mudar o produto para satisfazer o teste.

Resultado detalhado e SHA do commit local: `/home/ubuntu/reports/reconcile-six-20261118/pr200/RESULTADO.md`. Log final: `/home/ubuntu/private/reconcile-six-20261118/pr200/final-unified-vitest-3.log`. Reprodução focada: `/home/ubuntu/private/reconcile-six-20261118/pr200/run-focused.sh`, com um novo caminho de log para não sobrescrever histórico.

## Limites explícitos

Não foram executados build/tsc globais, banco, ERP, IA, storage ou RPA reais. Não foram alterados Drizzle, SQL/migrations, executores, package/lockfile, Docker, LLM global, auth/context/SDK, workers/crons ou segredos. SQL fonte preexistente não foi executado nem alterado. A validação usa doubles transacionais e parser/serviços reais nos testes pertinentes; não prova comportamento contra banco real nem integração de produção. Build/tsc globais permanecem a cargo da revisão integradora.

Não houve push, `gh`, merge ou Publish. Não foi operada outra worktree nem modificado o WebDev `/home/ubuntu/hospital_file_manager`. Não foram incorporados arquivos do trabalho sobreposto da PR #186 (`CobrancaContratualAviso`, `ContaConvenioDetalhes`, `contasConvenioRouter`).
