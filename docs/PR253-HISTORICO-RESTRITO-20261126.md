# PR253 — preservação histórica MAT/MED restrita (opção A)

**Registro de etapas, não liberação:** a entrega inicial foi implementada sem execução de gates pelo autor. O QA posterior da revisão `adc7dada79bdba7520a382b431a327f74c82ba32` falhou: **972/973 testes, 1 falha**, não suite verde. A etapa corretiva v2 abaixo ainda exige novo SHA/revisão e QA fresh do coordenador. Este documento não constitui aprovação humana, autorização de merge, deploy, produção ou DDL.

## Escopo e revisão

Implementação da opção A autorizada por Sergio em **26/11/2026 às 07:04:21**, limitada a preservar/duplicar os IDs, tipos e margens da **regra manual realmente persistida**, no **mesmo estabelecimento e convênio**, quando uma base cadastrada foi inativada ou teve fonte/tipo alterados. A autorização não abrange nova escolha, ampliação de escopo, reprecificação, snapshot fabricado, merge, deploy ou operação de banco.

Base informada: `acbbe7ab26a604787f3bccf8f39b22700ea978e9`. Branch designada: `fix/pr253-preservacao-historica-restrita-20261126`. A implementação foi preparada exclusivamente no worktree privado autorizado, sem comandos Git. **Novo SHA ainda pendente do coordenador; a revisão exata e os resultados dos gates devem ser apresentados a Sergio antes de qualquer merge.** Nenhum commit, push ou merge foi realizado nesta etapa.

### Etapa corretiva v2 — 26/11/2026

Base desta etapa: `adc7dada79bdba7520a382b431a327f74c82ba32`; branch designada `fix/pr253-preservacao-historica-restrita-v2-20261126`. O relatório histórico do QA inicial registra falha em `server/contratoRegrasAuditoria.test.ts`, caso de clonagem de vigência, com `Contrato 30 não encontrado ou ambíguo para clonagem de regras`. O double legado precisa cobrir seleção dos contratos pelo novo guard; não se deve afrouxar esse guard para tornar o teste verde. Os resultados históricos não são execução da corretiva v2. O TSC global também não pode ser declarado verde por equivalência de baseline.

A revisão independente estática exigiu três P2: **P2-01**, pares cadastrais fonte/tipo inconsistentes que usavam valores de enum individualmente válidos; **P2-02**, hidratação/submit da UI que materializavam overrides e perdiam representação raw em saves só de metadados; **P2-03**, teste de lock de origem que falhava antes no guard de contrato e não comprovava `update` no alvo pretendido. P2-01/P2-03 e o double legado são frentes backend/teste coordenadas separadamente; sua conclusão exige diff e QA novos. Não são dispensados por esta correção UI.

**P2-02 implementado nesta etapa, sem testes executados pelo autor UI:** hidratação valida os campos originais da resposta e o escopo contrato/estabelecimento sem substituir tipo null por fallback nem zerar margem histórica inválida de Tabela Própria. A exibição já usa `?? matMedBasePreco` e mantém o mesmo layout, controles, condições de visibilidade e padrões. Muda o comportamento de serialização, não o layout.

O form e uma origem local opaca são capturados juntos de uma única resposta manual persistida validada. O snapshot financeiro raw é privado ao helper, sem cache por contrato, sem origem/descritivo/prova no JSON. O argumento opcional de origem existe apenas no helper UI. Antes de não normalizar o payload, o helper exige contrato/estabelecimento iguais e comparação estrita dos quatro IDs, legado, todos os tipos/margens MAT/MED e prioridade. Não restaura campos editados. Com qualquer divergência financeira — inclusive null versus override equivalente — ou sem origem qualificada, aplica o caminho normalizador preexistente. O componente invalida form/origem em mudança de escopo, fechamento, erro ou refetch; não submete o par de uma resposta anterior nem uma closure substituída.

Assim, sem edição financeira, Restrito PF explícito com margem null conserva null (sem coerção a zero), Restrito tipo null mantém herança e eventual margem raw inoperante, e Restrito desabilitado conserva seus campos raw. Campos inválidos na resposta não viram histórico corrigido silenciosamente. Resposta padrão/inferida/não persistida não cria origem histórica local; o servidor continua recusando vínculos indevidos. O fingerprint e a prova server-authoritative permanecem inalterados nesta frente UI: o serviço relê a row manual real e pode rejeitar até um payload preservado se a origem persistida mudou desde a resposta.

## Mudança de comportamento

O bypass antigo verificava somente se o ID da base já estava no contrato: permitia manter Simpro inativo enquanto Brasíndice/fallback eram modificados e ainda exigia compatibilidade com fonte/tipo atuais. Esse bypass foi removido.

