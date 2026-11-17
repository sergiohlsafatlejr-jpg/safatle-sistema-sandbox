# XML Lote 1 — contrato da corretiva local

Base: `e3c964d6d5bb3d85e9170b6d7ccf8bd3beaaf3d5`. Esta mudança não autoriza ativação, importação, migração ou publicação.

## API de integração do comparador

`executarComparacaoESalvar(numeroConta, estabelecimentoId, opcoes)` mantém seus argumentos existentes e aceita opcionalmente `loteClaim: { id: number; claimToken: string }` e `signal: AbortSignal`. O worker XML transmite ambos. O claim exige escopo médico completo; o writer verifica token, estado, validade temporal e estabelecimento/convênio em `xml_importacao_lotes`, com `FOR UPDATE`, usando a própria transação das escritas de item, resumo e log. Revalida antes das mutações e antes de retornar o callback transacional. Perda de lease ou cancelamento **antes dessa fronteira** rejeita o callback e permite rollback; não há log de sucesso. Não foi criada tabela/DDL.

A integração local Esteira compôs os hunks de preço sem sobrescrever esse writer: preço contratado vigente zero gera divergência para cobrança positiva, inclusive abaixo das tolerâncias usuais, sem divisão por zero. A confirmação ANS e os demais contratos Esteira permanecem nas suas funções existentes. Testes sintéticos de ambos os consumidores e do writer composto não equivalem a homologação física.

O comparador recusa signal já abortado antes de adquirir banco e confere novamente após a aquisição. A análise somente leitura ocorre antes do lock. Seu cancelamento encerra a espera sem iniciar o writer; a consulta nativa pode continuar internamente até devolver resultado, que não será persistido. A transação de escrita nunca é abandonada por um `Promise.race`: aguardamos sua conclusão/rollback antes de liberar a drenagem.

## Fronteira de confirmação e ACK incerto

A última verificação de ownership dentro do callback é a fronteira controlada anterior ao COMMIT automático, não uma garantia de que o driver cancelará um COMMIT já enviado. Se a transação do comparador rejeitar **depois de o callback validado estar pronto**, retorna `LOTE_PUBLICACAO_ACK_INCERTO`. A classificação é conservadora: não comprova commit nem rollback físico. Erros anteriores mantêm a falha original e o contrato de rollback da transação.

O worker propaga ACK incerto por ambos os catches da análise de contas, não o converte em falha auxiliar e não finaliza nem reagenda o lote por esse caminho. A drenagem atual termina sem incrementar `processados`, sem liberar o claim e sem repetir o lote nessa mesma execução. Fases já confirmadas não são desfeitas. **Não existe quarentena durável nova:** o lease pode expirar e uma futura chamada direta autorizada pode reclamar o lote; verificar e reconciliar o estado físico antes dessa retomada, sem retry cego. Polling e despacho automático continuam desligados por padrão.

Se COMMIT retorna normalmente e o signal está abortado, a guarda posterior retorna cancelamento sem log de sucesso, embora as escritas dessa fase possam estar confirmadas. Nenhum caminho promete zero commit tardio físico.

## Execução e retomada

Drenagem direta continua disponível com budget padrão/teto de 120 segundos. Falhas na aquisição têm três tentativas por drenagem, com esperas canceláveis de 250 e 500 ms. Cancelamento não consome tentativa terminal do documento: reagendamento reduz a tentativa adquirida e mantém o documento reenfileirável. Renovação usa relógio do banco e não revive lease vencido.

Cada conta tem janela cooperativa de até 60 segundos, com renovação antes da consulta, antes e após o writer. A janela inteira permanece limitada pelo signal da drenagem. Isso substitui o heartbeat por quantidade; não existe timer de heartbeat, polling ou cron novo. Conta mais lenta é interrompida/reagendada, não se presume sucesso sem lease. Operações de banco nativas não oferecem cancelamento de queries no contrato atual.

O boot instala apenas controller de lifecycle, sem timers ou consulta/claim/despacho. Shutdown aborta os sinais das drenagens ativas e despachos; o entrypoint associa shutdown ao fechamento do servidor e SIGTERM/SIGINT, sem iniciar outros serviços. Despacho HTTP exige `XML_IMPORTACAO_HTTP_DISPATCH_ENABLED` exatamente `true` e segredo interno válido. O código não define a variável, nem ativa jobs. Ausência de configuração, fetch falho ou HTTP não OK nunca inicia fallback direto. Continuação depende de nova chamada autorizada, não de polling local.

## Pendências obrigatórias antes de ativação

Na árvore agregada, o worker verifica cancelamento nas fronteiras e após awaits, mas publicação hospitalar, materialização de Conta Convênio e indexação médica ainda não recebem o signal/deadline da drenagem nas suas transações. Seus fences preexistentes de ownership não substituem cancelamento transacional. A continuação XML entregue em 17/11 anunciou alterações locais desses consumidores, mas **não entregou commit adicional**: seu HEAD informado `002fc341019f32a72d780fa4f3c952f50f6de1ed` já estava integrado. Alterações não commitadas de outra worktree não foram recuperadas; os 110/110 testes externos dessa continuação não certificam esta árvore.

Para completar XML-03/XML-04/XML-05, entregar/revisar o commit local adicional de consumidores, documentação e provas finais, então integrar por objetos Git e repetir as provas sobre o agregado. O ajuste de ACK do comparador aqui documentado não substitui essa entrega. Não ativar despacho automático antes da avaliação e autorização próprias.

`mysql2` não interrompe aquisição/query/COMMIT/rollback pendentes apenas por receber AbortSignal no worker. Parser síncrono e event loop atrasado também limitam a entrega de timers. Não declarar deadline rígido de 120 segundos nem zero efeito tardio universal. Uma interrupção conserva fases já confirmadas; o lote não tem atomicidade global. Locks/isolamento/SQL/driver/COMMIT físicos exigem homologação em banco isolado compatível e autorização específica, sem criar infraestrutura/DDL automaticamente.

No vault, a espera de DNS é cancelável e não depende da resolução terminar para devolver a interrupção. O lookup nativo já iniciado pode continuar internamente; sua resolução/rejeição tardia é consumida e nunca inicia fetch posterior. Isso não equivale a cancelar a operação DNS do sistema operacional.
