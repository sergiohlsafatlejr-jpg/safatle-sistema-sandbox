# Reconciliação PR #153 — readback de uploads contratuais

## Escopo e revisão

Preparação local de 18/11/2026, sem push, merge ou Publish. Base imutável: `e3d6c94efaddc70d54fea0ac16b04fe2eb37bcc2`. Original: `8a8ddce802a2b033fbe1869a07eca871d2b34088` (`github/pr153-reconcile-six`). Merge-base: `d84fd7b49d9e572ceb8e53aad9d42031cfcd4edd`. Branch própria: `reconcile/pr153-main-20261118`.

Foi comparado `git diff d84fd7b49d9e572ceb8e53aad9d42031cfcd4edd..8a8ddce802a2b033fbe1869a07eca871d2b34088`, não reaplicada a branch antiga. O diff original contém 46 arquivos e mudanças acumuladas de outros assuntos. A reconciliação considera exclusivamente upload contratual em blocos; não porta corretivas financeiras, telas avulsas, OCR, preços, Dockerfile ou dependências dessa branch.

## Já atendido na base

| Requisito da proposta | Evidência existente |
| --- | --- |
| Blocos de 4 MiB, 150 MiB/PDF, 600 MiB/lote, até 30 arquivos | `shared/contratosUploadProtocol.ts`, cliente e handlers atuais |
| Identidade/escopo durável, reinício e concorrência | `server/contratosUploadChunks.ts`: manifesto gerenciado e ponteiro 0141, usuário/contrato/hospital/hash/token, reserva transacional com lock do contrato e CAS de identidade/ponteiro |
| Sem fallback de sessão local | `createContratosUploadRepository` recusa banco ausente; `assertContratosUploadReady` recusa storage ausente antes de reserva |
| Transporte, pausa e retomada segura | Cliente atual usa rotas autorizadas, SHA incremental, confirmação de status após respostas perdidas, guard de criação incerta, AbortSignal sem DELETE |
| Montagem/leitura limitada e temporário não durável | Finalizador por arquivo, um PDF por instância, diretório 0700/arquivo 0600 e cleanup; origem e final ficam em storage gerenciado |
| Download autorizado sem chave no DTO | Rota de download existente em `server/uploadMultipart.ts` |
| Montagem de endpoint | Já registrada em `server/uploadMultipart.ts` e montada pelo bootstrap existente; **nenhuma exceção framework necessária** |

A implementação durável já veio de `7206f2cc047af12114298bf2c1ecede650a46741`, com recuperação refinada em `a3ec4927c0be5778982b9fd1227dd8bcc6943302` e integridade/limites PDF em `e5036a363dbf088a681b8d720ca11d8da4700f0e`. A proposta original exigia um repositório de sessões ausente em produção; esse desenho antigo não foi recriado, pois a base utiliza as colunas 0141 existentes.

## Faltante demonstrado e delta portado

A proposta original conferia bytes/tamanho/SHA depois de gravar blocos e conferia o manifesto antes de referenciá-lo (`server/contratosUploadChunks.ts` original, `receberBloco`/`salvarManifestoUploadCloud`; `server/contratosPdfCloud.ts` original, `salvarManifestoPdfContratoCloud`). Na base, ACK de escrita sem leitura independente podia criar reserva, marcar bloco recebido ou publicar PDF final apesar de objeto ausente/corrompido. Cinco testes comportamentais novos falharam na base exatamente por resolverem operações que deveriam rejeitar.

O único arquivo de produto alterado é `server/contratosUploadChunks.ts`. Agora o servidor lê novamente a chave exata e verifica tamanho e SHA-256 antes de reservar/referenciar manifestos, confirmar bloco (inclusive replay idêntico) e processar/publicar o PDF final. Falha dessa conferência retorna mensagem fixa e HTTP 412, sem objeto/URL/capability no erro. Antes do CAS de um marcador inválido o ponteiro anterior continua intacto. Falha após claim final segue o tratamento de erro/recuperação existente, sem estado concluído.

