# Glosas aceitas pela análise — marcação e valor potencial do recurso

## Solicitação e base

Sergio esclareceu em 13/11/2026 que os itens aceitos na importação devem aparecer com selo Aceita e sem valor a recursar, conforme a referência visual. Confirmou que a próxima atualização deve alcançar os itens já importados. Base publicada: PR #195, merge `353b08314b64e756edabc823e43414d0572a61a0`, checkpoint `96d07d92`. Branch própria: `fix/glosas-aceitas-valor-recurso-exibicao`.

## Comportamento entregue

Na abertura dos detalhes, nas abas Por Guia/Paciente, Por Item e Por Motivo, `classificacaoGlosa === "aceitar"` apresenta selo vermelho **Aceita**, origem **Decisão da análise (Não)** e **Vlr Recurso R$ 0,00**. Funciona também no modo legado e para decisões efetivadas antes desta atualização. Não exige reimportação, callback ou armazenamento de sessão.

O selo da decisão e o zero são não acionáveis. Não há botão fictício de desfazer um aceite operacional que nunca foi gravado; não há atribuição ao responsável de uma marcação manual. Motivo e data, quando presentes, continuam identificados como dados da decisão.

`recursar` (Sim), ausência de decisão e classificação inválida mantêm o valor/controlador anteriores, salvo aceite operacional verdadeiro já existente, que continua respeitado. A flag explícita `true`, `1` ou `"1"` significa aceite operacional; `"0"` não é convertida por truthiness. Não inferir decisão por filtro, URL, status, valor ou outro item da guia.

## Preservação dos dados e da operação

A mudança é somente frontend. O helper é puro, sem modificar os objetos recebidos. Não grava ou recalcula `valor_recurso`, `glosa_aceita`, histórico, justificativas ou qualquer dado real. Não cria, fundamenta ou envia recursos; não altera elegibilidade das ações operacionais legadas. Os handlers/mutations e suas guardas de hospital, filtros, geração e respostas antigas permanecem.

Os totais agrupados, indicadores e Excel mantêm os cálculos **operacionais**, identificados na tela. Podem diferir do valor potencial zero do detalhe, inclusive em guia mista. Esta entrega não recalcula total de guia inteira com base em uma decisão e não altera exportação para simular regularização financeira.

Backend, importador, SQL, permissões, dossiê/modal, OCR, helper LLM global, upload/Poppler, schema/migrações, executores 0145/0146, dependências, Dockerfile e segredos estão intactos. Não houve consulta a registros reais, IA real, reimportação, DDL ou reaplicação da 0146.

## Validação final

| Verificação | Resultado |
|---|---|
| Bateria consolidada | **143 arquivos / 3.358 testes Vitest aprovados** |
| Legado 0145 offline | **165 testes Node aprovados**, usando baseline imutável |
| Procedimento 0146 offline | **109 testes Node aprovados**, sem execução de migration |
| Build fullstack | Aprovado |
| `db:check` com URL sintética | Aprovado |
| `git diff --check` e imutabilidade backend/artefatos | Aprovados |
| TypeScript | Mesmos **157 diagnósticos legados, zero novos**; não declarar verificação global limpa |
| Fontes testadas | Hashes finais conferidos; nenhuma fonte alterada durante a bateria |
| Revisão independente | Favorável no escopo visual, sem bloqueios novos identificados |

Provas DOM reais offline: **18/18 cenários status/zero**, **35/35 ponte** e **44/44 importador**. São níveis distintos executados por wrappers, não devem ser somados à contagem Vitest. Há 30 casos unitários novos de classificação/flag/valor. Cobertura inclui decisões já importadas, três abas mistas, badge/zero não editáveis, nenhuma mutation na abertura/clique do selo da análise, Sim/ausente/inválida preservados, valores/flags/KPIs intactos, hospital/URL inválidos, troca de hospital e respostas antigas.

A primeira bateria foi preservada: 3.357 testes passaram e um harness legado recusou o import do helper visual novo. Adaptada exclusivamente a lista de imports permitidos desse harness, conservando suas vinte asserções e bloqueios; a repetição completa passou com 3.358 testes. Nos runners de status/ponte foram adaptadas apenas as expectativas de apresentação individual Não e de cabeçalho, mantendo as provas de isolamento, valores brutos, decisões mistas, defesa e zero writes.

## Prévia e limites

A prévia usa a página React real, Chromium headless por pipe, fronteiras tRPC/hospital fictícias e rede bloqueada. É rotulada **DADOS FICTÍCIOS — PRÉVIA PRIVADA OFFLINE — CSS TESTE**. Não é homologação de dados ou produção, nem comprova identidade pixel a pixel com CSS publicado.

A validação usa Node LTS e ambiente sintético com `DATABASE_URL=''`, segredos fictícios e guard de rede. Não inicia backend para testes. Não foram testados endpoints, IA, importação ou exportação reais.

## Promoção

Apresentar SHA/PR/testes a Sergio antes de merge ou publicação. A preparação desta corretiva não autoriza sincronização do WebDev, alteração de filas ou dados. Na promoção autorizada, conferir exclusivamente catálogo/contagens, parar em incompatibilidade ou fila ativa e promover somente esta revisão. Checkpoint não equivale a Publish; verificar a versão pública antes de declarar publicação.
