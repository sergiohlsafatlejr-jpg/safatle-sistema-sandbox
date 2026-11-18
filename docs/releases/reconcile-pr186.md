# Reconciliação da PR #186 — aviso XML x Contrato

## Referências e limite desta complementação

Base: `e3d6c94efaddc70d54fea0ac16b04fe2eb37bcc2`. Origem: `github/pr186-reconcile-six`, SHA `19db520b6eff571ccf15e49a193dadf8959f3a74`. Merge-base: `5199039b09948e22a1f3ba3b280e036f57670fbf`. Branch exclusiva: `reconcile/pr186-main-20261118`; worktree `/home/ubuntu/safatle-reconcile-six-pr186`.

A primeira reconciliação (`dc1352d0fc05b4a30c22df7dcf3e8481e01900cc`) portou somente o aviso por item. Esta complementação trata exclusivamente a omissão do agregado na listagem ambulatorial; não integra PR #200 ou outras PRs e não é auditoria ampla. Sem cherry-pick integral, push, merge, gh, publicação ou execução de serviços reais.

## Correção da justificativa anterior

SELECT parametrizado e somente leitura **no código** é permitido. A frase anterior de que SQL estava imutável e vedava o badge foi incorreta e fica substituída por esta análise funcional.

O SQL original agregava `fabrica_erros_conta` por conta/hospital, `tipo_erro = 'preco_divergente'`, `corrigido = 'nao'` e impacto positivo. Não vinculava os registros ao `arquivo_xml_final_id`/`conta_convenio_resumo_id` vigente, nem distinguia a camada contratual de outros erros de preço. Contava auditoria persistida, excluía diferenças de impacto zero e tratava falha como zero. Não prova cobrança contratual do XML atual e não deve ser apresentado como prova de ausência de divergência, de retenção atual ou de perda financeira.

Na base atual, os campos físicos necessários já existem: `fabrica_contas` aponta o arquivo e resumo; `contas_convenio_resumo` contém origem/hospital/convênio/conta/lote/arquivo/competência; `contas_convenio_itens` contém o mesmo recorte, data individual, quantidade e `valorTotal`. Não foi criado ou alterado schema, índice, migration ou dado persistido.

## Entregas por módulo — não confundir cobertura

### ContaConvenioDetalhes / itens (primeira rodada, preservada)

`contasConvenio.listarItens` aceita opt-in `incluirComparativoContratual`; ausente/false mantém a resposta legada e não lê preços. O adaptador usa exclusivamente `valorTotal` XML autoritativo e o comparador decimal/temporal já existente. A tela XML explícita monta `CobrancaContratualAviso`, default **XML puro (sem comparativo)**, com **XML x Contrato (apenas aviso)** sob seleção do usuário. Identidade alterada remonta o aviso. Não foi alterado nesta complementação.

### EsteiraAmbulatorialPanel / listagem (omissão agora completada)

`fabricaFaturamento.listarContas` enriquece somente com opt-in true e tipo explícito `ambulatorio_sadt`, depois da paginação e das guardas hospitalares/setoriais originais. Default ausente/false não acrescenta campos ou leituras de XML/preço. A listagem tem toggle próprio **XML puro (sem comparativo)** por padrão; habilitar o aviso mostra resumo por guia, independentemente do badge persistido de regras. Troca de hospital/convênio/lote/XML/competência/filtro/busca descarta o opt-in, já na renderização do novo recorte. Durante refetch o agregado anterior não aparece; falha API oculta valores em cache e mostra mensagem neutra.

O helper `cobrancaContratualResumoAmbulatorial.ts` utiliza exclusivamente SELECT parametrizado, sem lock, transação ou escrita. Exige identidade física única do snapshot apontado e competência válida; confirma uma única conta vigente da identidade e a versão `updatedAt` antes e depois da leitura. Seleciona itens pela origem XML/hospital/convênio/conta/lote/arquivo/competência exatos. Confere quantidade de registros, IDs únicos e soma decimal `valorTotal` contra o cabeçalho; faltantes/inconsistências não viram zero. Vínculo inexistente/ambíguo/stale não é contornado por arquivo "mais recente", nome, erro histórico, schema alternativo ou convênio inferido.

Reutiliza o adaptador e comparador temporal decimal sem modificá-los. Conta itens acima/abaixo/na tolerância de R$ 0,05, preserva duplicados legítimos por ID e zeros válidos, soma diferenças acima/abaixo separadamente com Decimal e não cancela sentidos opostos. Sem preço/base vira comparação parcial; erro de leitura vira indisponibilidade com contagens/valores desconhecidos, não zeros. Snapshot zero autoritativo é mostrado como **0 itens, sem comparação**, não conforme. Diferenças monetárias não são chamadas de perda comprovada nem ajuste financeiro.

