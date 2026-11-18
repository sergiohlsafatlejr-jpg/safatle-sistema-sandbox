# Reconciliação da PR #186 — aviso XML x Contrato

## Revisões e escopo

Base imutável: `e3d6c94efaddc70d54fea0ac16b04fe2eb37bcc2`. Origem: `github/pr186-reconcile-six`, SHA `19db520b6eff571ccf15e49a193dadf8959f3a74`. Merge-base entre origem e base: `5199039b09948e22a1f3ba3b280e036f57670fbf`. Branch local: `reconcile/pr186-main-20261118`.

Foi analisado `git diff merge-base(origem,base)..origem`: dez arquivos, 480 adições e quatro remoções. Não houve cherry-pick, reaplicação integral da branch antiga, push, merge, edição/fechamento de PR ou Publish.

## Evidência de atendimento parcial na base

A base já tem o comparador decimal somente leitura em `server/faturamentoDossieIssue182.ts` (commit antecedente `feb2470`). Ele preserva dados publicados, usa preço aplicável à data de execução individual, mantém zeros válidos e retorna falha contratual sanitizada. O teste `server/faturamentoDossieIssue182.test.ts` exercita o consumidor real `itensPorGuia`, precedência hospital/global, datas individuais, TUSS, duplicados, centavos e falhas.

Faltava a ligação desse aviso à leitura XML de `contasConvenio.listarItens` e à tela `ContaConvenioDetalhes`. Na base o endpoint não aceita `incluirComparativoContratual` e retorna itens sem esses campos; a tela não solicita nem mostra o aviso contratual. O serviço ambulatorial já faz auditoria de preços e retém divergências; isso é regra histórica distinta do novo aviso e permanece intacto.

## Delta útil mínimo portado

- Adaptador `server/cobrancaContratualItensConta.ts`: usa exclusivamente `valorTotal` XML como total cobrado, chama o comparador existente e anexa apenas seus cinco campos. Não publica o campo temporário `valorFaturado`; mantém alinhamento por índice e preserva status, divergências, quantidade, data e preços originais.
- `listarItens`: opt-in opcional `incluirComparativoContratual`. Ausente/false mantém resposta legada e não consulta preços. True exige origem XML explícita sem referência bancária; mantém guardas hospitalares/snapshots e todos os filtros originais. O enriquecimento acontece depois do isolamento automático do lote mais recente, quando aplicável. Nenhuma consulta SQL foi criada ou alterada.
- Painel `CobrancaContratualAviso` montado só na tela XML explícita: padrão **XML puro (sem comparativo)**. O usuário pode selecionar **XML x Contrato (apenas aviso)**. A consulta extra é somente leitura e habilitada apenas nesse modo. Mudar hospital/conta/lote/arquivo/competência remonta o componente e descarta o opt-in anterior. Desligar o aviso oculta resultados; erro de consulta não mostra tabela antiga nem causa bruta. Campos ausentes ficam neutros, não viram zero/conformidade.

## Sobreposição #186 / #200 e partes não portadas

O reducer deve preservar o modo explícito: XML puro não solicita nem exibe comparativo; aviso contratual é opt-in e não participa de transições, retenções ou justificativas. Não foi alterado `EsteiraAmbulatorialPanel.tsx` nem `fabricaFaturamentoRouter.ts`, evitando conflito direto com a PR #200.

A agregação original do badge da listagem ambulatorial dependia de novo SQL sobre erros persistidos, misturando aviso de leitura com auditoria histórica. Não foi portada porque SQL está imutável e a interpretação de erros persistidos não garante que o aviso reflita a cobrança XML do recorte atual. Também não foram alteradas as descrições persistíveis de `esteiraAmbulatorialService.ts`: seria reescrever o texto de auditoria histórica, desnecessário ao aviso. O aviso por item e seu sentido ficam na tela de leitura, não no estado financeiro. Uma agregação nova na listagem exigiria escopo próprio.

Os helpers/resumos originais de UI não foram duplicados. Sua redação atribuía ausência de preço a contrato necessariamente vigente e usava verde para ausência de comparação; a entrega exibe estados neutros e distingue preço/contrato não elegível, base insuficiente e indisponibilidade, sem alegar perda financeira comprovada.

## Testes e limites

Ambiente dos testes: `env -i`, Node 22.23.4, `DATABASE_URL=` vazio, `JWT_SECRET` sintético, `NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs`; dependências existentes via symlink autorizado, sem instalação.

Comando focado: `pnpm exec vitest run server/cobrancaContratualItensConta.test.ts server/faturamentoDossieIssue182.test.ts server/services/issue161PrecoTemporal.test.ts server/issue168FabricaBancoRouter.test.ts --maxWorkers=1 --minWorkers=1`.

Resultado: quatro arquivos, 199 testes aprovados (11 novos da PR186, 21 do dossiê, 36 de temporalidade e 131 de snapshots/routers bancários). Os novos casos chamam o router real e o seletor/comparador reais com banco em memória; não são somente regex. Comprovam opt-in, retorno legado, total XML autoritativo, filtros hospital/conta/lote/arquivo/competência, isolamento automático, ausência de escritas, negação hospital/central/anônimo, origem ambígua/bancária, falha sanitizada, TUSS, datas individuais, duplicados e zero.

Chromium `/usr/bin/chromium`: cinco cenários aprovados em harness privado do componente real com cliente tRPC real e **todas** as requisições interceptadas, dados fictícios, nenhum servidor/backend iniciado. Verificados XML puro sem consulta, opt-in com estados distintos, desligamento, descarte por troca de identidade e falha API genérica sem erro React. Não equivale a teste integral da página em ambiente publicado. Transformação esbuild restrita ao harness/componente, não build completo. `git diff --check` aprovado. Build/tsc completos não executados: gates sequenciais pertencem ao parent/reducer.

Uma primeira execução encontrou um erro na fixture de central: o middleware negava permissão antes da guarda de hospital. A fixture foi corrigida para conceder acesso central e assim comprovar a segunda guarda, mantendo a expectativa `BAD_REQUEST`, zero leituras e zero escritas; nenhuma assertion de produto foi relaxada.

Nenhum banco real, ERP, SMTP, Inter, RPA, WhatsApp, IA ou storage real foi operado. `.env`, segredos e logs de usuários não foram consultados. Schema/Drizzle/SQL/migrações, ledger/executores, package/lockfile/Dockerfile, LLM global, autenticação/contexto/SDK, workers/crons e configuração permaneceram imutáveis. O WebDev preservado não foi operado.

Evidências privadas em `/home/ubuntu/private/reconcile-six-20261118/pr186/`; resultado sanitizado em `/home/ubuntu/reports/reconcile-six-20261118/pr186/RESULTADO.md`. Merge/Publish aguardam avaliação do reducer, gates sequenciais e autorização de Sergio para os novos SHAs.
