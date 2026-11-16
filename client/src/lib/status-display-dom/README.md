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

A suíte cobre decisões Sim/Não gravadas, mistos/parciais e ausência de classificação/contagens, operação divergente, abertura e clique em badges sem mutations, preservação de KPIs/valores/raw flags, detalhes nas três abas e respostas tardias de detalhes após trocar hospital/URL. Eventos de expansão, abas e badges são DOM reais; controles de recorte usam o callback público do Select através da instância React. Não testa comportamento do banco/API real, gravações autorizadas, OCR, importações ou dossiê.

## Valor potencial zero para decisões já importadas

O helper puro `aceiteValorRecursoExibicao` considera somente a classificação individual **exata** `aceitar` ou a flag operacional explicitamente verdadeira (`true`, `1`, `'1'`), nunca `Boolean('0')`. Não depende de URL, armazenamento, sessão, callbacks ou nova importação. O runner monta o componente REAL em modo legado sem importação, com seis linhas fictícias congeladas: Não/flag 0/valor original positivo, Sim/flag `'0'`, sem decisão, operacional legado, classificação inválida e Não com flag operacional legada. Nas três abas verifica badge destrutivo `Aceita`, origem `Decisão da análise (Não)`, zero não editável, clique/foco sem mutation e ausência de rollback operacional na decisão. Confere que os controles legados dos outros itens continuam disponíveis sem executá-los.

Também testa URL de aceite sem inferir aceite das demais linhas, URL/hospital inválido, resposta antiga de hospital e resposta antiga de URL, preservando raw flags/valores, defesa, KPIs e totais de guias mistas. As capturas `aceitas-zero-ficticios-{guia,item,motivo}.png` são screenshots do componente montado, não mockups.

**Adaptações intencionais de regressão:** `nao_badge_does_not_accept_operational_or_overwrite_defense` passa a exigir `Aceita`/origem da decisão/zero individual em vez de `Não marcado`, mantendo as antigas verificações de motivo, defesa, valor operacional de grupo, decisão de outros grupos e zero mutations. As duas provas de cabeçalho usam `Aceite / decisão` e o aviso da flag, substituindo apenas o rótulo antigo. A ponte `decision-bridge-dom` adapta somente a expectativa individual de aceitar; não reduz as asserções de escopo, data, defesa e não escrita. `totals_and_raw_flags_preserved` permanece integral, inclusive os valores monetários esperados.
