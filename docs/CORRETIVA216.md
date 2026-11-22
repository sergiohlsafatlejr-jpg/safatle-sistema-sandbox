# Corretiva PR216 — preparação local de relatórios e catálogo

Data: 21/11/2026. Branch: `fix/pr216-relatorios-catalogo-20261121`. Base: `b9cdd28f77834da6d849a6dd4ef4a69ecf024114`.

## Situação e autorização

Esta entrega é **preparação de código e testes locais**, não liberação, implantação, migração nem confirmação de todos os achados em produção. Foi lido o protocolo `TRABALHO-EM-EQUIPE-SAFATLE.md`; Sergio permanece o aprovador humano obrigatório. A autorização desta tarefa cobre somente revisão, correções focadas, evidências sanitizadas e commit local. Não houve GitHub, push, merge, banco real, IA real, SMTP real, storage real ou ativação de cron. Nenhuma mudança particular da stage220 foi portada.

## Controles implementados e revisados

| Achado | Preparação de código | Limite de comprovação |
| --- | --- | --- |
| F01 | Listagem, contagem e resumo de catálogo sem hospital restringem `IS NULL`; hospital explícito requer autorização e recorta hospital/global. | Queries Drizzle verificadas em testes sintéticos, não consulta física de produção. |
| F02 | Hash de parâmetros `pr216-corretiva-v1`; Book exige atestado `autorizacaoBook` v1 com estabelecimento e conjunto completo ordenado de módulos. Cache, histórico, listagem e entrega revalidam o escopo; revogação parcial invalida. | Book legado sem atestado não é legível; é necessário gerar novamente. Revogação remota sem reconsulta no cliente não foi provada. |
| F03 | Assinatura existente é lida no estabelecimento, owner é conferido, UPDATE usa CAS por owner e exige `affectedRows = 1`; id ausente ou concorrência falham fechado. | Não substitui autorização contratual e não prova isolamento físico TiDB. |
| F04 | Recorte uniforme de convênio em âncoras/AUTO, KPIs e rankings dos adapters de demonstrativo/Excel; comparativo também recortado; competências de atendimentos vêm da série recortada. | Custos consolidados sem suporte a convênio falham fechado. Filtro é textual legado, não ID contratual nem identidade ANS. |
| F05 | Claim persistente em INSERT transacional antes do SMTP, `status=erro` e token `CLAIM_AMBIGUO`; chave ocupada é consumida e não há retry automático. Confirmação usa CAS e exige um registro afetado. | Não existe garantia exactly-once SMTP. Erro, crash ou ACK perdido exigem reconciliação manual da chave consumida. Constraint física e comportamento real do banco não foram certificados. |
| F06 | File processor passa satélite ao `replaceFaturamentoTissByArquivo`; financeiro e satélite são publicados no mesmo callback transacional, com âncora `arquivos ... FOR UPDATE` e guardas de consumo/lease antes, entre chunks e antes de commit. Os três importadores da fábrica usam o satélite na transação externa existente. Erros propagam; não há fallback silencioso de tabela ausente. | Rollbacks foram modelados em transações mockadas, não em banco real. ACK incerto depois do callback é erro explícito, sem alegar rollback de dados já confirmados. Wrapper legado separado marca arquivo em erro e propaga falha caso o financeiro já tenha sido publicado. |
| F07 | Edição hospitalar inteira em uma transação e lock persistente do estabelecimento; erros de parse bloqueiam publicação. Código/edição normalizados; colisões legadas não são desempatas por maior id. | **Importação global BLOQUEADA**: não há âncora persistente única autorizada. Row lock serializa apenas writers aderentes; não é unicidade física universal nem saneamento automático de duplicatas legadas. |
| F08 | Sequência por arquivo compartilhada entre writers; agrupamento de guias usa índice global. Satélite exige correspondência financeira 1:1 por sequência, hospital, convênio, código e guia. Endpoint protegido de leitura recusa arquivo não processado, versão parcial ou ambígua. | Reader TISS **não está integrado ao auditor220**. Arquivo multi-hospital é restrito: não ampliar owner automaticamente; correspondência completa e escopos são exigidos, reader requer owner explícito. |
| F11 | Modal vincula snapshot à identidade atual (hospital, usuário, autorização, tipo, competência, convênio, fonte e período) e número de geração; fechamento/troca descartam respostas tardias. PDF/e-mail enviam `idHistorico` e parâmetros do snapshot atual; servidor verifica correspondência. | DOM usa componente real com transporte tRPC sintético, não aplicação completa/backend real. |

