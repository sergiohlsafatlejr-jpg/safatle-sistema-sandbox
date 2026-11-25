# DOM offline de internação

Execute em clone autorizado com allowlist, URLs DB vazias, guard Node herdado, namespace somente loopback, dependências RO e perfil/cache/TMP privados:

```sh
INTERNACAO_DOM_OUT=/caminho/privado node tests/internacao-lotes-dom/run.cjs
```

Não iniciar servidor de aplicação. O runner usa Chromium CLI/Puppeteer pipe, componentes reais de Limpeza e Faturamento, React Query e transporte sintético. Bloqueia requests externos e conserva evidências fora do repo. Testa consentimento vazio, sessão/A-B-A, refetch novo e igual, pré-await, callbacks tardios, filtros completos e ZIP. Não homologar banco/transmissão com estas provas.
