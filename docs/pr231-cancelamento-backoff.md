# PR #231 — cancelamento durante backoff de aquisição

Esta corretiva é limitada ao R1/P3: o cancelamento observado durante o delay de uma falha transitória de claim deve retornar `estado: interrompido`, `categoria: LOTE_PROCESSAMENTO_CANCELADO`, zero processados e `pendenteContinuacao: false`. A falha transitória anterior não pode prevalecer como diagnóstico de um abort posterior. Nenhum novo claim, writer, leitura de vault, fetch ou continuação automática pode ocorrer depois desse abort.

O sinal combinado continua abrangendo caller, prazo da drenagem e encerramento do worker. O timer de backoff continua limitado, cancelável e sem agendamento persistente. Avisos concorrentes independentes, restritos ou globais explicitamente solicitados, permanecem voláteis; um drain cancelado não os consome nem despacha. Uma nova drenagem válida pode liberá-los, preservando o escopo original. Shutdown mantém a limpeza e bloqueio de despacho existentes. Não se adiciona cron, polling de worker, fallback ou ativação de flag.

As regressões reproduzíveis estão em `server/xmlImportacaoLoteRetomada.test.ts`, identificadas por `R1 backoff`. Exercitam o worker real e pool/transportes inteiramente sintéticos, incluindo os delays de 250 e 500ms, caller, shutdown, prazo e aviso concorrente restrito/global. Mantêm expectativas seguras antes e depois da correção; com opt-in sintético explicitamente ligado, a ausência de fetch não depende de desativação de flag.

## Propriedades preservadas

- Despacho HTTP apenas com `XML_IMPORTACAO_HTTP_DISPATCH_ENABLED === "true"` literal.
- Retomada autorizada conserva estabelecimento/lote, sem ampliar A para B nem converter escopo restrito em global.
- Claim TX/CAS, barreira durável e fencing continuam intactos. Nenhuma SQL, migração, schema, snapshot ou journal é alterado.
- Registro de worker local vivo e token, mapper público e polling da tela `Arquivos` permanecem os mesmos. ACK incerto, lease expirado e barreira não confirmada continuam conservadores.

## Limite remoto de 300 segundos

O lease de outro processo tem reserva de **300s**. O serviço infere atividade remota por esse lease; não verifica instantaneamente se o owner remoto está vivo. Um owner parado com lease ainda válido pode aparecer como `processamento_em_andamento`, mantendo polling, até expirar. Depois da expiração requer reconciliação; barreiras de fase inconclusiva/ACK incerto não reabrem claim nem autorizam publicação. O registro local permite distinguir vida no mesmo processo, mas não constitui lease distribuído autoritativo nem monitoramento remoto.

Validação sintética/offline não homologa banco físico/TiDB, locks ou COMMIT reais, queda de processo, réplicas, carga, storage ou autenticação reais. Dívida TypeScript é comparada à baseline, não declarada verde. Esta corretiva individual não substitui main ou valida composição de outras PRs. Review técnico e aceite humano de Sergio continuam separados; nenhuma ativação, produção, push ou merge oficial é autorizada por este documento.