Cron permanece opt-in pelo gate exato existente, com guarda adicional na entrada do serviço. Nenhum `_core`, scheduler executor, script de produção, schema Drizzle, package, lockfile ou `node_modules` foi alterado.

## Validação focada final

Todos os focados foram executados **após os últimos ajustes de produto e testes**, em uma seleção privada, Node 22.13.0, worker único, sem paralelismo de arquivos. Comando: `node node_modules/vitest/vitest.mjs run --config /home/ubuntu/private/fila-corretivas-20261121/pr216/vitest.config.ts` (runner privado `run-focused.sh`, reporters verbose/JSON). Resultado: **17 arquivos, 353 testes aprovados, zero falhas**.

| Arquivo | Aprovados |
| --- | ---: |
| catalogoBrasindiceSimpro.test.ts | 5 |
| parsersTissAuditoria.test.ts | 3 |
| relatoriosInteligentes.test.ts | 7 |
| fileProcessorContextoMedico.test.ts | 5 |
| syncContaConvenio.test.ts | 4 |
| xmlImportacaoLoteWorkerRuntime.test.ts | 15 |
| internalProcessingSecretKey.test.ts | 52 |
| fabricaXmlImportacaoRouter.test.ts | 16 |
| fabrica161Ambulatorial.test.ts | 87 |
| fabricaSadtIntegridade.test.ts | 77 |
| fabricaSadtLimpezaLote.test.ts | 22 |
| esteiraAmbulatorial.test.ts | 3 |
| esteiraAmbulatorialAns.test.ts | 13 |
| pr216AdaptersCorretiva.test.ts | 7 |
| pr216EmailCorretiva.test.ts | 6 |
| pr216FinancialTxCorretiva.test.ts | 6 |
| pr216ProductCorretiva.test.ts | 25 |

A rodada ampliada inicial revelou mocks obsoletos (`limit().for`, DELETE satélite e releitura financeira). Foram corrigidos somente os mocks, mantendo todos os asserts antigos das seis suítes de compatibilidade. IDs de arquivo são únicos por upload; referência médica vem do ID de fato indexado. Negativos novos provam falha satélite dos três callers com rollback de financeiro/conta/snapshot, perda de lease depois do primeiro chunk financeiro (1.001 itens) ou satélite (251 itens), e ACK incerto sem sucesso falso. A suíte do replace importa a função de produto; o driver e o banco são mockados.

DOM existente pré-commit: **28/28**, sendo **21 verificações fortes de segurança e 7 controles**, seis cenários, zero characterization. A repetição pós-commit mantém os mesmos asserts e cenários; somente HEAD/metadados e isolamento do runner privado são adaptados. O resultado pós-commit e a revisão exata são registrados no relatório externo final. O bundle mínimo do harness não é build completo do produto.

Execuções partem de `cd /home/ubuntu/hospital_file_manager`, subprocesso com cwd da worktree e `env -i`; PATH limitado, HOME ubuntu, LANG C.UTF-8, URLs de DB vazias, NODE_OPTIONS com `network-guard.cjs`, TMP/cache privados de PR216. DOM usa Chromium por pipe, interceptação de assets em memória, offline/CDP, sem servidor e com guard Node adicional negando rede. Serviços externos nos testes são mockados; valores são sintéticos.

## Gates ainda pendentes para qualquer liberação

1. Importação global continua **BLOQUEADA**, não resolvida por âncora inventada.
2. Unicidade depende de writers aderentes ao row lock; não foi criada/provada constraint física universal.
3. Book legado sem atestado é ilegível; custos com convênio não suportado são fail-closed.
4. Convênio textual não equivale a ID contratual/ANS; reader não integra auditor220 e multi-hospital permanece restrito.
5. SMTP ambíguo consome chave e exige reconciliação manual; não habilitar retry automático.
6. Não executados: TiDB físico, certificação, restore, DB real, `db:check`, suite full, typecheck/tsc, build completo. Essas verificações continuam pendentes para o parent/revisão autorizada; não estão aprovadas por este resultado.
7. Aprovação humana de Sergio, homologação compatível, backup/restauração demonstrada e autorização específica de publicação/dados/cron permanecem exigidos. Nenhuma evidência local autoriza produção.

## Artefatos finais

Relatório sanitizado externo: `/home/ubuntu/reports/fila-corretivas-20261121/CORRETIVA216.md`. Resultado estruturado, SHA e status pós-commit: `/home/ubuntu/reports/fila-corretivas-20261121/pr216-result.json`. Logs e resumos focados/DOM ficam no subdiretório `pr216/` do mesmo diretório. Runners e evidências DOM integrais ficam no diretório privado de PR216; não são commitados.
