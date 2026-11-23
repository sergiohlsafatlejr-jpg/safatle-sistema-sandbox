# PR228 — auditoria externa, consentimento e integridade da Esteira Ambulatorial

Preparação solicitada por Sergio em 23/11/2026. Esta revisão incorpora a entrega original da PR #228 sobre a main `8da42c68f73106c79282b81f73c83a51b96d5b95`, que já contém a PR #229. A integração local original é `2620cd754247d85c195cb9852aab227ecfc3606c`; as corretivas seguem em branch própria `fix/pr228-229-integridade-20261123`, sem push direto na main.

**Este documento não constitui aprovação humana, autorização de merge, publicação, banco ou transmissão. Sergio permanece o único aprovador obrigatório.** A PR #228 original não deve ser mesclada em paralelo com esta revisão corretiva nem encerrada automaticamente sem decisão de Sergio.

## Resultado funcional

A identificação do IPASGO usa o Registro ANS canônico **417548** do convênio autorizado no hospital, não seu nome. Credenciais de identidade locais têm precedência sobre globais; ausência ou incoerência de identidade para uma guia acima do limiar bloqueiam a operação. Somente os campos mínimos de identidade da credencial são lidos pelo gate.

O limiar é **valor decimal autoritativo maior que R$ 800,00**, preservando valor final zero. Passar pela Auditoria Externa, informar um nome ou concluir o setor sem confirmação não equivalem a aprovação. A aprovação explícita exige revisão íntegra e conforme, operador autenticado autorizado e atribuído à conta em Auditoria Externa/em andamento, auditor individual declarado e confirmação humana. O histórico existente grava a decisão, operador e hash documental. Nova importação, revisão, reabertura ou alteração de resumo/itens invalida a evidência anterior.

Depois da aprovação, a interface exige atualização da leitura/token e outra ação para a limpeza. O backend revalida a mesma invariante nas transições, liberação de lote, justificativa com envio, guias irmãs, envio manual SADT e serviço RPA assistido. A operação genérica valida todo o lote antes de escrever, usa transação, locks, CAS, conferência de affectedRows/readback e confirmação do histórico.

A listagem fornece capacidades e `expectedVersion` opaco que combina todas as colunas da conta com a revisão de resumo/itens. O filtro e os KPIs usam ANS e tipo Ambulatorial/PS, não nomes ou números de ponto flutuante. Leituras adicionais para versão/capacidades ocorrem **somente na página atual e em série**, sem cache entre usuários/hospitais/requisições. O harness de 5.000 linhas/página de duas contas confirma duas leituras de resumo e duas consultas de credenciais, com pico de uma leitura ativa; isso não é contagem física completa nem SLA.

## Registro manual e RPA assistido são operações diferentes

A página de setores e o painel XML registram **somente declaração manual de envio externo já realizado**. Campo de protocolo começa vazio; são obrigatórios protocolo externo real e checkbox próprio de confirmação, com método `manual`. Placeholders e protocolos inventados `PROT-ENV`, `PROT-SAF`, `PROT-AMB` e `PROT-SADT` são rejeitados. Não se anuncia transmissão XML/RPA/TISS por esses endpoints.

Importação/XML puro e justificativa sem envio permanecem possíveis, com defaults seguros. A justificativa que muda revisão de guia sujeita a auditoria externa não envia no mesmo ato: exige revisão sem envio e nova aprovação da revisão resultante. Retenção nunca cria protocolo, data ou histórico falsos de envio.

O serviço RPA já existente permanece exclusivamente manual/assistido pelo router autenticado. Revalida o principal persistido e hospital/convênio/setor antes do adapter e novamente na transação do ACK. Composição e revisões ambulatoriais capturadas são comparadas antes da publicação local. Um ACK real correlacionado conserva o método `rpa_portal`, sem exigir declaração manual de transmissão. Simulação, ACK ausente ou resultado incerto não são sucesso de envio. Se houver efeito externo e a publicação local falhar, protocolo/evidência são preservados e o resultado fica pendente/incerto, sem retry cego e sem fingir rollback da transmissão externa.

## Proteção de contexto humano

Página principal e painel conservam identidade hospital/convênio/lote/tipo/XML/snapshot no consentimento. Seleção corresponde somente à página/filtro atuais. Versões são as originalmente apresentadas ao humano, não uma nova leitura silenciosa feita no submit. As transições enviam `contasEsperadas`; a justificativa do painel mantém o contrato existente `expectedSnapshots`. A liberação de lote conserva identidade completa e revalidação backend; não foi inventado campo de versão que o schema não aceita.

