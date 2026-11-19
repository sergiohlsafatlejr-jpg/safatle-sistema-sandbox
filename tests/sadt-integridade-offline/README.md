# SADT integridade — DOM offline estrito

O teste `client/src/lib/sadtIntegridade.dom.test.ts` renderiza somente o painel real `PainelLotesSadtLimpeza`, seus componentes React/Radix/Sonner reais e providers tRPC/TanStack reais. A entrada não importa router/server em runtime. O `httpLink` usa SuperJSON e faz GET/POST reais no browser para URLs HTTPS virtuais; Puppeteer responde inteiramente em memória, sem servidor HTTP, banco, ERP ou protocolo real. Queries de revisão e mutations ficam suspensas até `finish`, permitindo testar callbacks fora de ordem.

Todas as origens são interceptadas antes de navegar. Somente documento, bundle e cinco endpoints sintéticos registrados são permitidos; qualquer outra requisição é abortada e falha o caso, salvo probes negativos explicitamente registrados no teste de guardas. DNS Chromium usa `MAP * ~NOTFOUND`, perfil worker1 único, pipe CDP e background networking desabilitado. `DATABASE_URL` e `APP_DATABASE_URL` devem ser vazias e o guard Node obrigatório é validado pelo harness. O browser é fechado em `afterAll` com cleanup em `finally`; páginas são fechadas no `finally` de cada caso. Nenhum BrowserTools/WebDev é usado.

```bash
cd /home/ubuntu/safatle-pr208-fix-sadt
DATABASE_URL='' APP_DATABASE_URL='' \
NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs \
SADT_INTEGRIDADE_TEST_OUTPUT=/home/ubuntu/reports/pr208-corrective/sadt-dom/dom \
./node_modules/.bin/vitest run \
  --config /home/ubuntu/reports/pr208-corrective/sadt-dom/vitest.config.mjs \
  --reporter=verbose
```

Config privada: root da worktree SADT, um worker, fileParallelism false, somente o teste DOM novo e cache fora do produto. Para gates de composição, conservar as três variáveis de segurança e `SADT_INTEGRIDADE_TEST_OUTPUT` com caminho privado escolhido pelo parent. O fallback de output é privado; não depende de instalação. São emitidos JSON por caso (GET/POST/payload/DOM/controles/rede), screenshots sintéticas, bundle e metadados de ambiente/encerramento. **Falhas de expectativa segura são defeitos reportados, não aprovação do produto.** Sem build/tsc global, bateria ampla, commit/push/merge ou qualquer operação real.

A página tem CSS mínimo somente para legibilidade de screenshots; não é prova de layout responsivo/aparência da aplicação completa. Os botões e eventos DOM controlados são reais, mas o disparador `acaoExternaLinha` é uma prop sintética deliberada que reproduz ações permitidas pelo pai do painel. Nenhum callback privado de produto é chamado diretamente.