A conferência do PDF final é streaming, sem concatenar ou materializar 150 MiB. Na finalização, recebe o mesmo AbortSignal cumulativo, destrói Readable e aguarda close/cancel real antes do cleanup e da liberação do slot. Os testes sintéticos de storage foram adequados para fornecer readback de bytes reais; nenhuma assertion foi reduzida ou substituída por aprovação de erro genérico.

## Testes e limites

Todos os comandos Vitest usaram Node `v22.23.4`, `env -i`, `DATABASE_URL=` vazio, `JWT_SECRET` sintético, `NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs` e `--maxWorkers=1 --minWorkers=1`.

- Baseline: **144/144**, quatro arquivos focados.
- Regressões red antes da correção: **5/5 falharam** por falso ACK da base.
- Gate final: **186/186**, cinco arquivos: `server/contratosUploadChunks.test.ts` (46), `client/src/lib/contratosUploadChunks.test.ts` (45), `client/src/lib/contratosUploadRecoverySafe.test.ts` (28), `server/contratosPdfFallbackIntegrity.test.ts` (32), `server/contratosPdfArquivo.test.ts` (35).
- Sete regressões novas incluem objeto ausente/corrompido, replay, marcador com manifesto divergente, PDF final ausente/corrompido/maior, claim sem readback e cancelamento real do readback final.
- Houve uma execução intermediária com **185 aprovados/1 falha** no teste legado `fallback rejeita linhas brutas excedidas antes de normalizar`: retornou `PDF_EXTRACAO_INCOMPLETA` em vez de `PDF_LIMITE_TEXTO`. A reexecução idêntica passou, sem mudar o teste ou o executor. Essa oscilação de subprocesso permanece como ressalva para gates sequenciais do integrador.
- `git diff --check` aprovado. Build/tsc completos ficam para o parent sequencialmente. Sem alteração visual: Chromium/backend não iniciados.

Não foram usados banco, ERP, SMTP, Inter, RPA/WhatsApp, IA ou storage reais. Nenhum `.env`, secret ou log de usuário foi consultado. Logs e evidências sintéticas: `/home/ubuntu/private/reconcile-six-20261118/pr153`.

**Limites operacionais:** readback acrescenta tráfego/latência e pode consumir o orçamento cumulativo de até 150 segundos já existente; não amplia timeout, nem garante processamento real de qualquer PDF de 150 MiB. Leitor mantém 512 páginas, 2 MiB de texto, 50.000 linhas e 75 segundos. Sem roundtrip cloud/RSS/produção medidos. ACK/readback comprova os bytes acessíveis naquele instante, não retenção futura. A API de storage não permite exclusão física: gravações não referenciadas continuam sem mecanismo novo de delete; não foi configurado GC/cron. O driver de DB/CAS existente não tem cancelamento nem novo protocolo de recuperação de ACK de commit nesta PR; erro após operação incerta não prova zero efeito e exige conferência da mesma sessão, nunca replay automático de processamento.

## Sobreposições e preservação

PR #152 (OCR local) e PR #190 (integridade OCR) são hipóteses independentes. OCR dedicado já existe na base em `79a600f30134c41e1eadaecabfca729a10c3ad22`; esta PR não o recria, integra ou altera. Upload mantém leitura PDF local já prevista e `ocr_necessario`; não aciona IA ou OCR pós-upload novo automaticamente. UI, descartes por escopo, preços temporais e decisões históricas permanecem intactos. PRs #186/#200 (Esteira) não são tocadas.

Allowlist da entrega: `server/contratosUploadChunks.ts`, `server/contratosUploadChunks.test.ts`, `server/contratosPdfFallbackIntegrity.test.ts`, este documento. Schema/SQL/Drizzle/executores/ledger, package/lock, Dockerfile, autenticação/contexto/SDK, LLM global, workers/crons e segredos são preservados. WebDev `/home/ubuntu/hospital_file_manager` não recebeu comandos ou modificações; apenas o symlink de dependências pré-autorizado foi consumido. A revisão local e seus testes aguardam análise do reducer e autorização de Sergio antes de qualquer merge/Publish.