Eventos de cache/sessão/contexto usam epochs monotônicos, inclusive A–B–A no mesmo tick. Fetching, erro, placeholder e leitura de sessão/perfil antiga bloqueiam consentimento/seleção. Operações são serializadas e não repetidas automaticamente. Respostas tardias não fecham modal novo nem apagam seleção/XML novos. Sucesso e erro invalidam as quatro famílias ambulatoriais reais da origem, incluindo agregados de todos os hospitais, sem invalidar internação ou outro hospital específico.

## Validação e dívida técnica

A bateria integrada desta preparação contém **950 testes: 949 passam e 1 falha preexistente permanece; zero pending**. A seleção equivalente do baseline combinado contém **859 testes: 858 passam e a mesma falha permanece**. A falha está em `server/faturamentoUnificadoFabricaScope.test.ts`, no teste de restrição de INSERT/COUNT por arquivo/hospital/convênio/guia/lote/competência, com expectativa textual de `CAST(ft.id AS CHAR) = fu.origem_id`. Esse arquivo não foi editado. **Não declarar a bateria integrada ou QA completa como verde.**

A suíte `rpaFilaAtomica.test.ts`, executada separadamente, passou **30/30**. Ela não faz parte dos 950 testes acima e não deve ser somada repetidamente aos totais das outras rodadas focadas.

DOM offline real: **22 checkpoints da página e 21 do painel**, zero erros JavaScript e zero requisições de página. React/TanStack/UI operacionais são reais; transporte tRPC/XML/dados são fictícios, com fronteiras mínimas de layout/Select. Os runners versionados ficam em `client/src/lib/esteiraAmbulatorialCorretivaDom/` e `client/src/lib/esteiraAmbulatorialPanelDom/`; seus READMEs descrevem o isolamento. A prévia usa CSS real e dados fictícios, não produção.

Build cliente/servidor/cópia de schemas, `db:check` e `git diff --check` **passaram**. A comparação TypeScript não incremental terminou com **148 diagnósticos no baseline publicado e os mesmos 148 na corretiva, zero novos**. O comando de tipos continua com exit 2 por dívida preexistente; não é TypeScript global verde. Rodadas preliminares e seus erros permanecem nas evidências privadas, sem serem apresentadas como resultados finais aprovados.

As fixtures de importação/escopo foram adaptadas às tabelas e locks reais, sem reduzir asserções. Auditoria AST preservou exatamente os 68, 55 e 105 statements originais de expectativa dos três arquivos afetados. Todos os 54 testes originais desses arquivos passam nos dois produtos; três contraprovas novas de ANS falham no baseline e passam na corretiva.

## PR229 preservada

A auditoria adicional não confirmou novo defeito específico da PR #229. Seus quatro arquivos de produto foram preservados integralmente: `server/glosaContratualDemonstrativo.ts`, `client/src/pages/RecursoGlosaDemonstrativo.tsx`, `client/src/components/recurso-glosa/DemonstrativoDetalheLinha.tsx` e `client/src/components/recurso-glosa/demonstrativoIdentidade.ts`.

Foram reconfirmados separadamente 44 testes backend de desempenho/compatibilidade, 10 do dicionário de identidade e 16 checks DOM com volume 100. São revalidações da entrega existente, não novas correções ou garantia de latência. Sua publicação anterior não autoriza automaticamente merge/publicação desta nova revisão.

## Limites e gates de promoção

Não houve alteração em `drizzle/`, dependências, segredos ou configurações de automação. Não foram executados DDL, migrador geral, db:push, banco real, importação/carga/reprocessamento real, IA real, transmissão RPA/TISS, reinício, checkpoint ou publicação nesta preparação. Dispatch XML e crons de relatórios permanecem fora do escopo; workers legados não foram alterados.

A aprovação externa é uma declaração auditável atribuída ao operador autorizado, **não confirmação em rede da identidade civil do auditor ou da decisão da operadora**. ACKs, transações e locks destes testes são sintéticos; não houve homologação física de MySQL/TiDB, carga, multi-instância, corrida de render interrompido, portais RPA ou SLA. O custo das consultas por página ainda pode ser relevante em carga real e não foi medido em produção.

Antes de promover: apresentar o SHA e diff final da PR, resultados/limites e aceite específico de Sergio. Depois do aceite, reconfirmar main e janela segura, fazer apenas preflight autorizado e promover somente o conjunto aprovado. Qualquer tratamento de filas, dados, automação ou schema exige autorização própria. Não reaplicar migrações nem incluir outras PRs por inferência.
