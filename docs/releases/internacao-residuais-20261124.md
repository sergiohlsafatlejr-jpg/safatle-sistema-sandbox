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
