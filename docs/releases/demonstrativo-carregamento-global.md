# Demonstrativo — carregamento global: corretiva isolada

## Base e limites

Branch `fix/demonstrativo-carregamento-global`, sobre main `2a73012c1ad3392239ab672fa7320ccc2646d681`, que contém a PR #211. A PR #208 não integra esta árvore: sua liberação foi pausada por bloqueios independentes. Sergio solicitou corrigir o carregamento em todos os estabelecimentos; o novo SHA e os gates serão apresentados antes de merge/promoção.

Zero schema/DDL/migrações, `db:migrate`, `db:push`, alteração de dados reais, importação/reprocessamento, IA, transmissão/RPA, ERP/SMTP/Inter/WhatsApp, alteração de segredos ou ativação de automações. WebDev e produção não foram modificados pela preparação da corretiva.

## Alterações mínimas

1. Sete leituras exatas do Demonstrativo passam a usar HTTP independente; consultas externas a essa allowlist e todas as mutações preservam o transporte batch anterior. URL, superjson, credenciais, filtros e AbortSignal mantêm o contrato existente.
2. A página oferece **Tentar carregar novamente** após erro definitivo, com guarda do escopo/geração atual. Não retorna dados antigos nem transforma erro em lista vazia ou pagamento zero.
3. Count de guia/item/motivo consulta diretamente a chave em `demonstrativo`, com os mesmos filtros/decisões/busca e semântica anterior de NULL/SEM_CODIGO. Não inclui joins/cálculos de comprovação financeira.
4. O recorte normalizado é propagado à fonte de candidatos da orientação legada nas quatro leituras (lista e três detalhes). A interpretação considera candidatos do recorte que contêm prefixos reconhecidos, inclusive menções inválidas/embedded/conflitantes; não apenas notas válidas.

## Preservações críticas

Glosa acatada continua significando pagamento informado ao hospital, não aceite/decisão ou mera aprovação. Valores, situações, fonte e data seguem os CASEs da #211, sem fallback manual-only, sem soma por página e sem inventar vínculo financeiro.

Testemunhas de ambiguidade/conflito continuam pesquisando o universo necessário: referências ao mesmo recurso em outros hospitais/competências/importações, mesma guia/sequencial fora do recorte e convênios homônimos. A otimização restringe candidatos `dn`, não essas testemunhas. Quantificador `{0,1}`, wrapper Unicode literal e restrição TiDB de nenhuma subquery em ON foram preservados.

Autorização por hospital/convênio, filtro de protocolo exato (incluindo espaços/zeros), decisões Excel, isolamento de cache, bloqueio de dados antigos e **Recursar marcados** permanecem. Mutations/writers não foram alterados. Nenhum estabelecimento específico foi hard-coded.

## Evidências antes dos gates consolidados

O head-of-line do batch não streaming foi reproduzido com tRPC, TanStack, página/providers reais e fetch sintético: uma consulta lenta mantém a lista pronta em loading. O transporte separado permite entregar a lista sem esperar pelas opções; pending, failure, retry, disabled, troca de hospital e bloqueio de cache foram exercitados em Chromium offline.

Backend: 649 testes focados passaram. As provas diferenciais executaram SQL emitida antes/depois sobre dados sintéticos em SQLite em memória, com 144 combinações de agrupamentos/recortes/decisões e 40 casos financeiros adicionais. Items, count e resumo permaneceram equivalentes; CASEs financeiros foram comparados byte a byte. Frontend: 246 testes focados passaram, além da rodada final de transporte; essas contagens se sobrepõem e **não devem ser somadas**.

No cenário SQL sintético de guia sem filtros adicionais, o count diminuiu de 34.894 para 118 bytes e não contém regex/EXISTS de comprovação. Items/resumo mantêm os CASEs; cresceram pelo predicado scoped. EXPLAIN SQLite passou de fonte global `SCAN dn` para busca pelo índice de hospital na fixture. Isso é evidência estrutural, **não plano TiDB ou fator de aceleração real**.

Gates finais no SHA limpo: executar bateria consolidada, Chromium sequencial, build, TypeScript contra baseline, `db:check`, diff e zero delta protegido; registrar resultados sanitizados na PR e no relatório da tarefa. TypeScript tem dívida legada: não declarar verde apenas por zero delta.

## Limites de conclusão

Não foi observada a procedure autenticada pendente no navegador do incidente. A disponibilidade pública e uma sonda somente leitura de catálogo/contagens não identificam causa única, revisão publicada ou sucesso de carregamento autenticado.

A separação HTTP não acelera, por si só, SQL lenta e pode gerar até sete GETs independentes. A SQL ainda agrega o recorte completo para KPIs e a procedure aguarda os três resultados. Não foi acrescentado timeout que abandona SQL, cache financeiro TTL, aumento de pool ou endpoint novo.

O novo DOM monta página/providers, não todo App/Suspense/DashboardLayout; build integra o bootstrap real. Provas SQLite/mocks não substituem compatibilidade/performance física TiDB. Após autorização do novo SHA: preflight somente leitura, promoção controlada, checkpoint, Publish pelo mecanismo oficial e atestação da versão pública. Se o painel exigir proprietário, informar checkpoint pronto sem afirmar publicação.
