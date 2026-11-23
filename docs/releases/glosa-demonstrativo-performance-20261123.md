# Demonstrativo de Glosas — correção de desempenho

23/11/2026 · branch `fix/glosa-demonstrativo-performance-20261123` · base `c6bf797d20c006ceda266445cd6dacde978f1f82`.

## Escopo e autorização

Sergio autorizou preparar a corretiva para lentidão ao abrir contas em todos os estabelecimentos e ao reler após aceites em conjunto. Esta revisão é somente código/testes/documentação: **zero alteração de schema, migração, DDL ou dados reais**. Preparação da PR não autoriza merge, sincronização/reinício de WebDev, checkpoint, publicação ou ativação de automações. Sergio é o único aprovador obrigatório.

## Backend

O enriquecimento contratual **somente leitura (`bloquear=false`)** passa a reaproveitar contextos completos por requisição e agrupar as consultas de contratos/preços em até 100 contextos por execução SQL serial. Cada ramo `UNION ALL` conserva o seletor individual e recebe uma etiqueta para separar resultados. Contexto único usa a consulta individual. Hospital, convênio, código/código alternativo, vigência, prioridade e critérios originais permanecem no seletor.

O caminho bloqueante `FOR UPDATE`, cálculos financeiros, valores, seleção de preço, permissões, transações e mutações existentes não foram reescritos. Não foi introduzido cache global entre hospitais ou requisições, paralelismo de banco ou alteração da resolução global de catálogo.

A revisão independente encontrou uma contraprova de catálogo: agrupar códigos diferentes poderia incluir um alias com espaços que a consulta individual não trazia e alterar o preço. Foi corrigido **antes da entrega**, incluindo o código exato na chave de reutilização de referências. Três regressões preservam indisponibilidade, preço histórico e empate; códigos diferentes não compartilham universo de catálogo. Essa preservação reduz o ganho possível para catálogos com códigos únicos.

### Medições sintéticas finais

Funções reais e SQL compilado com Drizzle; banco mock. Não são medições de TiDB/rede/produção. Cada célula mostra chamadas antes → depois, não scans ou segundos.

| Cenário | 50 itens | 200 itens | 1.000 itens |
|---|---:|---:|---:|
| Detalhe real por guia, taxas de mesmo contexto, incluindo SELECT inicial | 101 → 3 | 401 → 3 | 2.001 → 3 |
| Enriquecimento de taxas, mesmo contexto | 100 → 2 | 400 → 2 | 2.000 → 2 |
| Enriquecimento de taxas, códigos distintos | 100 → 2 | 400 → 3 | 2.000 → 11 |
| MatMed, tabela própria, mesmo contexto | 103 → 5 | 403 → 5 | 2.003 → 5 |
| MatMed, catálogo, mesmo código/contexto | 203 → 7 | 803 → 7 | 4.003 → 7 |
| MatMed, catálogo, códigos distintos — após correção dos aliases | 203 → 105 | 803 → 406 | 4.003 → 2.014 |

Linhas MatMed não incluem SELECT inicial do detalhe. Cinquenta datas distintas: 350 → 154 consultas de enriquecimento. As regras/UF/catálogo ainda podem exigir muitas consultas; `UNION ALL` reduz roundtrips, mas não elimina scans por ramo nem assegura melhora de latência em todos os formatos.

## Interface

- Após sete mutações existentes, invalidação em `onSettled` cobre quatro caches da origem, inclusive erro/resultado incerto. React Query relê somente lista e detalhe ativo; não se chama `refetch` manual dos três detalhes, inclusive hooks desabilitados com seletor vazio. Não há retry automático dessas mutações.
- O cache do **mesmo input** permanece visível durante atualização, identificado como última leitura/“Atualizando”. Seleções, editores e ações financeiras permanecem bloqueados até confirmar dados atuais. Erro, loading inicial, placeholder e outro recorte/hospital não ficam prontos.
- Identidades compactas exatas usam referências imutáveis, timestamps/estados e gerações monotônicas, em vez de serializar todo o payload. Troca A–B–A e callbacks antigos continuam bloqueados.
- Linhas extraídas e memoizadas, callbacks atuais e índices por ID/código evitam reconstrução desnecessária. Seleção parcial executou um corpo de linha no contador sintético; selecionar todos ainda atualiza N linhas. Não houve virtualização/paginação nova ou omissão de itens.
- Preservados pagamentos/Glosa Acatada, decisões Sim/Não, aceite, valores, justificativas, modo informativo XML, conferência readonly, recursar e replicar.

## Validação e dívida técnica

