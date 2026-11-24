# Limpeza ambulatorial por lote — DOM offline

O harness compila `PainelLotesAmbulatoriaisLimpeza.tsx` real, com React 19, TanStack Query e componentes UI/Radix reais. Apenas tRPC/toasts e props do pai são mocks; os mocks de revisão usam `fetchQuery`/`cancelQueries` reais para exercitar deduplicação e cancelamento da consulta. Reutiliza esbuild + Chromium via pipe da infraestrutura DOM existente; o driver instalado é **Puppeteer**, não Playwright. Não instala dependências e não acessa API, router, banco, XML real, pacientes ou segredos.

O Chromium tem perfil privado, não abre porta HTTP e encerra em `finally`. `network-guard.cjs` bloqueia todo TCP/TLS/DNS/fetch de Node; o browser aborta toda requisição e bloqueia resolução de hosts. Variáveis são limpas por `env -i`; não se lê `.env`.

## Executar

Na worktree autorizada, com Node/Chromium já instalados:

```bash
cd /home/ubuntu/wt-prb
mkdir -p /tmp/prb-dom-home /tmp/prb-dom-tmp /home/ubuntu/reports/limpeza-ambulatorial-20261124/frontend-dom
env -i PATH="$PATH" HOME=/tmp/prb-dom-home TMPDIR=/tmp/prb-dom-tmp \
  XDG_CACHE_HOME=/tmp/prb-dom-home/cache NODE_ENV=test \
  NODE_OPTIONS="--require=$PWD/client/src/lib/limpezaAmbulatorialLotesDom/network-guard.cjs" \
  LIMPEZA_DOM_OUT=/home/ubuntu/reports/limpeza-ambulatorial-20261124/frontend-dom \
  node client/src/lib/limpezaAmbulatorialLotesDom/run.cjs
```

O caminho de TMP deve ser curto por causa do limite de socket Unix do Chromium. Saída fora do repositório: `dom-evidence.json`, `painel-lotes-ficticios.png`, `revisao-lote-ficticio.png`, bundle e CSS de teste. As capturas são privadas e inteiramente fictícias; não devem ser publicadas nem enviadas para hosting público.

## Cobertura

Cards informativos/nomes auxiliares/fallback IDs; competência `YYYY-MM` normalizada para `YYYY/MM`, PS preservado; totais/status; concluir lote integral com hash humano original; envio proibido antes da conclusão e condicionado a nova revisão/protocolo/declaração; bloqueios IPASGO/divergências/outro setor; fechamento e reabertura; filtros e A-B-A; respostas tardias/troca de lote/unmount; cancelamento de consulta anterior da mesma identidade; duplo clique e busy ref; cancelamento lógico sem promessa de abortar mutação; protocolo capturado e inputs bloqueados; sucesso/falha antigos não deslocam/habilitam modal novo; CONFLICT exige atualização explícita; carregamento/erro/vazio; sanitização de erros SQL/URLs; hash e identidade inválidos; invalidação de resumo/revisão/setores/listarContas.

A regressão `esteiraAmbulatorialCorretivaDom/run.cjs` também recebe suporte de utils/resumo novo no mock, mantendo página e painel reais, e verifica os fluxos individuais, outros setores e modo importador.

Não prova autorização/transação/CAS no backend, homologação física, transmissão ao convênio ou implantação. Não produz migration, commit, push ou deploy. O contrato permanece em `/home/ubuntu/reports/limpeza-ambulatorial-20261124/CONTRATO-BACKEND.md`.

## Reteste da corretiva de sessão

Em 24/11/2026, os 29 checkpoints foram reexecutados contra o painel corrigido. A fixture fornece o tracker `criarEpochsAmbulatoriais` real e `validarResumo`/`queryScope` obrigatórios; o transporte usa `getQueryKey` real do tRPC para que hooks, cancelamento, invalidação e certificação consultem a mesma chave. Não se envia `queryScope` como parâmetro RPC.

A prova nova de A pendente → perfil B → resposta A ignorada → fetch B confirmado está na suíte **da página completa**, com 26 checkpoints (22 anteriores + 4 novos), não é inferida dos antigos 29. Logs/capturas dessa execução ficam em `/home/ubuntu/reports/limpeza-ambulatorial-20261124/corretiva-dom` e `corretiva-pagina`. Unitários adicionais com QueryClient/QueryObserver verdadeiros ficam em `client/src/lib/esteiraAmbulatorialCorretiva.test.ts`.
