# Glosa acatada — validação frontend offline

Esta fixture monta a página **real** `RecursoGlosaDemonstrativo` e seus componentes UI com dados inteiramente sintéticos. Não importa backend, banco, autenticação real, storage ou IA. O bundle é construído localmente com esbuild e CSS Tailwind locais. O navegador usa Chromium offline; arquivos são atendidos por interceptação, sem iniciar servidor HTTP. Qualquer pedido fora dos três arquivos locais é abortado e invalida a prova. As mutações são mocks que registram e lançam erro se chamados.

## Executar

No worktree reservado, com Node 22, pnpm 10.4.1, Python Playwright e `/usr/bin/chromium` já instalados:

```bash
DATABASE_URL='' GLOSA_ACATADA_EVIDENCE_DIR=/caminho/privado \
  node tests/glosa-acatada-offline/run-dom.cjs

DATABASE_URL='' node node_modules/vitest/vitest.mjs run \
  client/src/lib/glosaAcatadaExibicao.test.ts \
  client/src/lib/glosaAcatadaExibicaoDom.test.ts
```

`run-dom.cjs` limpa o ambiente dos subprocessos, força `DATABASE_URL=''` e carrega o bloqueador de rede Node existente antes do build. O Chromium é controlado por pipe pelo Playwright, com rede offline e interceptação. O Vitest unitário não recebe o bloqueador Node porque o próprio Vite resolve `localhost` na inicialização; estes unitários importam somente o helper puro. Nenhum endpoint do produto é consultado.

## Cobertura

55 casos unitários verificam decimal canônico, cifra exata inclusive acima da precisão inteira segura, contagens/contratos inválidos, zero confirmado versus ausência de contrato, aprovação e decisão sem pagamento, parcial e preservação de flags/valores.

O teste DOM reúne 45 verificações: as 32 originais são preservadas (pago integral e parcial nas três abas, Não sem pagamento, deferido sem recebimento, texto acatado sem fato financeiro, vínculo ambíguo, registro inválido, contrato ausente, filtros de busca/convênio/competência/data, erro/refetch/loading/placeholders/ausência em lista e detalhe, hospital zero e URL inválida, saldo de classificação sem dupla subtração, modo leitura e zero mutações). Consultas React Query **reais**, com promessas locais, comprovam que respostas tardias da lista e detalhe do hospital antigo não contaminam o novo; o cache permanece isolado pela chave do hospital.

As 13 regressões P2 adicionais cobrem duas linhas XML com IDs distintos nas três abas, com ambos marcadores informativos, somente `fonte='envio-informativo'`, somente `somenteLeitura` e aceite herdado. Checkboxes desabilitados não selecionam mesmo removendo `disabled`; callbacks React de lote/IA/replicação são invocados ignorando a restrição visual. Nenhuma seleção, editor ou mutation é permitida, e o resumo original permanece intacto. A prova retém callbacks de demo (aceitar/reverter/abrir editor/blur/Enter/lote/IA/contrato/aceite automático) antes da troca para XML e confirma bloqueio também dessas closures e do modal anterior.

`build.mjs` instrumenta exclusivamente o bundle sintético para expor os handlers originais e seu estado em `fallbackProbe`; a página de produto não exporta esse probe. A guarda não é reimplementada no teste. Durante a preparação dos dois editores demo, apenas o autofocus é suprimido para não provocar um blur/mutation legítimo antes da troca para XML; os callbacks de blur e Enter são preservados e testados após a troca.

Prévia desktop, cartão e mobile são screenshots originais do DOM sintético, sem colagem de dados reais. A tabela mantém rolagem horizontal em mobile, como a página existente.

A seleção operacional `aceita` mantém código, handlers, KPIs e ações; rótulos nesta página explicam não recorrer, nunca dinheiro pago. Não há registro de recebimento, botão financeiro ou alteração automática de aceite.

## Limites

Esta prova é exclusivamente apresentação/isolamento de frontend. Não substitui os testes de vínculo, prova de pagamento, SQL, autorização ou integração real do backend. Não demonstra deploy nem autoriza merge/produção. Gate consolidado de tipos/build/regressões é do coordenador.
