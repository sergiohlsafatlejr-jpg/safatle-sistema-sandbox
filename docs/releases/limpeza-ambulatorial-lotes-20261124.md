# Limpeza Ambulatorial por lote — conclusão conjunta e registro manual de envio

## Escopo da revisão

Branch `feat/limpeza-ambulatorial-lotes-20261124`, base exata `6f40c9c4cb3a965498ab9f3f99c545a41e504864`. Painel novo apenas no setor **Limpeza de Prontuário** da Esteira Ambulatorial/PS. Preserva ações individuais, importação, demais setores, permissões hospitalares, snapshots aprovados e regras IPASGO. Sem alterações em schema, migrações, índices, segredos, filas, automações ou integrações. As PRs #152, #231 e #232 ficam fora desta entrega.

O painel **não transmite XML, não aciona RPA/TISS e não gera protocolo**. A segunda operação registra, conjuntamente, um envio externo manual que o operador declara já ter realizado. Não prometer envio automático ao convênio.

## Fluxo apresentado

1. Listar cards por hospital, convênio, número de lote, competência `YYYY/MM`, tipo de atendimento e arquivo XML final. Mostrar guias, itens, valor autoritativo e andamento.
2. Abrir **Revisar lote**: leitura nova, identidade integral, totais, hash da revisão e bloqueios separados para limpeza e registro de envio.
3. Confirmar **Concluir limpeza de todo o lote**: atualiza o trabalho de todas as guias elegíveis, atomicamente. Não requer iniciar/concluir guia por guia.
4. Fazer nova revisão após a conclusão; registrar **envio externo manual** com protocolo único, método manual e declaração explícita de envio prévio. O mesmo protocolo é registrado em todas as guias do lote.

A confirmação não aceita uma lista parcial de `contaIds`. Carrega todas as contas do arquivo, incluindo irmãs fora do setor/tipo filtrado, e recusa composição mista ou incompleta. Uma operação não altera o documento nem homologa sua auditoria.

## Requisitos de integridade e bloqueios

Exige XML original de cofre protegido, processado, manifesto completo, prestador/ANS coerentes, membros e itens exatos, snapshots íntegros e valores compatíveis. A entrada nova aceita SADT e PS sem converter PS para SADT. Preserva evidência preexistente quando existente, inclusive aprovação externa IPASGO.

Toda conta deve estar em Limpeza, em estado compatível, com auditoria `conforme` ou `revisado` e zero divergências. IPASGO ambulatorial/PS com valor autoritativo estritamente acima de R$ 800 exige aprovação documental vigente por guia. Valor final zero continua autoritativo sobre inicial positivo. Esta entrega não altera registros para satisfazer esses requisitos.

A validação nova confere **quantidade, valor unitário e valor total originais**, antes dos fallbacks do parser: quantidade explícita, finita e positiva; valores explicitamente declarados, finitos e não negativos. Ausência/zero/texto inválido da quantidade bloqueiam revisão e ambas as mutações, sem DML. Alias não mascara campo principal inválido. Zero monetário explicitamente declarado é preservado; não se fabrica zero nem total por multiplicação. O parser global e a entrada SADT legada não foram alterados por esta guarda.

Limites fail-closed: até 100 grupos na listagem, 500 guias, 20.000 itens, 10.000 eventos históricos e 50.000 bytes da prova. Excesso bloqueia, sem truncar e representar parcial como integral. Um grupo com identidade XML incompleta bloqueia toda a consulta; não são exibidos totais parciais como completos. As validações de limites não equivalem a teste de carga no limite de 500 guias.

## Atomicidade e cache

As duas mutações usam transação, segunda leitura bloqueante, hash fresco, CAS sobre as 51 colunas da conta, encoder Drizzle por coluna, readback integral, histórico e readback final. Falha de uma guia ou histórico desfaz toda a operação. Não regrava snapshots, itens ou arquivo; a evidência de limpeza fica no histórico, preservando a aprovação documental externa.

Frontend usa chave tRPC real, origem local sessão/perfil, cancelamento/remoção das leituras anteriores e certificado apenas de fetch bem-sucedido na origem vigente. Resposta pendente da sessão A não pode reaparecer após sessão/perfil B. Todas as quatro famílias novas participam da invalidação restrita; ações individuais e Atualizar dados geral refazem lista/revisão. `setQueryData` isolado não certifica frescura. Modais preservam geração, contexto, hash apresentado, busy ref, cancelamento lógico e retry de mutation desativado.

## Homologação e evidências

Foram corrigidos os dois P1 encontrados na primeira auditoria independente: cache da lista fora do isolamento de sessão/invalidação e quantidade validada somente após fallback legado para 1. Nenhum original ou dado de produção foi corrigido durante essa atividade.