A exceção exige agora **igualdade integral da seção MAT/MED**, comprovada contra a origem manual persistida e coerente. O fingerprint inclui os IDs de Brasíndice, Restrito, Simpro e TNUMM; o legado `matMedBasePreco`; tipos específicos raw e tipos efetivos de cada fonte; margens de todas as fontes; tipo e margem raw do Restrito; habilitação do Restrito pelo PMC efetivo; estado de herança e margem efetiva do Restrito; e `priorizarTabelaFixaSobreCatalogo`. Preservar o tipo raw geral além do tipo efetivo é deliberadamente conservador: substituir null por um override financeiramente equivalente não qualifica a exceção.

Somente com o fingerprint inteiro igual é permitido ignorar `ativo=nao`, fonte e tipo **atuais** do cadastro. Cada ID ainda deve existir exatamente uma vez. Cadastro ausente, duplicado, estado ativo desconhecido, identidade inválida ou origem fora do escopo não são legitimados pelo histórico. Nenhum `percentualPadrao` cadastral é selecionado ou copiado para a margem contratual.

Alterações não financeiras, como observações, prazo e autoria, permanecem permitidas em preservações qualificadas. Qualquer divergência em MAT/MED, inclusive outra fonte, legado, prioridade ou representação de Restrito, volta ao caminho normal: exige cadastro ativo e compatível para todos os vínculos. Não há exceção por campo isolado.

## Prova de origem e clonagem

`salvarRegrasAuditoriaContrato` mantém **dois parâmetros públicos**, sem boolean, snapshot ou objeto de origem no input. O schema estrito continua rejeitando campos extras. Até um terceiro argumento em runtime é ignorado pelo wrapper público.

O helper de salvamento não exportado recebe a origem somente do caminho existente de `clonarRegrasParaNovaVigencia`. A origem é a row real selecionada sob `for("update")`, dentro da TX existente, após confirmar autor, permissão `gerenciar`, contratos e escopo. A ausência de suporte a bloqueio não é aceita como prova. Regras ausentes, inferidas de PDF ou de padrão do sistema não são promovidas a origem manual; não há inferência, IA ou fallback de seleção nessa clonagem.

As consultas críticas de contrato, regra e readback não usam `limit(1)` para ocultar ambiguidades. IDs da regra, contrato, estabelecimento e convênio são validados; updates carregam os predicados de ID e escopo. O modo do convênio também deve ser único e válido.

Se o clone precisar da exceção histórica e o destino já tiver uma regra, essa regra deve ser manual e ter o mesmo fingerprint integral. Destino divergente não é sobrescrito. Quando todos os cadastros permanecem ativos/compatíveis, a atualização normal preexistente não é transformada em uma autorização histórica.

Readback financeiro e de payload continua obrigatório. O clone compara novamente seu resultado à origem, conserva a confirmação de `affectedRows` e grava auditoria `clone` na mesma TX, com autor e estabelecimento. A política preexistente de update noop (`affectedRows=0` com readback obrigatório) foi mantida.

## Decimal e Restrito Hospitalar

A comparação decimal não arredonda para obter igualdade. Valores financeiros devem ser finitos e representar exatamente o decimal persistível de duas casas. Diferenças subcentésimas são recusadas em vez de serem arredondadas para fingir paridade. Strings persistidas são aceitas somente como decimal simples válido, sem parsing parcial ou conversão de valor inválido a zero. Representações numéricas equivalentes, como `15.0` e `15.00`, têm a mesma comparação financeira.

`brasindiceRestritoBasePreco=null` permanece **PF com margem geral herdada**. Um override explícito `pf` com margem null continua **PF com 0%**, não herda a margem geral. O fingerprint distingue ambos. Na preservação qualificada, tipo, ID e margem raw do Restrito são conservados mesmo quando uma row legada retém margem inoperante junto ao tipo null ou campos de Restrito não habilitado; não se cria override para simular um snapshot. Fora da preservação exata, permanece a normalização preexistente do Restrito não habilitado/sem override.

As invariantes do schema compartilhado não foram relaxadas: Tabela Própria exige 0%, inclusive no Restrito; tipos válidos e limites permanecem aplicados.

## Testes preparados (não executados)

Na etapa inicial, os casos DAL foram acrescentados a `server/basesMatMed.test.ts`. Na corretiva P2-02, foram ampliados os roundtrips/negativos de `client/src/lib/regrasPrecoContrato220Ui.test.ts` e criado **`server/basesMatMedUiHistorico.test.ts`**, sem editar o teste DAL da outra frente. `vitest.config.ts` já inclui `server/**/*.test.ts` e `client/src/lib/**/*.test.ts`; o script `test` é `vitest run`, sem mudança de configuração. **O coordenador deve incluir explicitamente o novo arquivo no inventário/gate selecionado somente porque ele agora existe, e comprovar sua coleta/execução no novo SHA.** A prova DOM montada será separada; `renderToStaticMarkup` no teste existente é SSR, não interação DOM.

