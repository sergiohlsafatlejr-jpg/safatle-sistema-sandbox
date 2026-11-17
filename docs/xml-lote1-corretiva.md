# XML Lote 1 — contrato da corretiva local e continuação

Base histórica: `e3c964d6d5bb3d85e9170b6d7ccf8bd3beaaf3d5`. Continuação local sobre `002fc341019f32a72d780fa4f3c952f50f6de1ed`, autorizada no recorte de publicação hospitalar, materialização e indexação médica. A autorização de código/commit não autoriza ativação, importação, migração, merge ou publicação.

## API de integração do comparador

`executarComparacaoESalvar(numeroConta, estabelecimentoId, opcoes)` mantém seus argumentos existentes e aceita opcionalmente `loteClaim: { id: number; claimToken: string }` e `signal: AbortSignal`. O worker XML transmite ambos. O claim exige escopo médico completo; o writer verifica token, estado, validade temporal e estabelecimento/convênio em `xml_importacao_lotes`, com `FOR UPDATE`, usando a própria transação das escritas de item, resumo e log. Revalida antes das mutações e antes de retornar o callback transacional. Perda de lease ou cancelamento **antes dessa fronteira** rejeita o callback e permite rollback; não há log de sucesso. Não foi criada tabela/DDL.

A integração local Esteira compôs os hunks de preço sem sobrescrever esse writer: preço contratado vigente zero gera divergência para cobrança positiva, inclusive abaixo das tolerâncias usuais, sem divisão por zero. A confirmação ANS e os demais contratos Esteira permanecem nas suas funções existentes. Testes sintéticos de ambos os consumidores e do writer composto não equivalem a homologação física.

O comparador recusa signal já abortado antes de adquirir banco e confere novamente após a aquisição. A análise somente leitura ocorre antes do lock. Seu cancelamento encerra a espera sem iniciar o writer; a consulta nativa pode continuar internamente até devolver resultado, que não será persistido. A transação de escrita nunca é abandonada por um `Promise.race`: aguardamos sua conclusão/rollback antes de liberar a drenagem.

## Fronteira de confirmação e ACK incerto do comparador

A última verificação de ownership dentro do callback é a fronteira controlada anterior ao COMMIT automático, não uma garantia de que o driver cancelará um COMMIT já enviado. Se a transação do comparador rejeitar **depois de o callback validado estar pronto**, retorna `LOTE_PUBLICACAO_ACK_INCERTO`. A classificação é conservadora: não comprova commit nem rollback físico. Erros anteriores mantêm a falha original e o contrato de rollback da transação.

O worker propaga ACK incerto por ambos os catches da análise de contas, não o converte em falha auxiliar e não finaliza nem reagenda o lote por esse caminho. A drenagem atual termina sem incrementar `processados`, sem liberar o claim e sem repetir o lote nessa mesma execução. Fases já confirmadas não são desfeitas. **Não existe quarentena durável nova:** o lease pode expirar e uma futura chamada direta autorizada pode reclamar o lote; verificar e reconciliar o estado físico antes dessa retomada, sem retry cego. Polling e despacho automático continuam desligados por padrão.

Se COMMIT retorna normalmente e o signal está abortado, a guarda posterior retorna cancelamento sem log de sucesso, embora as escritas dessa fase possam estar confirmadas. Nenhum caminho promete zero commit tardio físico.

## Continuação: controle dos consumidores reais

`ControleConsumidorXml`, em `server/xmlImportacaoLoteControle.ts`, transporta `signal?: AbortSignal` e `deadlineAtMs?: number`. É controle interno, não payload público nem campo persistido. O prazo absoluto é verificado também sem evento de abort, permitindo detectar parser/event loop que devolveu depois do budget. Não preempta execução síncrona ou query nativa.

O worker propaga esse controle para `processarArquivoHospitalarDeLote`, `replaceFaturamentoTissByArquivo`, materialização de Conta Convênio e roteamento→service→repositório da fonte médica. Cada publicação recebe janela cooperativa de até 60 segundos, limitada pelo prazo da drenagem; há renovação de lease nas fronteiras. Guardas antes/depois dos awaits impedem iniciar a próxima etapa após cancelamento detectado.

Os três writers revalidam dentro de suas transações existentes, antes dos efeitos, após mutações/leituras pertinentes e na última fronteira do callback. As consultas com `FOR UPDATE` exigem token, estado `processando`, lease vigente pelo relógio do banco e associação do arquivo ao item/lote e ao estabelecimento/convênio. A materialização verifica todos os arquivos solicitados; a fonte médica verifica os arquivos médico e hospitalar, o escopo e a coerência do ID de lote. Perda de claim/ownership não abre fallback desprotegido. Erros de controle atravessam o roteamento médico sem virar XML inválido.

