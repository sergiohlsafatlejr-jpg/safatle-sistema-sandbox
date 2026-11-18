# Ambulatorial — correção da ação Itens

## Defeito e solução

O botão **Ações → Itens** da Esteira Ambulatorial construía um endereço em `/conta-convenio/<guia>`. Essa rota não existe no roteador da aplicação; o resultado era a página 404 antes de carregar a tela de detalhes.

A correção usa a rota existente `/conta-convenio-detalhes` e envia a guia no parâmetro `numeroConta`. O hospital da própria linha é enviado em `estabelecimentoId` e `sourceHospitalId`, com `origem=XML`; o estabelecimento global do usuário não substitui o hospital de origem.

Quando presentes na linha, o link preserva lote, arquivo XML e competência. O arquivo final tem prioridade; somente sua ausência permite usar o arquivo de faturamento. Uma referência XML presente mas inválida impede a navegação, em vez de remover silenciosamente o filtro. Linhas legadas sem referências opcionais continuam abrindo por guia/hospital explícitos, sob as guardas já existentes da API. Não se inventa competência a partir do filtro global.

Os IDs operacionais de resumo e conta da Esteira não são transmitidos: não são seletores da consulta XML nessa página e sua presença ocultaria o aviso XML × Contrato. Os seletores de hospital, guia, lote e arquivo continuam explícitos; o aviso contratual preserva seu opt-in original.

## Preservações

Não há alterações no backend, autorização, schema, migrações, página de detalhes, roteador global, importação, auditoria, status, comparativos, preços ou automações. O modo XML puro e o aviso contratual continuam com as mesmas regras anteriores. O helper apenas constrói o endereço; não atualiza contas nem dispara mutações.

A guia permanece texto, incluindo zeros iniciais e caracteres especiais codificados corretamente. Se a identidade essencial estiver ausente ou inválida, o botão fica desabilitado com orientação para atualizar a listagem.

## Verificação

Os testes unitários verificam o contrato com a rota registrada e os parâmetros lidos pela página existente. A regressão Chromium usa a listagem e o roteamento reais com autenticação, dados e página de destino substituídos por componentes sintéticos; comprova clique e encaminhamento, não a leitura de itens reais nem homologação de banco.

Os gates da revisão incluem regressões da Ambulatorial, isolamento hospitalar, snapshots/itens XML e comparativos, build, verificação estática de artefatos Drizzle, comparação de dívida TypeScript com a main-base e `git diff --check`. Resultados e revisão exata são registrados na descrição da PR após o congelamento.

## Publicação e uso

Preparar esta branch não autoriza merge, sincronização ou publicação. Sergio aprova a revisão exata antes da promoção.

Após a publicação autorizada, voltar à Esteira Ambulatorial e clicar novamente em **Itens**. Endereços antigos na rota inexistente não foram transformados em aliases; recarregar uma aba já parada nesse endereço antigo continuará sendo diferente de abrir o link corrigido pela listagem.