O arquivo novo executa helpers de hidratação/submit, schema e serviço real sobre fakeDB scoped com predicates Drizzle de contrato/estabelecimento/convênio, writes e readback. Prepara positivos de tipos raw null com base PF alterada para PMC; Restrito PF explícito/margem null/base inativa; Restrito null herdado com margem raw; campos Restrito desabilitados. Os negativos verificam edições financeiras não restauradas e recusadas pelo guard, null para override efetivamente igual, token cross-scope, origem não manual e alteração da row persistida após a resposta. Também exige nenhuma escrita nas falhas e preservação das rows de outros contratos/hospitais. Doubles são sintéticos; não homologam DB físico, router/auth reais ou concorrência distribuída.

Os doubles DAL exercitam as funções reais, queries Drizzle, mutações, readback, auditoria e rollback transacional sintético. Casos preparados:

- Save somente de metadados e clone qualificados para bases inativas, fonte alterada, tipo alterado e alterações combinadas; sem copiar percentual padrão do fornecedor.
- Divergências de ID, tipo, margem, legado/fallback, prioridade, habilitação do Restrito e null versus override, inclusive mantendo o mesmo ID.
- Base ausente ou duplicada; regra de origem/destino duplicada; contrato duplicado; convênio com modo ambíguo; IDs e escopos persistidos incoerentes; DAL retornando contratoId diferente.
- Novos vínculos a bases inativas ou de fonte/tipo incompatíveis; origem inferida/padrão/ausente; tentativa de forjar prova no input ou terceiro argumento público.
- Clone para destino com margem, Restrito, prioridade ou origem conflitantes; destino manual financeiramente idêntico admitido.
- Contratos de outro hospital/convênio; permissão negada; ausência de autor, TX ou suporte a bloqueio.
- Paridade decimal exata e falhas para NaN, Infinity, parsing parcial e diferenças subcentésimas; preservação da representação original de Restrito, PF herdado, PF explícito com null/zero/30 e Tabela Própria zero.
- Readback divergente, ambíguo ou com scope incorreto; insert/update/clone-audit sem affectedRows confirmado; update noop exige readback.

Valores cadastrais desconhecidos ou inválidos de ativo/fonte/tipo também são recusados no save e no clone; não são tratados como mudanças históricas legítimas.

Dois testes anteriores foram adaptados por mudança expressa de requisito, sem relaxar validações: (1) editar Brasíndice enquanto Simpro inativo era preservado agora deve falhar; o positivo exige MAT/MED inteiro igual. (2) preset cujo tipo atual mudou permite save exato somente de metadados; alterar outra margem continua falhando. Os controles descritivos de auto/PMC no Restrito, fonte incompatível, Tabela Própria 0% e herança CMED permanecem.

## Limitações e gates pendentes

**Snapshot:** este trabalho não cria snapshot da versão anterior do cadastro e não reconstrói uma fonte/tipo antigo que não tenha sido persistido na regra. A prova usa exclusivamente a configuração contratual armazenada; o cadastro atual comprova existência/unicidade, não sua história. A exceção não congela preços de itens do catálogo, edições, `percentualPadrao` ou mudanças históricas de modo do convênio que o schema não guarda na regra.

**Concorrência:** o clone usa a TX existente e requer locks nos contratos e regras lidos. Não se promete isolamento completo de concorrência: save público continua sem uma nova TX própria; bases e modo do convênio não recebem locks novos; comportamento de gap locks/unique constraints/isolation e alterações cadastrais concorrentes depende do banco/driver. A rejeição de readback divergente não transforma um save público não transacional em rollback garantido.

**Execução nesta frente UI v2:** não foram executados testes/DOM, verificação de tipos, build, app, comandos de DB, migrações, rede, locks, commit ou push, conforme delegação. Houve somente leitura local, inventário, edição nos caminhos autorizados e leitura da branch. Doubles não comprovam comportamento físico MySQL/TiDB. QA isolado fresh, baseline/diff-check, revisão do diff, novo SHA, prova DOM nova e apresentação a Sergio continuam pendentes. A falha 972/973 inicial e os três P2 não são apagados pela preparação de novos casos. DB físico/preflight/homologação continuam pendentes; nenhum sucesso físico, migração aplicada, deploy ou aprovação de merge é alegado.

Na frente UI v2 foram modificados somente `client/src/lib/regrasPrecoContrato220Ui.ts`, seu `.test.ts`, `client/src/components/RegrasPrecoContrato220.tsx`, este documento e o novo teste `server/basesMatMedUiHistorico.test.ts`. Não foram modificados schema, SQL, journal, core0152, store, router, backend de produto ou helpers globais por esta frente. Outros repositórios e harnesses privados foram apenas inventariados/lidos.
