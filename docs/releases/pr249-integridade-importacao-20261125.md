# PR #249 — preparação da corretiva de integridade de importação

## Estado

**Preparação bloqueada para promoção.** Esta branch própria parte de `6d15b3b4759cdbf37d656d131fdea423c08ad753` da PR #249. As implementações F01–F06 foram consolidadas, mas QA integrado ainda está pendente e F04 continua dependente de coordenação persistente real. Nenhum merge, banco real, migração, importação, deploy ou Publish foi executado.

A entrega conjunta pretendida por Sergio inclui #248 no HEAD `0cfe8ae796827a33014b5ec0ac9a9cf4a16e8809` + #249 corrigida. Apenas a migração 0151 está atualmente versionada nesse pacote e reservada, SOMENTE PREPARAÇÃO/REVISÃO. A aprovação de código não equivale à autorização de banco ou dados.

## Correções de código preparadas

- **F01:** delta compara e projeta todo o payload efetivo persistido, incluindo anestesia, auxiliares, porte, descrição, unidade, observação, fonte e beneficiário. Valores financeiros usam Decimal exato. Alteração na mesma data exige substituição. Readback integral do staging e confirmação literal das datas foram acrescentados defensivamente.
- **F02:** seleção PF/PMC percentual ligada à alíquota confirmada; diferenças e ambiguidades fiscais recusadas em vez de escolher o primeiro alias não vazio.
- **F03:** TXT distingue preâmbulo reconhecido de dados truncados/corrompidos e zero numérico legítimo de ausência, ilegibilidade ou preço negativo. Erro em dado impede publicação integral; contagens de ignorados legítimos são preservadas. Não desativa itens ausentes ou zero.
- **F04 parcial:** temporário exclusivo com posse confirmada e cleanup limitado; composição lazy/injetável sem SDK/env na coleta; contrato de claim/CAS/replay/incerteza preparado. **Não há adapter persistente default habilitado.**
- **F05:** delimitador selecionado por parsing de registros e estrutura/cabeçalho, respeitando aspas, multiline e vírgulas nos dados.
- **F06:** prévia e consentimento vinculados à identidade do arquivo, escopo, opções e geração monotônica. Respostas/handlers antigos não habilitam importação. Payload aprovado é reutilizado sem releitura do arquivo. Harness DOM real preparado, não SSR.

## Pendência F04 e impacto de disponibilidade

O storage proxy existente oferece `put/get`, sem CAS ou criação condicional comprovados. Não se identificou estrutura existente semanticamente apropriada com chave única de sessão, estado incerto e resultado terminal integral. Tabelas de XML, autenticação, relatórios ou catálogo não foram reutilizadas como atalhos.

A composição default **recusa upload em blocos com HTTP 503** (`CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL`). O cliente usa blocos para arquivos acima de 4 MiB; portanto esse fluxo fica indisponível nesta preparação. Multipart pequeno continua funcional; não existe fallback automático inseguro para grandes arquivos. Fake Map é exclusivamente de testes, nunca adapter de produção. Isto é mitigação fail-closed, **não solução integral de F04**, nem autorização para publicar reduzindo funcionalidade.

A solução preferencial exige registro dedicado com sessão única, identidade/manifesto imutáveis, claim/CAS durável, estado incerto, resposta integral e vínculo auditável com a transação do importador. A janela commit–persistência de resultado deve ser resolvida com evidência na mesma transação ou marcador unívoco para reconciliação. Crash/ACK perdido não autorizam retry, takeover por TTL ou descarte de tombstones. Homologação física multi-instância e recuperação continuam pendentes.

Qualquer nova estrutura/migração aguarda decisão específica de Sergio e liberação/suspensão formal da reserva 0151. **Não gerar nem alterar schema/journal/SQL concorrentes.** A 0151 não será editada para incorporar outra finalidade. Outra opção é serviço autorizado com CAS persistente comprovado, que não existe habilitado nesta revisão.

## Limite explícito da prévia

Planilha única acima de 20 MiB fica bloqueada com mensagem explícita, pois não pode ser importada sem prévia corrente. O limite de análise prévio foi preservado; o antigo bypass sem prévia foi removido. Ampliar o caminho de prévia para arquivos grandes exige desenho e validação próprios, sem retirar os gates de identidade. Lote Unimed dedicado permanece separado. Este impacto deve ser apresentado ao aceite de Sergio.

