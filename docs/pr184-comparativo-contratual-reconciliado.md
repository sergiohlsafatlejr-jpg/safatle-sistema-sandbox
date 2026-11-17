# PR184 — Comparativo contratual reconciliado

Branch: `reconcile/pr184-comparativo-contratual`. Origem local: `github/pr184-review`, revisão `8f3f99d1281447fd6c01ae03802019d8edd90cd9`. Base de adaptação: `7ffcac3f9ae9e7bcadb2a5b759738e5cdc3b65c9`.

## Entrega

Os detalhes por guia, item e motivo recebem comparação contratual histórica antes da conversão dos decimais para exibição. A página mantém colunas, resumo e fundamentação por item/lote da proposta original, respeitando hospital, recorte, seleção visível, modo conferência e geração de ações da base atual. O fallback de XML com PK-resumo compartilhada não recebe comparação por item.

A nova mutação exige sessão e edição no hospital, recorte compartilhado e IDs limitados. Recalcula contrato e preço sob transação/locks, verifica identidade canônica do convênio e confirma escrita por `affectedRows` estrito e readback. Preserva aceitas, decisões, recursos vinculados/enviados e justificativas manuais; substituição explícita somente por um item. Não cria/envia recurso, não finaliza guia e não invoca IA.

`CODIGO_GLOSA_DEMONSTRATIVO_SQL`, extraída sem mudança da base para `server/recursoGlosaDemonstrativoCodigoSql.ts`, é compartilhada pelo serviço e pela mutação. `SEM_CODIGO` corresponde a `IS NULL` sobre a expressão inteira; demais motivos usam igualdade parametrizada. Código explícito aparado tem prioridade; vazio/nulo usa o prefixo numérico de `erro_tiss`. Não há nova classificação de motivos.

## Limites

O schema legado não possui `tabelasPreco.vigenciaFim` nem vínculo versionado direto de preço ao contrato. A seleção usa início anterior à execução, prioridade hospital-específica e versão única ativa; empate ou versão mais recente inativa não autorizam fallback silencioso. Exige contrato único com intervalo aplicável; contrato hoje vencido pode comprovar período histórico explícito. Porte não equivale a preço final. Quantidade inválida não vira 1; cálculo decimal não usa a tolerância arbitrária de cinco centavos da origem. Resultado é sugestão para revisão humana, não prova integral de obrigação contratual.

Nenhum schema, migration, env, automação ou helper IA foi alterado. Banco físico, SQL/locks no servidor real e schema instalado não foram homologados. Build e tsc globais ficam para a coordenação, conforme o escopo autorizado.

## Evidências locais (17/11/2026)

- Dois arquivos pendentes: serviço (5) e helper UI (14), todos aprovados.
- Regressão do código canônico: 7 novos casos; o predicado anterior falhou em 5, a correção aprovou todos.
- Foco final: **11 arquivos / 330 testes aprovados**, incluindo decisões, aceitas, status, filtros e routers da base.
- Execução sob `env -i`, banco vazio, JWT sintético, `TZ=America/Sao_Paulo` e preload de bloqueio de rede; somente mocks/fixtures sintéticos.
- DOM herdado: **12 checks aprovados**, zero erros React e zero requisições externas/backend. Página e helper UI não foram editados nesta finalização; não houve repetição DOM.
- `git diff --check` aprovado. Harness offline e seu gerador estático são evidência de teste, não serviço nem rotina de produção.

Entrega somente por commit local; sem push, PR, merge ou publicação. Aceite humano final e eventual liberação dependem de Sergio, conforme o protocolo de trabalho em equipe.

## Composição local sobre PR194

Branch empilhada: `reconcile/pr184-sobre-pr194`, pai `748fd4fd0ead9804318f8fa3b3bf280fa6c1086b` (#194), cherry-pick de `0b0e770390e3c3039c83c0f0dd3c26d470404974` (#184). O conflito da página preserva importação direta protegida, gerações/cache, filtro operacional e KPIs, junto aos badges, resumo e ações contratuais. `decisaoAnalise` continua conferência readonly; não é confundida com o filtro operacional `decisao`.

A ação contratual transmite também `decisao`, validada pelo enum fechado #194 e aplicada no preflight SQL com o helper compartilhado, antes do preço e sob `FOR UPDATE`. Um ID que saiu do filtro não é aplicado. Nenhuma regra de decisão, aceite, preço histórico, autorização ou transação foi ampliada. Serviço/router auto-merged conservam os deltas de ambas as entregas. Regressões sintéticas de recorte e convivência foram acrescentadas sem relaxar as assertivas DOM originais; harness #184 executado manualmente fora do include Vitest e diálogo real validado no DOM #194.

Evidências e resultado da integração ficam no relatório privado de coordenação `combined/INTEGRACAO.md`; não equivalem a build/tsc global, banco físico, homologação ou deploy. Target planejado: #194 sobre main e #184 sobre a branch #194 a ser criada pela coordenação, sem operação remota nesta etapa.
