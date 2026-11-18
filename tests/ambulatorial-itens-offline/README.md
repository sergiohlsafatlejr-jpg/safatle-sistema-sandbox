# Prova DOM offline do botão Itens ambulatorial

A entrada versionável é `client/src/lib/ambulatorialItensNavegacao.dom.test.ts`. Ela compila **EsteiraAmbulatorialPanel.tsx, App.tsx, Wouter, NotFound e componentes UI reais**, incluindo o aviso agregado real da listagem. Não reimplementa rotas nem handlers do painel. `build.mjs` registra os inputs/aliases reais e os hashes SHA-256 da mesma suíte em cada saída privada.

## Limitação rigorosa

Esta prova comprova **clique, correspondência de rota, URL/parâmetros recebidos por um probe e Back**, não o backend nem a tela inteira de itens. `ContaConvenioDetalhes` e `ContaConvenio` são probes lazy que somente leem `useLocation` e `useSearch` reais do Wouter. Não montam os hooks/dependências de negócio. A página `FabricaFaturamento` é substituída por um invólucro que monta o **painel real**. Autenticação e seleção de estabelecimento são stubs positivos, sem provar login/permissão reais. Demais páginas lazy fora do recorte são stubs vazios. `listarContas` e `resumoLotesAmbulatoriais` retornam objetos sintéticos locais; as entradas são registradas, mas não implementam filtragem, paginação, autorização ou queries SQL. O hospital global é deliberadamente diferente dos hospitais das linhas.

O 13º caso **não finge montar o aviso da tela destino**. O build lê `ContaConvenioDetalhes.tsx` da origem selecionada, extrai por AST o gate JSX de `CobrancaContratualAviso` e os inicializadores reais de `fabricaContaIdUrl`/`resumoIdUrl`, exige o contrato estático abaixo e salva expressão, linha e hash em `real-notice-condition.json`:

```tsx
params.get("origem") === "XML" && !fabricaContaIdUrl && !resumoIdUrl && !isLoading && !!itensData?.items.length
```

No navegador, essa expressão extraída é avaliada com os parâmetros **observados no probe após clique real**, `isLoading` e itens sintéticos. Com itens carregados, a URL sem IDs mantém o gate elegível; carregamento/ausência de itens ainda o bloqueiam. Controles negativos acrescentam separadamente cada ID positivo à URL observada e exigem gate falso. Isso protege apenas a **elegibilidade do gate real** — não comprova renderização do aviso, dados, comparativo, queries ou backend da tela destino. Se a expressão/inicializadores reais mudarem, a verificação estática falha para revisão explícita.

Nada chama banco, backend, IA, XML real, importação, liberação ou mutação. `useMutation().mutate` registra e lança erro se disparado. Chromium `/usr/bin/chromium` headless roda com `offline=True`, workers bloqueados e hostnames sem resolução. Playwright atende somente documentos/JS/CSS de `fixture.invalid` com arquivos locais e aborta todo outro request. Fetch/XHR/WebSocket/EventSource/sendBeacon também estão bloqueados. A suíte exige zero tentativas de API/rede e zero mutações. Não há servidor HTTP nem browser MCP.

## Contrato de navegação

Destino somente `/conta-convenio-detalhes?numeroConta=...&estabelecimentoId=...&sourceHospitalId=...&origem=XML`, com `numeroLote` opcional, `arquivoId` do XML final (fallback faturamento **somente** se final `null`/`undefined`/`''`) e `competencia` apenas se presente na linha. Toda assertiva de destino exige ausência explícita de `fabricaContaId` e `resumoId` na URL e no probe. `contaConvenioResumoId`/`id` da linha não são seletores XML: valores positivos, zero ou texto inválido não devem ser transmitidos nem invalidar a navegação XML. Hospitais/guias/arquivos inválidos continuam fail-closed com Itens visível, desabilitado e sem navegar.

## Comandos finais

