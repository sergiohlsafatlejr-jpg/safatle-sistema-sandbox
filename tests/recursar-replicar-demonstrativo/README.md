# DOM — Recursar e replicar justificativa no demonstrativo

Testes versionáveis da página React **real**, com fixtures **100% fictícias**, sem backend, banco, IA, dados hospitalares ou rede externa. Não modifica código de produto, não abre navegador compartilhado e não executa commit, push, merge ou deploy.

## Executar

Na raiz do repositório, com o `node_modules` já instalado (não instalar dependências nem acessar rede):

```bash
export PATH=/home/ubuntu/.nvm/versions/node/v22.13.0/bin:$PATH
export DATABASE_URL='' APP_DATABASE_URL=''
export NODE_OPTIONS='--require /home/ubuntu/reports/issue168/network-guard.cjs'
export RECURSAR_REPLICAR_DOM_CACHE_DIR=/home/ubuntu/private/recursar-copiar/final-dom
export RECURSAR_REPLICAR_DOM_EVIDENCE_DIR=/home/ubuntu/reports/recursar-copiar/final-dom
node tests/recursar-replicar-demonstrativo/run-dom.cjs
```

O runner requer também `network-guard.cjs` relativo a `__dirname`, com a mesma proteção da cópia sanitizada usada no sandbox. Em outro clone, a alternativa portável para `NODE_OPTIONS`, resolvida de forma absoluta a partir da raiz do repositório, é:

```bash
export NODE_OPTIONS="--require $(pwd)/tests/recursar-replicar-demonstrativo/network-guard.cjs"
```

Os dois diretórios de saída precisam ser absolutos, explícitos e fora do repositório. Use diretórios novos a cada rodada para preservar resultados anteriores. Fontes/harness/build usam caminhos relativos à raiz; o Chromium usa `/usr/bin/chromium`. O Node22 fornecido neste ambiente identifica-se como `v22.23.4` apesar do nome do diretório `v22.13.0`.

O runner carrega o guard obrigatório também no build e exige ambas as variáveis de banco vazias. Chromium é iniciado **exclusivamente por Puppeteer, headless, `pipe:true`, com perfil privado**, offline, sem service workers e com interceptação de todos os pedidos. Somente os três assets sintéticos previamente compilados são atendidos em memória; qualquer outra URL é abortada e falha a verificação final. Não existe servidor HTTP nem conexão a API de negócio.

## Arquivos e escopo

- `harness.tsx`: dados fictícios equivalentes à API atual: `somenteLeitura` e `estabelecimentoId` **ausentes**, `convenioId:number`, `valorGlosa`, `glosaAceita:boolean`, recurso e provas de pagamento explícitas. As fixtures de origem são congeladas e verificadas contra mutação.
- `build.mjs`: bundle da página real; mocks de hooks e procedures; probe inserido **somente em memória** no bundle de teste. Usa `dist/public/assets/index*.css` quando disponível ou compila isoladamente o **CSS real** `client/src/index.css`. Não compila backend. Registra SHA-256 dos três arquivos de produto relevantes, dos cinco arquivos desta suíte e do CSS da fixture.
- `run-dom.cjs`: asserts DOM, cliques nos controles reais dos fluxos positivos, fixtures deferred e capturas desktop/mobile da prévia.
- `network-guard.cjs`: cópia sanitizada do guard de isolamento, sem afrouxamento de regras.

Cobertura: três abas guia/item/motivo; 26 pendentes marcados e um aceito desmarcado; contador/habilitação/diálogo/uma RPC/IDs exatos; noop já A recursar; pagamentos totais/parciais, conflitos, vínculos, contrato desconhecido, fonte informativa/unknown e mais de 500 linhas; `somenteLeitura` inválido; fonte de replicação escolhida explicitamente e texto salvo literal; fonte aceita e paga apenas lida; só marcados e mesma operadora; preservar justificativas existentes por padrão e overwrite explícito; texto idêntico noop; protocolo com espaços/zeros e filtros exatos; duplo clique uma RPC; dialogs/closures antigos bloqueados por mudança de seleção/fonte/revisão/consulta/hospital/usuário/URL/A-B-A; conclusão tardia invalida **exatamente quatro caches da ORIGEM, uma vez cada**, em ambas as mutações, e não limpa a seleção nova; rejeição e commit incerto sem retry e sem expor erro interno; edição precisa concluir antes de replicar.

O controle **Decisão operacional real** seleciona **A Recursar**, e o teste compara `payload.decisao === query.decisao === 'recursar'`, IDs e demais filtros nas três abas. O arranjo `decisionScoped` responde explicitamente com fonte `classificacaoGlosa:'recursar'` e texto salvo, destino `classificacaoGlosa:'recursar'` sem texto. Ao selecionar **Pendentes**, responde somente com uma linha pendente sem justificativa: a fonte salva deixa de existir no recorte, o diálogo não confirma e não há RPC. Esses arrays predefinidos são contratos de resposta fictícia, **não reimplementação nem validação de SQL**. Outro par de casos captura closures antigas, troca Decisão pelo controle real e retorna a Todas (A-B-A), comprovando que elas não são reativadas. Nas rotas positivas padrão a decisão explícita enviada é `todos`.

### Instrumentação e limites honestos

Fluxos positivos principais usam os checkboxes, botões, comboboxes de fonte/convênio/Decisão operacional, opções, input de protocolo e diálogos reais. No teste focado de payload de filtros, competências/datas são preparadas pelos handlers originais via probe; isso valida encaminhamento e escopo, **não a interação UX dos dois multiselects**. Probe também chama handlers originais nos cenários negativos/closures antigas e oferece **um setter test-only** de seleção para simular a corrida de conclusão tardia, pois a UI real bloqueia nova seleção enquanto a RPC está pendente. Esse setter não reimplementa guards, não autoriza e não envia RPC. Para trocar Decisão após capturar uma confirmação antiga, Escape fecha o diálogo modal e libera o controle real externo; a closure capturada ainda contém a confirmação anterior.

O teste distingue o conjunto **marcado enviado à RPC** e os **destinos elegíveis da prévia**: o servidor revalida fonte, texto e todos os marcados, excluindo a fonte/aceitos/pagos/outro convênio/justificativas existentes conforme opção. Portanto `recebimentoIds` da replicação é o conjunto exato marcado, não apenas o preview.

São **RPCs mockadas**: estes testes não comprovam aplicação transacional, revalidação real, isolamento de banco, autenticação real, IA, integração ou produção. Falhas são preservadas em `results.json`, `.state.json` e `.html.txt`; contagens finais não incluem casos falhos como aprovados. Imagens `previa-desktop-1440.png` e `previa-mobile-390.png` usam apenas dados fictícios e CSS real; banner/margens são exclusivos do harness. Capturas não equivalem a homologação visual completa ou teste de todos os navegadores.
