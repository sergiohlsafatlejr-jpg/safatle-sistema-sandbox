# Status da decisão — testes próprios de exibição

Esta suíte monta `RecursoGlosaDemonstrativo.tsx` do worktree atual com React, Radix e React Query reais em Chromium headless local por pipe privado. Só as fronteiras tRPC, hospital e autenticação recebem fixtures fictícias; nenhum backend é iniciado, nenhuma sessão real ou banco é importado. As fixtures são congeladas e consultas de detalhes podem resolver tardiamente, permitindo testar isolamento após trocar hospital e recorte na mesma montagem.

```sh
DATABASE_URL='' \
NODE_OPTIONS="--require $PWD/client/src/lib/decision-bridge-dom/network-guard.cjs" \
node node_modules/vitest/vitest.mjs run \
  --config client/src/lib/status-display-dom/vitest.config.mts
```

Dependências são as locais do projeto; Chromium padrão é `/usr/bin/chromium`. Pode ser configurado com `STATUS_DISPLAY_CHROMIUM`. `STATUS_DISPLAY_EVIDENCE_DIR` é opcional: sem ele, JSON e captura são gravados em diretório temporário, não há dependência de paths privados. O guard versionado existente é reutilizado sem alteração e impede rede inclusive loopback. O runner aborta qualquer requisição do renderer e desabilita DNS do Chromium.

A captura `previa-status-ficticios.png` é marcada **DADOS FICTÍCIOS / CSS TESTE** e usa somente o CSS baseline versionado de `decision-bridge-dom/product-baseline.css`, não publicação nem homologação visual de produção.

A suíte cobre decisões Sim/Não gravadas, mistos/parciais e ausência de classificação/contagens, operação divergente, abertura e clique em badges sem mutations, preservação de KPIs/valores/raw flags, detalhes nas três abas e respostas tardias de detalhes após trocar hospital/URL. Eventos de expansão, abas e badges são DOM reais; controles de recorte usam o callback público do Select através da instância React. Não testa comportamento do banco/API real, gravações autorizadas, OCR, importações ou dossiê. Os harnesses e testes da ponte legado não são modificados.
