# Issue187 — decisões de glosa por Excel: prévia e gravação segura

## Escopo e base

Corretiva autorizada por Sergio em 12/11/2026 sobre `c6393323c5ac94adb37e890494915061af9abc0e`, na branch `fix/issue187-decisoes-atomicas-escopo`. Preserva `0500bc5`, `5199039` e a PR #185, incluindo Sim/Não/Avaliar e “Sugestão da consultoria”. Apenas três arquivos de produto foram alterados: serviço da importação, sua mutation em `server/routers.ts` e modal de decisões Excel; os demais arquivos são helpers, regressões e documentação.

Esta revisão é apresentada para aceite. A preparação da PR não equivale a autorização do SHA final para merge, dados, WebDev ou Publish.

## Correções

**Persistência:** todos os itens vinculados da prévia são confirmados numa transação única de decisão e histórico. Locks por PK em ordem crescente, revalidação de hospital/convênio, fingerprints de estado/histórico e WHERE de versão esperada bloqueiam respostas antigas e mudanças concorrentes. Headers reais Drizzle/mysql2 exigem uma linha afetada; INSERT e postleitura conferem o histórico e o estado antes de contar sucesso. Falha de item/INSERT/postleitura provoca rollback. Erro ou COMMIT incerto não autoriza repetição de escrita.

**Identidade:** aplicação usa exclusivamente IDs e versões fixados na prévia, sem novo casamento silencioso. Token opaco de 256 bits é vinculado ao usuário, hospital, convênio e linhas. A mutation e o serviço sanitizam erros; mensagens/cause/SQL brutos não são devolvidos ou registrados pela corretiva. Números de linha inteiros positivos e únicos evitam correlação do motivo com a linha errada.

**Interface:** mudança de arquivo, hospital, convênio, abertura, fechamento ou montagem descarta plano e respostas antigas. Abertura respeita o convênio atual da página. Plano/TTL ausentes ou expirados antes do envio bloqueiam aplicação. Zero, divergência e repetição têm mensagens distintas e não são vendidos como novas gravações. O botão da página continua junto à exportação.

**Ajustes da revisão independente:** `dataAceite` é calculada na aplicação após locks/verificação, não na prévia; replay não recalcula nem grava. TTL local que vence durante aplicação já enviada mantém busy/controles bloqueados e aguarda resultado do servidor. Cancelar/Escape/X fecham a janela e invalidam callbacks, mas não abortam nem desfazem uma aplicação enviada: a interface informa explicitamente que ela pode concluir e que o resultado deve ser conferido antes de nova prévia.

## Plano, repetição e limites operacionais

A prévia devolve `planoPrevio` e `planoExpiraEm` (epoch ms); aplicar exige o mesmo plano/payload/usuário. `aplicados` conta novas gravações confirmadas e `jaAplicados` conta repetição verificada, não nova escrita.

O plano vive em memória do processo por 10 minutos, até 100 planos armazenados; saturação rejeita novas prévias com segurança. Expirados são limpos na criação de prévias. O limite não é orçamento de bytes nem de consultas em andamento; grandes históricos e performance não foram homologados.

Token é marcado como tentado antes do primeiro await. Replay nunca escreve: só retorna `jaAplicados` se o estado/histórico coincidem integralmente com o postestado guardado. Resposta perdida após COMMIT pode ser reconhecida; rollback/divergência/falha incompleta exigem nova prévia. Nova prévia e confirmação continuam sendo nova ação explícita de sobrescrita, não deduplicação universal.

**Reinício, expiração ou outra instância perdem o plano:** exigem nova prévia. Para disponibilidade em múltiplas instâncias é necessária afinidade de sessão; sem afinidade a chamada é rejeitada, não aplicada cruzadamente. Não foram criados secret, arquivo de plano, tabela, índice ou chave de idempotência durável. Escritores externos que não participem dos locks podem alterar histórico depois da confirmação; nova aplicação/replay detecta divergência, mas esta PR não reescreve todos os outros fluxos.

## Validação final

| Verificação | Resultado |
|---|---:|
| Vitest consolidado | 2.727 testes aprovados em 120 arquivos |
| Testes originais do recurso | 15 aprovados, incluídos na bateria |
| DOM real offline | 44/44 cenários; 1 teste agregador incluído no Vitest |
| Comparação negativa DOM na base Git | 8 passam / 36 falham, reproduzindo os defeitos originais |
| Node legado 0145 na baseline imutável | 165 aprovados |
| Procedimento 0146 exclusivamente offline | 109 aprovados |
| Build / db:check / diff | Aprovados |
| TypeScript | 157 diagnósticos legados versus 157; zero novos/remoções |
| Hashes das fontes | Atestados durante a bateria |

O normalizador de tipos usa baseline `c639332` com as mesmas dependências privadas. A primeira comparação com paths de outra instalação apontou duas diferenças de mensagens, não novos defeitos; a rodada inicial foi preservada. Os resultados finais acima prevalecem sobre os relatórios parciais anteriores. Os 44 cenários DOM não são somados novamente à contagem global.

Provas usam React/Radix/Sonner e React Query reais, com tRPC/DB/IA sintéticos; o pipeline Drizzle/mysql2 usa builders/session/mapeadores reais com transporte simulado. Rede e banco reais permanecem bloqueados e nenhuma aplicação é iniciada. Locks, motor/collation/constraints e performance físicos TiDB não foram homologados. A captura é DOM offline rotulado com CSS de teste; não comprova layout responsivo ou produção.

## Preservações e promoção

Zero DDL, migrations ou reaplicação da 0146. Schema, SQL, snapshots, journal, executores, dependências, boot, BI/Logo, DossiêModal, OCR, upload/Poppler e extrator da planilha permanecem intactos. Nenhum dado real, IA real, segredo, perfil, ERP, SMTP, Banco Inter, conector hospitalar ou PR #176 é usado.

A importação mantém convênio opcional, casamento/pontuação existentes e a sobrescrita de classificações declarada, inclusive sem inventar restrição de ciclo para recurso enviado. Não altera os valores financeiros originais; linhas não vinculadas/ignoradas continuam explicitadas pela prévia. Somente hospital e convênio delimitam esta importação; outros filtros da página não são herdados.

A main contém o OCR `3656903`, cuja validação foi bloqueada separadamente na Issue #188. Esta PR não inclui sua implementação. **Uma futura promoção segura deverá usar a árvore isolada `c639332 + esta corretiva`, nunca main inteira por engano.** Sincronização, reinício/checkpoint e eventual Publish dependem do aceite de Sergio no SHA apresentado e preflight somente leitura de catálogo/filas, parando em incompatibilidade ou atividade sem tratar registros.
