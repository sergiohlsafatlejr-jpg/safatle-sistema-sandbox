# Lotes de internação — corretiva limitada

Esta branch incorpora apenas a main fixada `5bd5dde0de67ebbe1d59f9b626b42e33410cd93b`, preservando imports e fluxos ambulatoriais, cards hospitalares e epochs da sessão. Não autoriza merge, deploy, dados ou transmissão. Sergio mantém o aceite humano obrigatório.

O caminho RPA de lote real valida o XML protegido com o parser real e exige conjunto exato de guias/irmãs/snapshots e auditoria integral antes do adapter e após ACK. ANS, valor total e hash da fila devem corresponder ao arquivo real; snapshots e itens integram a revisão revalidada após ACK. O caminho individual legado PR228 continua isolado, sem replicar SADT; não é bypass de lote de internação. ACK e COMMIT incertos nunca causam reenvio automático.

ZIP deduplicado conserva os bytes originais e só exporta contas concluídas e auditoria integral conforme/revisada sem divergências, snapshots com evidência íntegra e itens auditados. Exportação não é autorização de transmissão.

Matching usa hospital, convênio e número completo do prestador (trim somente), sem dígitos, aliases de atendimento ou reescrita de identidade. A correção de identidade requer fluxo próprio, não pode ocorrer implicitamente no importador. As contas sem número de guia devem ser identificadas legitimamente antes da importação.

Limpeza consulta somente IDs explicitamente selecionados e/ou lote de origem. Sem IDs, usa lote declarado. IDs podem permitir conciliar grupo ainda sem lote; um lote de origem informado é sempre restritivo. Resumo agrega grupos e totais no banco, pagina grupos completos (20 padrão, máximo 100), e só carrega linhas da página para revisão (até 200 contas por grupo); sentinelas/alteração de composição bloqueiam, nunca retornam grupo parcial como completo. UI informa página e escopo dos totais e do ZIP; máximo 50 XMLs por exportação. Testes sintéticos não homologam índices ou performance física.

Toda releitura/fetch/erro/troca de revisão invalida o modal manual, protocolo, consentimento e seleção antigos. Pré-await acompanha geração síncrona de revisão. Após conciliação, abrir registro exige nova leitura do resumo e revisão humana; não reutiliza payload da mutação. Callback antigo não refaz consulta nem fecha modal novo.

## Regressões offline

`server/fabricaInternacaoResiduais.test.ts` exercita endpoints reais, parser real, DB transacional sintético, CAS/readback, XML e ZIP em memória. `server/rpa/rpaEnvioInternacaoLote.test.ts` usa serviço real, parser e integridade não mockados; somente DB/cofre/storage/adapter são sintéticos. Fixtures anteriores incompletas passam a conter XML real sintético e evidência persistida, sem relaxar expectativas.

`tests/internacao-lotes-dom/run.cjs` compila os dois componentes reais com React Query e transporte em memória, Chromium CLI via pipe. Requer `INTERNACAO_DOM_OUT` privado e guard de ambiente/rede herdado; não iniciar app server. Use Node22, worker Vitest único, heap4096, dependências RO, namespace sem rede externa e lock pesado do contrato. Não rodar sobre banco real.

Build production offline, db:check com URL fictícia e comparação tsc baseline são gates separados. Tsc legado não é verde. Relatório independente guarda SHA/tree finais, logs contados e limites físicos; esta documentação não substitui homologação IPASGO/TiDB nem aprovação humana.

## Refinamento após revisão independente de 7bacb633

A revisão desse SHA reproduziu três bloqueios: item revogado após claim ainda entrava no adapter, ZIP validava cópias anteriores ao await do cofre fora de transação e competência transferia pool ilimitado antes da paginação. A aprovação desse SHA não existe e a revisão anterior não aprova automaticamente o refinamento.

RPA agora revalida a identidade do claim e a revisão integral após o claim em uma transação de current reads/locks, mantida até a entrada síncrona no adapter. Nenhum commit separa a validação da chamada. A promessa remota não é assimilada pela transação: não se mantém uma transação de banco durante toda a sessão de portal. Revogação anterior à chamada bloqueia o adapter; mudança durante a sessão continua sujeita à revalidação pós-ACK existente. Falha/COMMIT incerto depois da entrada no adapter permanece AGUARDANDO_PORTAL, sem nova transmissão ou publicação automática. Isso não certifica isolamento físico TiDB nem impede/reverte transmissão remota já iniciada.

A transação de dispatch adicional aplica-se somente a grupos contendo revisão de lote real de internação. Grupos exclusivamente individuais legados PR228/SADT conservam a fronteira anterior, sem nova transação. Uma execução intermediária aplicava a transação a todos os grupos e encontrou sete falhas adjacentes com fakes read-only; a correção restringe o produto ao escopo, sem modificar esses testes adjacentes ou relaxar expectativas. O modo real de internação não pode virar legado/SADT durante o recheck. As falhas intermediárias e o diagnóstico novo de tipos corrigido são preservados, não contam como gates aprovados.

ZIP pré-abre somente bytes de arquivos protegidos autorizados; essa pré-leitura não autoriza exportação. Na transação, compara novamente o registro do arquivo, hash/manifesto real, contas/irmãs/snapshots/itens e auditoria integral por current reads com locks, mantidos até gerar o ZIP em memória. Qualquer falha de validação ou COMMIT rejeita a resposta, sem exportação parcial. Não há FOR UPDATE em autocommit usado como prova de unidade.

No resumo de internação com competência, o avaliador canônico de ciclo/calendários permanece inalterado. O endpoint transfere apenas sete campos necessários de até 501 contas (500 + sentinela), nunca fc.* ilimitado. Mais de 500 no escopo gera PRECONDITION_FAILED explícito antes de avaliar ciclo/gerar IN ou devolver totais; refine hospital/convênio ou use a paginação sem competência. Até 500, filtra o ciclo integral e só então agrega/pagina grupos completos. Esse é um bound explícito com recusa honesta, não uma projeção SQL equivalente ilimitadamente escalável. Outros consumidores legados de competência e cards233 não foram alterados.

Os três controles da revisão foram incorporados com as mesmas expectativas, acrescidos de fronteira de locks, identidade de fila/arquivo, COMMIT incerto e positivos/bounds de competência. O fake transacional RPA foi corrigido para que COMMIT read-only não escreva sua cópia de leitura sobre um writer externo; expectativas e injeção da revogação não mudaram. Reexecução com o fake reparado no SHA anterior ainda reproduz os mesmos três defeitos. Provas/falhas intermediárias ficam preservadas no relatório de refinamento. Revisão independente da nova SHA, aceite de Sergio e homologação física continuam pendentes.
