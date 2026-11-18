# DOM offline — integração da orientação de Glosa acatada

Carrega a página React real e os componentes locais por esbuild; substitui somente hooks tRPC, autenticação, hospital, navegação, toast e modais externos por fixtures inteiramente fictícias. Chromium usa `offline=True`, service workers bloqueados e interceptação de todos os pedidos para `fixture.invalid`. Não inicia servidor, banco, API, IA/RPA, cron ou anexos.

```bash
cd /home/ubuntu/safatle-glosa-acatada-orientacao-validation
DATABASE_URL='' \
NODE_OPTIONS='--require /home/ubuntu/reports/issue168/network-guard.cjs' \
GLOSA_ACATADA_ORIENTACAO_EVIDENCE_DIR='/home/ubuntu/reports/glosa-acatada-orientacao/ajuste-integracao' \
/home/ubuntu/.local/share/pnpm/.tools/pnpm/10.4.1/bin/pnpm exec vitest run \
  client/src/lib/glosaAcatadaExibicao.test.ts \
  client/src/lib/glosaAcatadaOrientacaoDom.test.ts
```

O diretório de evidências deve ser explícito e absoluto. O runner grava resultados em `dom-orientacao-results.json` e capturas funcionais em `previa/*.png`. Nesta rodada, a pasta **nova** `ajuste-integracao` preserva todos os resultados e capturas anteriores. São usados somente Hospital inteiramente fictício, referência FICTICIA-ORIENTACAO e pagamentos 123,45/45,60; 169,05 é o agregado sintético desses dois contratos.

O contrato final é `glosaAcatadaDataTextual`, ISO civil validado de origem `orientacao_legada`, exibido como **Data informada na orientação**. Manual/P2 não recebem data; `glosaAcatadaDataPagamento`, `dataAceite` e `dataPagamento` jamais viram fallback. `conflito` aparece como **Fontes conflitantes — fora do total**, com zero combinado, sem badge pago, origem ou data. `glosaAcatadaManualValor` permanece diagnóstico, nunca somado. `totalItensAcatamentoConflito` é opcional: ausência preserva compatibilidade sem inventar zero; presença malformada torna o resumo indisponível.

Cobertura DOM: P1/P2 com origem explícita, parcial, manual, origem/data/contador ausentes, ausência/inconsistência do contrato, Não recorrer separado, ambíguo/inválido, conflito textual e manual nas três abas, somente conflitos com total zero, contador/valor malformados, ISO inválido sem fallback, resumo integral versus página, loading/refetch/erro/placeholder, filtros, React Query e respostas tardias entre hospitais, XML informativo não mutável, zero mutações/erros React/rede externa.

A prova **unitária integrada** está em `client/src/lib/glosaAcatadaExibicao.test.ts`: importa diretamente `camposGlosaAcatada` e `resumoGlosaAcatada` do backend real, puro e sem DB, e passa suas saídas aos helpers frontend. O runner DOM não interpreta padrões nem executa SQL.

A tipagem global retorna exit 2 por dívida preexistente; compare seus locais com a baseline, não declare sucesso global. O build é apenas cliente e escreve na pasta de evidências, não publica nada. As suites backend são somente executadas, nunca modificadas por este frontend. A suite diferencial backend usa SQLite sintético `:memory:`; não é conexão a banco real nem homologação MySQL/TiDB.