O `cwd` técnico do terminal é `/home/ubuntu/hospital_file_manager`; cada comando abaixo faz `cd` para a worktree isolada. Não editar WebDev/base. Vitest recebe ambiente limpo, `DATABASE_URL=''` e o network-guard existente. Os filhos do runner recebem apenas env sanitizado (sem `NODE_OPTIONS`, proxies, URLs ou credenciais).

```bash
cd /home/ubuntu/safatle-ambulatorial-itens-validation

# Mesma suíte, App/Panel reais da BASE; vermelho esperado, sem relaxar assertivas.
env -i PATH="$PATH" HOME=/home/ubuntu LANG=C.UTF-8 DATABASE_URL='' NODE_ENV=test \
  NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs \
  AMBULATORIAL_ITENS_DOM_ROOT=/home/ubuntu/safatle-pr206-merge-validation \
  AMBULATORIAL_ITENS_DOM_DIR=/home/ubuntu/private/ambulatorial-itens-404/baseline-dom-final/dom \
  ./node_modules/.bin/vitest run client/src/lib/ambulatorialItensNavegacao.dom.test.ts \
  --pool=forks --maxWorkers=1 --minWorkers=1

# Mesma suíte, corretiva; captura funcional nova ao término.
env -i PATH="$PATH" HOME=/home/ubuntu LANG=C.UTF-8 DATABASE_URL='' NODE_ENV=test \
  NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs \
  AMBULATORIAL_ITENS_DOM_DIR=/home/ubuntu/private/ambulatorial-itens-404/corrective-dom-final/dom \
  AMBULATORIAL_ITENS_DOM_PREVIEW=/home/ubuntu/reports/ambulatorial-itens-404/previa/itens-navegacao-ficticia.png \
  ./node_modules/.bin/vitest run client/src/lib/ambulatorialItensNavegacao.dom.test.ts \
  --pool=forks --maxWorkers=1 --minWorkers=1
```

O diretório via env é obrigatório; o teste não se desliga silenciosamente quando falta. Para novas reexecuções, usar novo `<run>/dom` privado e preservar saídas anteriores. Logs, bundle e JSON não são versionados. A prévia usa dados inteiramente construídos ficticiamente, CSS real e classes originais do painel, sem polish nem captura do usuário; somente o invólucro identifica a prova sintética. A opção `--preview` do `dom.py` aceita exclusivamente o caminho de prévia acima.

## Recorte dos 13 cenários

1. Rotas `/conta-convenio` e `/conta-convenio-detalhes` existentes; caminho antigo `/conta-convenio/<guia>` encontra NotFound real.
2. Clique canônico preserva guia textual com zeros iniciais, espaços, `/`, `&`, `+`, `?`, `#` e `ç`.
3. Mesma guia em hospitais/XMLs distintos; IDs de hospital usam linha, não global; competência ausente não é inventada.
4. Atualizar faz refetch e clique após rerender usa identidade XML atualizada, lote e competência da linha.
5. Metadata opcional ausente, sem filtros fictícios inventados.
6. Fallback faturamento para final `null`, `undefined` e `''`; final presente prevalece.
7. Todos os hospitais/guias/arquivos inválidos originais: Itens visível e desabilitado sem navegar; XML final inválido não cai em fallback.
8. IDs operacionais positivos/zero/inválidos não invalidam seleção XML nem entram na URL/probe; gate real do aviso verificado por AST e avaliado somente com URL observada e loading/itens sintéticos.
9. XML puro, fast-track, senha e aviso contratual independentes; leitura do aviso não altera badge pendente nem mutação.
10. Flags de importação/aviso não contaminam URL de itens.
11. Back real retorna ao painel e novo clique preserva segunda linha.
12. Atualizar validade de linha inválida para válida não deixa handler stale.
13. Zero mutação, chamada de API/rede/backend e erro React; bundle sem backend.

Nenhuma auditoria fora destes dois achados: guard de Itens e transmissão indevida dos IDs operacionais. Não há branch/mode que adapte expectativas ao baseline. Resultados finais observados e resultados vermelhos anteriores ficam registrados em `DOM.md` privado; não constituem aprovação humana, merge ou publicação.
