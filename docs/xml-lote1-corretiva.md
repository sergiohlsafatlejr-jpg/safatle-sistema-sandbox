# XML Lote 1 — contrato da corretiva local

Base: `e3c964d6d5bb3d85e9170b6d7ccf8bd3beaaf3d5`. Esta mudança não autoriza ativação, importação, migração ou publicação.

## API de integração do comparador

`executarComparacaoESalvar(numeroConta, estabelecimentoId, opcoes)` mantém seus argumentos existentes e aceita opcionalmente `loteClaim: { id: number; claimToken: string }` e `signal: AbortSignal`. O worker XML transmite ambos. O claim exige escopo médico completo; o writer verifica token, estado, validade temporal e estabelecimento/convênio em `xml_importacao_lotes`, com `FOR UPDATE`, usando a própria transação das escritas de item, resumo e log. Revalida antes das mutações e antes de retornar o callback transacional. Perda de lease ou cancelamento causa rollback, não log de sucesso. Não foi criada tabela/DDL. As comparações de preço e ANS não foram alteradas; a integração com a corretiva Esteira deve preservar essas opções na função de persistência.

A análise somente leitura ocorre antes do lock. Seu cancelamento encerra a espera sem iniciar o writer; a consulta nativa pode continuar em background até devolver resultado, que não será persistido. A transação de escrita nunca é abandonada por um `Promise.race`: aguardamos sua conclusão/rollback antes de liberar a drenagem.

## Execução e retomada

Drenagem direta continua disponível com budget padrão/teto de 120 segundos. Falhas na aquisição têm três tentativas por drenagem, com esperas canceláveis de 250 e 500 ms. Cancelamento não consome tentativa terminal do documento: reagendamento reduz a tentativa adquirida e mantém o documento reenfileirável. Renovação usa relógio do banco e não revive lease vencido.

Cada conta tem janela cooperativa de até 60 segundos, com renovação antes da consulta, antes e após o writer. A janela inteira permanece limitada pelo signal da drenagem. Isso substitui o heartbeat por quantidade; não existe timer de heartbeat, polling ou cron novo. Conta mais lenta é interrompida/reagendada, não se presume sucesso sem lease. Operações de banco nativas não oferecem cancelamento de queries no contrato atual.

O boot instala apenas controller de lifecycle, sem timers ou consulta/claim/despacho. Shutdown aborta os sinais das drenagens ativas e despachos; o entrypoint associa shutdown ao fechamento do servidor e SIGTERM/SIGINT, sem iniciar outros serviços. Despacho HTTP exige `XML_IMPORTACAO_HTTP_DISPATCH_ENABLED` exatamente `true` e segredo interno válido. O código não define a variável, nem ativa jobs. Ausência de configuração, fetch falho ou HTTP não OK nunca inicia fallback direto. Continuação depende de nova chamada autorizada, não de polling local.

## Pendências obrigatórias antes de ativação

O worker verifica cancelamento nas fronteiras e após awaits, mas não é possível garantir rollback de efeitos que já estão dentro de `processarArquivoHospitalarDeLote`, materialização de Conta Convênio e indexação médica: esses três consumidores não aceitam signal e estão fora deste recorte editável. Seus fences preexistentes de ownership não substituem cancelamento transacional. Tampouco `mysql2` interrompe aquisição/query/commit/rollback pendentes apenas por receber um AbortSignal no worker. Não declarar deadline rígido ou zero efeito tardio universal do lote. Uma interrupção conserva fases já confirmadas; o lote não tem atomicidade global.

Para completar XML-03/XML-04/XML-05, requer-se autorização para propagar o contrato de cancelamento aos consumidores e suas transações existentes, incluindo parser e publicação hospitalar, e teste de concorrência/locks no banco isolado compatível. Não ativar o despacho automático enquanto isso não for provado. Ausência de esquema físico/lock transacional compatível deve falhar, nunca cair para escrita sem fence ou criar infraestrutura/DDL automaticamente.

No vault, a espera de DNS é cancelável e não depende da resolução terminar para devolver a interrupção. O lookup nativo já iniciado pode continuar internamente; sua resolução/rejeição tardia é consumida e nunca inicia fetch posterior. Isso não equivale a cancelar a operação DNS do sistema operacional.