| Verificação | Resultado |
|---|---|
| Build cliente, servidor e cópia de schemas TISS | Aprovados |
| `db:check` (metadados offline, sem migrar) | Aprovado |
| TypeScript completo baseline vs corretiva | 148 diagnósticos em ambos, zero novos; reconfirmação final após todas as fixtures mantém 148 e zero novos (incremental false) |
| Backend novo, com main real original no runner privado | 49/49 aprovados, incluindo três contraprovas de aliases |
| Identidade/dicionário | 10/10 aprovados |
| DOM React/Radix/React Query real, mutações fictícias | 16/16; duas queryFns válidas após aceite e quatro caches invalidados da origem |
| Contexto contratual independente na abertura | 1/1 aprovado |
| Runner versionado PR219, todos os casos originais | 70/70 aprovados |
| Contraprovas independentes de callbacks/identidade | 10/10 aprovadas |
| DOM financeiro/Glosa Acatada, runner versionado | 45/45; zero mutações, erros JS ou requests externos |

**A bateria geral não está verde.** Baseline: 10.278 testes, 9.696 pass, 409 fail, 173 pendentes. Corretiva antes da reconciliação final de fixtures: 10.337 testes, 9.752 pass, 412 fail, 173 pendentes. São 59 testes novos, sem somar repetições.

A comparação por arquivo/nome localizou quatro diferenças que antes passavam: dois mocks SQL ignoravam etiquetas/ramos do novo batching, o DOM financeiro exigia apagar o mesmo cache durante fetching e um teste de duração recebeu 99 ms em vez de 100 ms. Um teste temporal de integração anteriormente falho passou. Os mocks foram adaptados sem modificar asserções (76/76 focados); o DOM passou com o novo contrato explícito de visibilidade e bloqueio, mantendo os checks de erro/placeholder/hospital; duração passou sem editar o teste (11/11 focados, incluindo um teste Vitest que engloba 45 checks DOM). **Não se reexecutou nem se declarou verde a bateria geral após esses ajustes somente de fixtures.** As demais falhas são preexistentes no ambiente offline; não foram removidas/enfraquecidas nesta PR.

A fixture PR219 agora conserva referências por chave/revisão e executa `onSettled`; runner e 70 asserts originais são intactos. A fixture financeira também conserva referências por input/cenário e não promove placeholder ou fetch inicial a cache confirmado.

## Reprodução

Com dependências já disponíveis, Node 22 e ambiente offline sem `.env`, banco ou IA reais, executar Vitest nos dois `glosaContratualDemonstrativoPerformance*.test.ts` e `demonstrativoIdentidade.test.ts`. O runner privado forneceu a implementação original intocada da main em `GLOSA_PERFORMANCE_BASELINE_MODULE`; sem essa variável a suíte versionada compara composição de leituras individuais e mantém asserts de valores/limites, mas não produz a medição histórica da main.

As provas DOM portáveis e seus comandos estão em `client/src/lib/demonstrativo-performance-dom/README.md`. O runner PR219 permanece `tests/recursar-replicar-demonstrativo/run-dom.cjs`; o financeiro, `tests/glosa-acatada-offline/run-dom.cjs`. Usar diretórios privados de HOME/cache/evidências e TMP curto para Chromium, guard de rede e `DATABASE_URL`/`APP_DATABASE_URL` vazios. Não iniciar aplicação ou workers para reproduzir essas fixtures.

## Limites e gates de promoção

1. Nenhum driver/cluster TiDB real executou estas novas consultas; sintaxe/etiqueta/metadata, planos, latência e carga precisam de verificação apropriada antes de declarar homologação física ou SLA. Não executar DDL, dados hospitalares ou escritas de teste por inferência.
2. Profiler de React DEV/headless não demonstrou ganho absoluto confiável na abertura; em amostras a corretiva foi mais lenta. Não prometer percentual, tempo de produção ou benefício uniforme. O ganho demonstrado é redução de roundtrips e trabalho específico de seleção/tokens.
3. Persistência financeira, auth/API real, responsividade integral e concorrência React interrompida não foram homologadas pelas fixtures DOM. Identidade pressupõe cache React Query imutável, não detecta alteração clandestina in-place mantendo referência/timestamp/flags.
4. A primeira checagem TypeScript de um agente herdou incremental e escreveu cache `node_modules/typescript/tsbuildinfo` compartilhado. Fontes, runtime e produção não foram alterados por esse cache; checagens posteriores usaram incremental false. Não afirmar isolamento perfeito de todas as escritas.
5. Antes de merge/deploy: aceite de Sergio vinculado ao SHA/escopo, confirmação de base e árvore, verificação dos gates físicos pertinentes e preflight seguro de filas/configuração somente no escopo autorizado. Sem migração de banco, reimportação de planilha ou alteração automática de dados.

A PR é entregue para revisão de Sergio; não constitui liberação de produção.