- Backend: 64 regressões novas com XML e parser reais, incluindo os três originais malformados da auditoria, PS/SADT, quantidade/aliases/campos compostos, valores ausentes/inválidos, zero explícito e ramo legado preservado. Serviço/revisão/mutações reais, cofre/autorização/banco sintéticos; casos malformados exigem zero DML e estado inalterado.
- Frontend: painel real 29 checkpoints e página real 26 checkpoints; os 22 anteriores foram reexecutados e quatro novos cobrem sessão A pendente → B confirmado → resposta A nunca exibida → resposta B exclusiva, revogação de setor, mutação individual e atualização geral. React/TanStack/Chromium reais, transporte em memória, zero rede e zero erros JS. Não comprova login ou autorização backend física.
- TiDB Community 8.5.3 com PD/TiKV locais: 12 cenários físicos aprovados, com Drizzle/mysql2/SQL/transações reais. Sucesso SADT/PS/final zero; UNIQUE no segundo histórico com rollback integral; CAS físico zero; readback decimal coercionado; item stale; guia adicional; concorrência com um sucesso e um conflito; auditoria pendente/IPASGO inelegíveis. Snapshots/itens/arquivo invariantes e nenhum dado/histórico parcial em falhas. Parser/cofre/autorizações são fronteiras fictícias nesta prova; XML/parser reais foram testados separadamente.

Runner físico único: `node scripts/qa/run-limpeza-ambulatorial-tidb.mjs --local-synthetic`. Recusa execução sem opt-in; ambiente limpo, único destino `127.0.0.1:14000`, banco novo sintético. Não lê conexão de produção nem executa migrador geral, `db:push`, DROP, TRUNCATE ou DELETE. A fixture foi explicitada com `dadosExtras` válidos após a nova guarda; os 12 cenários e suas assertions foram mantidos. Uma cópia intermediária usada pelo agente foi arquivada fora do repositório, não duplicada na PR.

Resultados exatos da bateria conjunta A+B, build, `db:check`, comparação de tipos, SHA e revisão independente final são registrados no corpo da PR e no relatório de liberação. Typecheck global mantém dívida legada; não deve ser descrito como aprovado quando retorna erro. A primeira auditoria passou testes existentes mesmo reproduzindo os dois P1, motivo pelo qual as novas provas determinantes foram adicionadas.

## Situação operacional observada

A reconferência real foi somente leitura de contagens documentais, sem XML/conteúdo individual: 39 guias ambulatoriais na Limpeza, em dois arquivos; nenhuma identidade incompleta, snapshot/arquivo ausente ou original protegido não processado. **Zero contas atendiam auditoria conforme/revisada sem divergências.** Portanto os lotes observados não estão liberados para conclusão/registro pelo fluxo novo: permanecem bloqueados até auditoria legítima. Uma publicação não converte esses registros em elegíveis nem contorna a pendência.

Nenhuma mutação foi executada no Portal, nenhuma migração criada/aplicada e nenhuma fila alterada/ativada. As capturas de homologação são privadas e totalmente fictícias, não homologação do Portal ou transmissão.

## Promoção controlada

Apresentar SHA exato e limites para Sergio, único aprovador humano. Mesclar exclusivamente a PR A de desempenho e esta PR B após o aceite da revisão apresentada, nunca outras PRs abertas ou push direto na main. Revalidar a árvore combinada e fazer preflight somente leitura de catálogo e contagens de filas com TLS/identidade verificados em conexões independentes; parar em incompatibilidade ou processamento ativo, sem tratar registros. Preservar XML dispatch/crons desligados, RPA manual/assistido e workers legados já autorizados. Checkpoint não comprova Publish; confirmar a versão efetivamente publicada.

## Validação conjunta final — 24/11/2026

Árvore exclusiva PR A `2253bb614168fcc849bd3270158a8eae15de5850` + fontes desta PR B: **940 testes Vitest em 29 arquivos aprovados**, lista deduplicada, incluindo a regressão hospitalar DOM com seis checkpoints. Build completo, `db:check` offline e `git diff --check` aprovados. TypeScript retornou erro, com os mesmos **148 diagnósticos legados e zero novos/removidos**, após normalização apenas de posições e ordem de membros literais de unions; não é typecheck verde.

Na mesma árvore conjunta, painel ambulatorial 29/29 e página ambulatorial 26/26 checkpoints reexecutados com zero rede/erros JS; runner físico consolidado TiDB 12/12 reexecutado. Esses retestes são reconferências, não novos cenários somados aos anteriores. Reauditoria independente das duas corretivas: nenhum achado residual confirmado; 64 XML/parser reais, quatro testes TanStack e 26 checkpoints da página aprovados em nova execução, com 3/3 originais malformados bloqueando helper/revisão/ambas as mutações antes de DML.

Preflight de 11:29 BRT, somente SELECT em duas conexões independentes: identidade e TLS verificados, histórico de 110 markers preservado, contrato físico anterior íntegro e colunas exigidas do código disponíveis; zero processamento ativo, zero retry Warleine/watchdog elegível e zero configuração agendada. **49 lotes XML enfileirados preservados**, dispatch/crons desligados. Não houve DDL, DML ou reaplicação de migrações. Essa checagem é pontual; repetir antes de qualquer reinício após o aceite. O WebDev permaneceu em `ddd266de7fa2b005ba2bb575a8fb4418640fcb7e`, sem sincronização, restart, novo checkpoint ou Publish.