Nos caminhos de lote, logs/progresso legados sem fence da publicação hospitalar não são emitidos; o worker continua responsável pelos registros coordenados. Chamadas sem claim mantêm compatibilidade legada e não adquirem por isso as garantias do caminho coordenado.

## COMMIT enviado, linearização e ACK incerto dos consumidores

A última guarda de cancelamento/fence fica **antes de devolver o callback transacional ao driver**, que depois envia COMMIT. Essa é a fronteira cooperativa de preparação, não prova do instante físico de persistência. Para uma fase cujo COMMIT já foi enviado, o cancelamento posterior não o revoga: a efetivação é decidida pelo banco. Não alegar rollback dos efeitos confirmados apenas porque o signal foi abortado.

Depois de a transação resolver, os writers verificam novamente o controle. Abort durante o envio/ACK ou depois da confirmação não devolve falso sucesso da chamada, não autoriza a próxima fase nem conclusão do lote, mas pode conservar os efeitos da fase já confirmada. Fases anteriores também permanecem confirmadas. A publicação possui transações separadas, **não atomicidade global do lote**.

Se a transação rejeitar depois de a última guarda preparar o callback para COMMIT, o consumidor classifica conservadoramente `LOTE_PUBLICACAO_ACK_INCERTO`. Isso significa resultado de publicação incerto, não comprovação de commit nem de rollback. O erro é propagado ao worker; não é tratado como XML inválido ou sucesso. A fixture cobre COMMIT enviado, abort no ACK e ACK incerto com fase possivelmente efetivada e próxima fase não iniciada. Não se promete exactly-once nem reconciliação física automática da incerteza. Nos catches hospitalar e médico, a classificação de ACK incerto é preservada também se o signal estiver abortado, antes de avaliar o cancelamento para falhas comuns.

## Execução, cancelamento e retomada

Drenagem direta possui budget padrão/teto de 120 segundos. Falhas na aquisição têm três tentativas por drenagem e esperas canceláveis de 250 e 500 ms. Cancelamento não consome tentativa terminal do documento: o reagendamento restitui a tentativa adquirida. Renovação usa relógio do banco e não revive lease vencido. Retomar não desfaz fases confirmadas nem resolve, por si só, ACK incerto.

Cada comparação por conta possui janela cooperativa de até 60 segundos, com renovação antes da consulta, antes e após o writer. Não há heartbeat por quantidade, timer de heartbeat, polling ou cron novo. Etapa que devolve depois da janela não deve presumir sucesso ou iniciar a seguinte.

O boot instala somente controller de lifecycle, sem consulta/claim/despacho. Shutdown aborta drenagens e despachos; close/SIGTERM/SIGINT não iniciam outros serviços. Despacho HTTP exige `XML_IMPORTACAO_HTTP_DISPATCH_ENABLED` exatamente `true` e segredo interno válido. Nada foi ativado. Configuração ausente, fetch falho ou HTTP não OK não iniciam fallback direto. Continuação depende de nova chamada autorizada, não de polling local.

No vault, a espera de DNS é cancelável; resolução/rejeição tardia é consumida e não inicia fetch posterior. Isso não cancela o lookup nativo do sistema operacional.

## Evidência e limites antes de ativação

Evidência offline da origem da continuação: **110/110 cenários de consumidores**, **36/36 cenários históricos da continuação** e **47/47 testes Vitest em 6 arquivos** (13 suites internas), todos com exit 0. Exec5 foi confirmado pelo JSON e log preservado, e as mesmas fixtures existentes foram reexecutadas na origem. Vitest recebeu `env -i`, `DATABASE_URL` vazio, chaves fictícias, guarda de rede e `--no-cache`. Não somar essas contagens à bateria geral de integração nem atribuí-las automaticamente ao agregado; as provas da integração são registradas no relatório externo correspondente.

A lacuna anterior de signal ausente nos três consumidores foi tratada neste recorte. Permanecem limites de aquisição/query/COMMIT/rollback nativos de `mysql2`, parser síncrono, lease durante etapas arbitrariamente lentas e confirmação física de ownership/locks/isolation no banco compatível. **Não declarar deadline universal de 120 s, zero efeito tardio universal ou atomicidade global.** Fencing cooperativo de código e banco sintético não equivalem a homologação SQL física ou multi-instância.

ACK incerto exige avaliação/reconciliação sob autorização própria antes de concluir estado físico ou repetir efeitos às cegas. Esquema/lock incompatível deve falhar fechado, jamais criar DDL ou cair para escrita sem proteção. Despacho permanece desativado por padrão; infraestrutura, banco real, ativação e gates gerais ficam fora desta entrega e sob responsabilidade do integrador/Sergio. Build, tsc, DOM, Docker e suíte geral não foram executados na origem desta continuação; a verificação de tipos autorizada do agregado é documentada externamente.
