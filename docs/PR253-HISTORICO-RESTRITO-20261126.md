# PR253 — preservação histórica MAT/MED restrita (opção A)

**Registro da etapa de implementação:** as frases “não executados” e “SHA pendente” abaixo descrevem a entrega inicial ao coordenador. A identidade Git e os resultados posteriores de QA devem ser consultados na PR corretiva e no parecer de entrega; este documento não constitui autorização de merge ou produção.

## Escopo e revisão

Implementação da opção A autorizada por Sergio em **26/11/2026 às 07:04:21**, limitada a preservar/duplicar os IDs, tipos e margens da **regra manual realmente persistida**, no **mesmo estabelecimento e convênio**, quando uma base cadastrada foi inativada ou teve fonte/tipo alterados. A autorização não abrange nova escolha, ampliação de escopo, reprecificação, snapshot fabricado, merge, deploy ou operação de banco.

Base informada: `acbbe7ab26a604787f3bccf8f39b22700ea978e9`. Branch designada: `fix/pr253-preservacao-historica-restrita-20261126`. A implementação foi preparada exclusivamente no worktree privado autorizado, sem comandos Git. **Novo SHA ainda pendente do coordenador; a revisão exata e os resultados dos gates devem ser apresentados a Sergio antes de qualquer merge.** Nenhum commit, push ou merge foi realizado nesta etapa.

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

Todos os casos foram acrescentados a `server/basesMatMed.test.ts`, sem novo arquivo de teste. `vitest.config.ts` inclui `server/**/*.test.ts`, e o script `test` existente é `vitest run`; portanto não foi necessária alteração de descoberta. A execução e a comprovação da inclusão no gate real do QA pertencem ao coordenador.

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

**Execução física:** não foram executados testes, verificação de tipos, build, app, comandos de DB, migrações, rede ou operações Git nesta etapa, conforme delegação. Doubles não comprovam comportamento físico MySQL/TiDB. QA isolado, baseline/diff-check, revisão do diff, novo SHA e apresentação a Sergio estão pendentes. DB físico/preflight/homologação continuam pendentes; nenhum sucesso físico, migração aplicada, deploy ou aprovação de merge é alegado.

Não foram modificados schema, SQL, journal, core0152, store, router, client ou helpers globais. Outros repositórios permaneceram sem alterações por este trabalho.