### Esteira / ações, importação e auditoria persistida (não entregues por este delta)

Não foram modificadas retenções, justificativas, liberações, seleções, transições, motor de regras, severidades, preços, descrições históricas ou executores. Os botões e badges persistidos continuam com comportamento anterior. O agregado não determina decisão automática. A listagem não ganhou total global de lotes nem auditoria completa de todas as páginas; calcula apenas guias da página autorizada sob opt-in.

## Allowlist da complementação

1. `server/cobrancaContratualResumoAmbulatorial.ts`
2. `server/cobrancaContratualResumoAmbulatorial.test.ts`
3. `server/routers/fabricaFaturamentoRouter.ts`
4. `client/src/components/contas/CobrancaContratualResumoAviso.tsx`
5. `client/src/components/EsteiraAmbulatorialPanel.tsx`
6. `docs/releases/reconcile-pr186.md`

As mudanças no painel/router são só pontos de montagem, input opcional e enriquecimento do retorno. O parent deverá resolver sua sobreposição de arquivos com #200 na integração sequencial, preservando ambos os modos default-off e sem deixar o aviso participar de retenções/decisões. Nenhuma worktree do agente de #200 foi lida ou operada.

## Validação offline

`env -i`; Node **22.23.4**, pnpm **10.4.1** existentes; `DATABASE_URL=` vazio; `JWT_SECRET` sintético; `NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs`; dependências existentes via symlink preservado, sem instalação. Vitest com `--maxWorkers=1 --minWorkers=1 --no-cache`:

```sh
pnpm exec vitest run \
  server/cobrancaContratualItensConta.test.ts \
  server/faturamentoDossieIssue182.test.ts \
  server/services/issue161PrecoTemporal.test.ts \
  server/issue168FabricaBancoRouter.test.ts \
  server/cobrancaContratualResumoAmbulatorial.test.ts \
  --maxWorkers=1 --minWorkers=1 --no-cache
```

**226/226**: os 199 anteriores reexecutados, mais 27 novas regressões com router/helper/comparador/seletor reais e fixtures em memória. Cobrem default-off, escopo exato, isolamento página/hospital/setor, ausência de escrita, identidade/ponteiro ambíguos/stale, mudança de versão durante leitura, vazio autoritativo versus perda de itens, soma inconsistente, SELECT/preço com falha sanitizada, sem preço, decimal/datas individuais/TUSS/duplicados/zero e preservação das regras.

Chromium `/usr/bin/chromium`: **6/6** cenários novos no componente real **completo** `EsteiraAmbulatorialPanel` e cliente tRPC real; todas as requisições interceptadas, sem backend. Verificados default-off, estados acima/abaixo/zero/ambiguidade/parcial/erro, independência dos controles de seleção/mutations, desligamento, descarte ao trocar hospital e erro após sucesso sem ressuscitar agregado em cache. Também reexecutados **5/5** cenários anteriores do aviso de itens. Captura sintética inspecionada; harness sem CSS global do produto, portanto não é validação de layout/Tailwind ou aplicação publicada.

Transformações esbuild apenas dos harnesses/componentes, não build completo. `git diff --check` aprovado. Build/tsc completos, carga/performance e gates de integração ficam para o parent; não foram medidos em banco real. Leitura serial por guia evita fan-out descontrolado, mas opt-in numa página grande pode exigir avaliação de latência pelo integrador. Não há garantia transacional entre SELECTs: alterações observadas de ponteiro/versão descartam o agregado; nenhuma decisão financeira depende dele.

## Preservação e evidências

Drizzle, `.sql`, migrations/scripts, ledger/executores, package/lockfile, Docker, LLM global, auth/contexto/SDK, workers/crons/secrets permaneceram imutáveis. Nenhum `.env`, segredo ou log de usuário lido. Zero DB/DDL real, ERP, IA, storage, RPA ou demais serviços reais. WebDev e worktree combinada não foram operados. Evidências privadas: `/home/ubuntu/private/reconcile-six-20261118/pr186/`; relatório final sanitizado: `/home/ubuntu/reports/reconcile-six-20261118/pr186/RESULTADO.md`. Commit somente local e focado; integração reservada ao parent.

## Acabamento contratual — P2-01 e dois diagnósticos TypeScript