## QA e preservação

Regressões foram preparadas para parsers, delta, writer, router injetado, replay/ACK/temporários simulados e DOM React montado. Não considerar testes preparados como executados. QA deve usar Node LTS 22, env-i, namespace sem rede externa, fontes/deps RO, fixtures sintéticas, guard de credenciais e heavy lock compartilhado. HTTP de testes deve invocar router diretamente, sem listener/rede real. Build novo, db:check somente metadados, diff e TypeScript com baseline novo precisam de evidências próprias. Tipos legados não serão declarados verdes.

SQL 0151: `drizzle/0151_cadastro_bases_mat_med.sql`, SHA-256 bruto `ca9e7d3ec3c6b4e7432c00638a72130948826176793a42a99671df979dd6e61f`, marker `1795612285702`. Onze DDL aditivas, sem carga. Preservar preflight e confirmação física independente, histórico 111→112 e parada no primeiro erro/incerteza. Exceções de migrações anteriores não se transferem.

## Fora do escopo

Sem alteração em drizzle/schema/SQL/journal/snapshots, dependências ou segredos; sem migrador geral, db:push, db:generate, banco/storage/IA reais, cargas/reprecificação, tratamento de filas, reaplicação0150, automações ou PRs extras. WebDev e produção #247 permanecem preservados. Merges, aplicação0151 e publicação dependem da revisão exata apresentada e do aceite operacional específico de Sergio.

## Organização escolhida por Sergio em 25/11/2026, 16:06 BRT

Sergio confirmou **A — Preparar segunda etapa de banco e manter a publicação conjunta**. A sequência de preparação fica: concluir/liberar 0151 com suas condições específicas; somente então reservar e gerar a estrutura dedicada ao upload, finalizar F04 e apresentar a árvore conjunta #248+#249 para aceite e publicação. Esta decisão não autoriza executar a0151 agora, não reserva número novo e não dispensa proteção/recuperação/homologação, executor/destinoTLS ou janela específicos. Nenhuma DDL concorrente será gerada. A #249 continua bloqueada para promoção até F04 estar integralmente implementado e validado.

A revisão independente estática não encontrou novo P1/P2 de produto comprovado; apontou um fixture positivo de banner F05 incompatível com a gramática F03. Foi ajustado somente o literal para edição numérica, preservando assertivas e a rejeição de preâmbulo desconhecido. Os testes de upload usam agora requests/respostas locais e invocação direta de Express/multer/router reais, sem listener, sockets ou fetch externo; isso não prova transporte HTTP de infraestrutura nem durabilidade distribuída.

## Primeira rodada de QA — evidência preservada

No HEAD `e37ce96a72b6ff8ac17ec23f62e53d395fafd80f`, passaram 739/739 testes Vitest em 14 arquivos, build novo, db:check de metadados e diff. A composição local reconciliada com #248 passou 783/783 Vitest em 19 arquivos e 12/12 Node offline da0151, além de build/metadados/diff. Os casos de upload antes bloqueados na coleta executaram com transporte direto e guards intactos. Essas contagens são separadas, não devem ser somadas.

TypeScript da BASE fresca apresentou147 diagnósticos legados; os dois HEADs apresentaram149: convênio opcional no payload UI e contagem de ignorados sem estreitamento numérico. A revisão seguinte corrige pontualmente essas duas tipagens sem relaxar os gates: exige convênio numérico válido/exatamente correspondente à seleção e estreita a contagem do parser para número. Nova execução ainda é necessária antes de afirmar147→147.

A primeira prova DOM dedicada ficou `DOM_NOT_EXECUTED`, zero de14 casos produto: Chromium não concluiu os negativos no filesystem/proc restrito. Não foi falha de assertion do produto nem DOM aprovado. Evidências preservadas; uma alternativa específica de PIDnamespace/proc próprio sanitizado está em qualificação, sem credenciais/processos do host, servidor de aplicação ou rede externa. F04 estrutural permanece bloqueador independentemente do resultado desses gates.
