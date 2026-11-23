# Performance do demonstrativo — DOM real offline

Esta suíte monta a página React original, os controles Radix e o React Query reais. Somente tRPC/auth/hospital são fixtures inteiramente fictícias; não importa servidor/banco, não grava valores financeiros e não acessa Portal. Instrumentação do Profiler, contadores de corpo de linha e JSON acontece apenas no bundle em memória. As mutações mock registram/resolvem/rejeitam; a invalidação usa `QueryClient.invalidateQueries` real para distinguir caches invalidados de requests executados.

## Linux, sem instalar dependências

Defina diretório de evidência absoluto fora do clone e HOME/cache/temp privados. Chromium é iniciado separadamente com pipe privado e interceptação que aborta todos os requests. Não usar browser compartilhado. Em um clone com `node_modules` disponível:

```bash
ROOT=/caminho/absoluto/clone
OUT=/caminho/privado/evidencia
mkdir -p "$OUT" "$OUT/home" "$OUT/cache" "$OUT/tmp"
# Use TMPDIR curto (socket Unix do Chromium tem limite de comprimento).
env -i PATH=/caminho/node22/bin:/usr/bin:/bin \
  HOME="$OUT/home" TMPDIR="$OUT/tmp" XDG_CACHE_HOME="$OUT/cache" \
  DATABASE_URL='' APP_DATABASE_URL='' \
  NODE_OPTIONS="--max-old-space-size=4096 --require=$ROOT/tests/recursar-replicar-demonstrativo/network-guard.cjs" \
  GLOSA_PERFORMANCE_EVIDENCE_DIR="$OUT" \
  node "$ROOT/client/src/lib/demonstrativo-performance-dom/run-dom.cjs"
```

Repita com `run-opening.cjs` em outro OUT para medir abertura/contexto. `GLOSA_VOLUMES=100,500,1000,5000` é o padrão; permite execução focada. Timeout de inspeção é 180 s para 5000 linhas em React DEV/headless. Não é SLA. Uma amostra de abertura e três amostras de selecionar todos por volume; selecionar todos muda N linhas, enquanto seleção parcial deve executar somente a linha alterada. Não há paginação/virtualização ou omissão silenciosa de IDs.

Para reprodução red dos mesmos asserts, `GLOSA_SOURCE_ROOT=/clone/baseline` aponta apenas a fonte original (sem editar baseline) e `GLOSA_EXPECT_RED=1` conserva todos os resultados fail no JSON. Não considerar red como aprovação; esse modo apenas permite completar a coleta. Não há mascaramento ou alteração dos asserts.

## Evidências e limites

`dom-evidence.json` registra pass/fail, erros/warnings, requests abortados, queries/mutações/invalidações sintéticas, contadores e commits. `opening-evidence.json` registra abertura nos quatro volumes; `instrumentation.json` e `bundle-inputs.json` identificam fonte e grafo. Screenshots têm dados fictícios e CSS baseline versionado; não são homologação de auth/responsividade ou de escrita real.

Critérios: abertura sem detalhes antecipados; contexto contratual independente; seleção todos/parcial; uma mutação de aceite; duas queries válidas pós-aceite, nenhuma disabled com seletor vazio; mesmo recorte visível e bloqueado no refresh; erro não pronto; resposta tardia invalida origem sem leak; erro incerto sem retry; tokens compactos. PR219 continua sendo a suíte complementar de recursar/replicar/diálogos/A-B-A. Seu mock legado recria arrays a cada render; ao validar revisões por identidade, o mock precisa conservar referência por chave/revisão (como React Query) e executar onSettled. Não remover guardas de produção para compensar uma fronteira artificialmente instável.

Tempos do Profiler são React development; concorrência, layout/headless e payload sintético afetam magnitude. Não equivalem a produção, rede, SQL, COMMIT, autenticacão real ou benefício em um hospital específico. XLSX, lazy rota, transporte, ranges e cálculos financeiros não fazem parte desta alteração.