Base exclusiva desta correção: `d2b396bac663cb0311823b01d6ef1efceffd6cf2`; branch `reconcile/seis-acabamento-contratual-20261118`, worktree `/home/ubuntu/safatle-reconcile-six-fix-contratual`. A revisão independente demonstrou que o aviso por item ainda aceitava XML histórico/sem resumo autoritativo. A descrição histórica acima não deve ser tomada como prova de canonicidade desse caminho antes deste acabamento.

O opt-in de `contasConvenio.listarItens` agora usa `enriquecerItensXmlAtuaisComContrato`: exige uma única conta da identidade hospital/convênio/guia/lote, ponteiros válidos e timestamp de versão; recusa itens históricos ou misturados. A guarda já existente do agregado foi extraída para `cobrancaContratualXmlCanonico.ts`, compartilhada sem mudar as regras do agregado. Confere resumo XML único, competência, conta/ponteiros/versão, quantidade, IDs únicos e soma decimal dos itens completos. Um filtro por tipo pode ser subconjunto, mas seus campos financeiros/identidade devem coincidir com os itens canônicos. Reconfere versão e ponteiros depois dos preços e antes de publicar o aviso. Identidade ausente, stale ou ambígua retorna `indeterminado`, com valores contratuais nulos; falha de SELECT retorna indisponibilidade sanitizada, nunca comparação disponível.

A leitura XML legada, incluindo isolamento automático por maior arquivo, continua intacta; não vira autorização de comparação. Opt-in ausente/false não consulta conta/resumo/preços nem acrescenta campos. Sem escrita, retenção, preço persistido, fundamentação ou mudança de auditoria. P2-02/importação pura/zero pertence a outro acabamento e não foi corrigido por este delta.

Os diagnósticos TS2532 e TS18048 da soma XML foram eliminados por validação explícita de cada total em `Decimal[]` e `reduce<Decimal>` com valor inicial seguro. Total inválido/ausente é recusado, zero é preservado; não foi acrescentado non-null assertion/cast para encobrir falha financeira. Timestamp `Date` do Drizzle e string da listagem são suportados com validação; atendimento é validado explicitamente antes do SELECT.

### Allowlist deste acabamento

`server/cobrancaContratualItensConta.ts`, `server/cobrancaContratualResumoAmbulatorial.ts`, `server/cobrancaContratualXmlCanonico.ts`, `server/routers/contasConvenioRouter.ts`, `server/cobrancaContratualItensConta.test.ts`, `server/cobrancaContratualXmlCanonico.test.ts` e este documento. A fixture legada recebeu somente tabelas/SELECTs autoritativos; todo seu bloco de 11 testes/assertions permanece byte a byte idêntico à base. Os 27 testes do agregado não foram editados.

### Provas focadas e limites

Cópia privada das provas originais, alterando somente caminhos: `/home/ubuntu/private/reconcile-six-20261118/acabamento-contratual/`. Prova válida antes da correção: **0/2 aprovadas, 2/2 falhas nas assertions de segurança, exit 1**; depois: **2/2 aprovadas, exit 0**, reconfirmada na fonte final. A primeira tentativa da cópia falhou na resolução de dependências, com zero testes; foi preservada e não contada como prova vermelha. Resolvida apenas com symlink privado para as dependências existentes. Hash e conteúdo das provas originais preservados.

Validação final focada: **14 arquivos / 513 testes aprovados / zero falhas ou ignorados**, incluindo **38** regressões canônicas versionadas (duas assertions originais e 36 controles), os **11** legados e **27** do agregado. Inclui comparador/seletor, router contratual, hospital/setor e diagnósticos. `env -i`, Node **22.23.4**, pnpm **10.4.1** cacheado, `DATABASE_URL=` vazio, JWT sintético, HOME/TMPDIR/envDir privados, guarda de rede obrigatória e Vitest com uma worker/sem cache.

`tsc --noEmit --incremental false` foi limitado às entradas dos três módulos contratuais: **zero diagnósticos nesses módulos**, incluindo ausência de TS2532/TS18048. Exit **2** por 16 diagnósticos de dependências transitivas fora do escopo; não representa TypeScript global aprovado nem nova contagem da baseline. Sem build/gates globais, backend ou serviços reais. `git diff --check` aprovado; demais arquivos protegidos e worktrees preservados. SELECTs não oferecem snapshot transacional: mudanças observadas são descartadas, mas concorrência/latência/driver reais não foram homologados. Relatório sanitizado: `/home/ubuntu/reports/reconcile-six-20261118/acabamento/CONTRATUAL.md`. Integração e gates finais continuam reservados ao parent, sem push/merge/Publish.
