# 0152 — Finalizações persistentes do upload de catálogo

## Estado e limites desta entrega

**Somente preparação e revisão**, sob a reserva da [Issue #34, comentário 7177017804](https://github.com/sergiohlsafatlejr-jpg/safatle-sistema/issues/34#issuecomment-7177017804), na branch `feat/catalogo-upload-persistente-0152`. A composição de trabalho parte de `10452a02`, reunindo #248/#249/#250. A 0151 já aplicada/liberada é referência histórica imutável, nunca candidata à reaplicação.

A confirmação de preparação da publicação conjunta não é autorização de banco, merge, push, deploy ou ativação. Não há aprovação humana da 0152 registrada por este documento, manifesto operacional, configuração de produção, credenciais, destino real ou supervisor publicado. Sergio continua sendo o único aprovador humano obrigatório. Revisão técnica automatizada não representa o aceite dele e não cria aprovador humano adicional.

Esta entrega cria apenas o executor, sua suíte offline e este documento. Não altera schema, SQL, journal, snapshots, 0150/0151, adapter ou serviços. Não executa gates nem instancia driver. Testes e demais verificações ficam a cargo do parent sob serialização/heavylock; a existência da suíte **não significa PASS**.

## Artefatos exatos e contrato físico

| Item | Valor |
|---|---|
| Tag | `0152_catalogo_upload_finalizacoes` |
| SQL gerada | `drizzle/0152_catalogo_upload_finalizacoes.sql` |
| SHA-256 da SQL completa | `f764ea41cbb18dec4edce814862a238744c9d5c782378de360cbea277aae7e34` |
| Marker / `when` | `1795647948689` |
| DDLs | **2**, na ordem gerada: `CREATE TABLE` e `CREATE INDEX` |
| SHA-256 da DDL 1, statement aparado | `bedf4a7c76dd3b5d483f66213e673c77dc5d99478654c8ff6bb32cb271cbd851` |
| SHA-256 da DDL 2, statement aparado | `314b7a67878032b9cd28764ea933139575eed3ea14c16036601d5cdfdf3ab37c` |
| Snapshot novo | `drizzle/meta/0152_snapshot.json` |
| SHA-256 do snapshot | `815e3e93c2408c5893e4d19fc4b9e536573735c404a97ef0a6d8d689d9a665d6` |
| Ledger pré / pós | **112 → 113**, prefixo de 112 linhas integralmente preservado |

A evidência da geração isolada é `generation-run2/INSPECAO-GERACAO.json` no diretório privado de relatórios. Foram usados bytes gerados por Drizzle, sem editar SQL ou snapshot. O executor apenas separa os dois statements no breakpoint e verifica seus hashes. A normalização de CRLF→LF segue o modelo 0151.

A nova tabela é `catalogo_upload_finalizacoes`, inicialmente vazia, com exatamente estas 15 colunas em ordem:

| Coluna | Tipo | Obrigatória / default |
|---|---|---|
| `session_id` | `varchar(48)` | NOT NULL |
| `user_id` | `int` | NOT NULL |
| `estabelecimento_id` | `int` | nullable |
| `manifest_hash` | `varchar(64)` | NOT NULL |
| `execution_id` | `varchar(48)` | NOT NULL |
| `metadata_json` | `text` | NOT NULL |
| `parts_json` | `text` | NOT NULL |
| `estado` | `enum('processando','terminal','incerto')` | NOT NULL, `'processando'` |
| `expires_at` | `bigint` | NOT NULL |
| `started_at` | `bigint` | NOT NULL |
| `finished_at` | `bigint` | nullable |
| `response_status` | `int` | nullable |
| `response_json` | `text` | nullable |
| `response_hash` | `varchar(64)` | nullable |
| `updated_at` | `bigint` | NOT NULL |

Os índices físicos exigidos são `PRIMARY(session_id)`, `uq_cuf_execution(execution_id)` UNIQUE e `idx_cuf_user_scope(user_id, estabelecimento_id)` não-único, sem prefixos e do tipo BTREE. Não há FK inbound/outbound, auto_increment ou `on update` na nova tabela. Nenhuma tabela existente é alterada. `expires_at` limita aquisição de trabalho, não autoriza apagar identidade/tombstone; o executor não faz `DELETE`, TTL, limpeza, DDL de inicialização de aplicação, migrador geral, `db:push`, compensação destrutiva ou retry.

## Ledger e baseline histórico não recapturável

O baseline pré-0152 exige exatamente 112 linhas: **105 legadas até 0144 + 7 tails 0145…0151**. O digest legado original da 0151 é mantido literalmente:

`ddba1fe00d43958df2e585b43887c52b495736cce7a508279518b9dcd9bbb452`

Não se calcula novo pin a partir do destino para contornar divergência. São preservados os hashes de SQL 0144…0151, timestamps e ordem de IDs dos tails, marcador 0144 e exatamente três hashes legados não-hexadecimais. Hash ou timestamp de 0152 pré-existente, colisão, tail divergente, layout diferente ou contagem incorreta bloqueiam a execução.

Depois de registrar o marker 0152, o ledger deve conter 113 linhas, com **as primeiras 112 iguais ao baseline em todos os campos e na mesma ordem**, seguidas de exatamente um marker 0152 com ID maior que todos os anteriores. O layout exigido continua `id bigint unsigned NOT NULL auto_increment`, `hash text NOT NULL`, `created_at bigint nullable`.

## API e fluxo restrito

O módulo `scripts/migrations/0152-catalogo-upload-finalizacoes-restrita.mjs` tem import inerte: não lê arquivos, Git, ambiente, credenciais, manifeste, nem executa CLI, conexão ou SQL. Não importa mysql2; o driver só pode ser injetado explicitamente por um integrador futuro autorizado.

| Interface | Função e bloqueios |
|---|---|
| `loadRestricted0152Attestation({ root? })` | Faz leitura local explícita, exige Git limpo e arquivos iguais ao HEAD, pins estritos, journal e cadeia de snapshots. Retorna falha sanitizada, nunca fallback. |
| `reviewRestricted0152({ root? })` | Somente revisão local, sem banco ou manifesto; retorna `productionAuthorized: false`. Não emite token de aplicação. |
| `assert0152LedgerBaseline(ledger)` | Validação pura do baseline fixo de 112 linhas. |
| `assert0152CommittedLedger(baseline, observed)` | Validação pura de 113 linhas e prefixo integralmente imutável. |
| `preflightRestricted0152(options)` | Exige contexto externo completo e específico 0152, antes de conectar; valida TLS e duas sessões independentes. Emite token opaco single-use em WeakMap. |
| `applyRestricted0152({ ...options, preflight })` | Consome token uma vez; exige mesmo contexto, claim externo persistente e checkpoints frescos; executa somente as duas DDLs pinadas e um marker. |
| `createInjectedMysql2TlsFactory({ mysql, connectionOptions })` | Valida configuração injetada; construí-la não cria conexão. Exige porta explícita, CA, verificação de identidade e `rejectUnauthorized`; veda stream custom, debug e multipleStatements. |

`options` exige `createConnection`, `canonicalTarget`, `readIssueApprovalManifest`, `supervisor`, `runId` e, opcionalmente, `root`. O alvo canônico inclui referência, host, **porta**, databaseName, TiDB/version, fingerprint SHA-256 e PEM do certificado. Certificado deve ser válido e casar com hostname/fingerprint. O adapter exige métodos `query`, `execute`, `getIdentity`, `close`, `beginTransaction`, `commit`, `rollback`; identidade e objetos TLS/sessão são conferidos em toda inspeção. Sessão, objeto de conexão ou objeto TLS reutilizados são recusados.

O manifesto futuro precisa vincular Sergio, Issue34, revisão exata, hashes de todos os arquivos atestados, SQL exata, alvo e contrato físico. Precisa trazer autorização `applyRestricted0152` / `only0152: true`, operador delegado, reserva exclusiva **`preparationOnly: false`** explicitamente atualizada, revisão e tag 0152; prova durável de backup/restauração/homologação ou exceção expressa própria da 0152 sem herança; janela exclusiva de até 300.000 ms aprovada por Sergio. **A reserva atual PREP/REVISÃO (`preparationOnly: true`) é recusada antes da primeira conexão.** Nenhum desses documentos é criado por este pacote.

O preflight exige ausência da tabela nova, colunas/índices/FKs indevidos, layout e baseline ledger fixos, além do contrato físico da 0151 já aplicada em `bases_mat_med` (12 colunas) e `contrato_regras_auditoria` (32 colunas) e contagens independentes coincidentes. A ordem física das nove colunas acrescentadas por ALTER na 0151 é preservada; não é confundida com a ordem da declaração TypeScript no snapshot.

Após as duas DDLs, uma sessão independente e o writer devem provar os 15 campos, índices, ausência de FKs, tabela nova vazia e predecessores/contagens imutáveis. Somente depois começa `BEGIN PESSIMISTIC`, com conferência do ledger sob `FOR UPDATE`, nova prova independente e checkpoint antes do INSERT. Há checkpoint final separado imediatamente antes do COMMIT, seguido de validação física e ledger em outra sessão independente.

## Supervisor externo: boundary confiada, sem fallback

O contrato exige o mesmo objeto `options.supervisor` e métodos `review(request)`, `claimOnce(request)`, `finalAuthorityFresh(request)` desde o preflight até a aplicação. Não existe implementação/configuração operacional publicada nesta entrega. Um futuro supervisor aprovado deve validar a fonte original do aceite de Sergio e o estado fresco da Issue34 e vincular revisão, manifesto, alvo, execução e evidências; **um hash local ou resposta sintética não autentica Sergio**. O executor confia explicitamente nessa boundary injetada e apenas valida os vínculos e a frescura das respostas. Não há aprovação criptográfica independente nem supervisão externa demonstrada por testes offline.

Cada request contém tag, runId, revisão, SQL e fileSha256, alvo, hash canônico do manifesto, referência da reserva, checkpoint, nonce aleatório e requestedAt. Respostas de `review`/`finalAuthorityFresh` exigem `decision: 'continue'`, hash canônico do request, nonce/runId/manifestSha256/reservationReference coerentes, referência da fonte, capturedAt/expiresAt e taskReadAt/issueReadAt posteriores ao pedido. Validade máxima: 30 segundos, limitada à janela do manifesto. `false`, null, timeout/rejeição, nonce errado, fonte antiga ou decisão divergente param sem consultar autoridade anterior ou fabricar resposta positiva.

`claimOnce` recebe ainda `physicalTarget = { host, port, databaseName }` e `claimKey = SHA256(JSON canônico de physicalTarget)`. Referência, certificado, revisão, runId ou metadados não entram na chave e não podem reabrir o alvo físico. Deve consumir claims do alvo e run persistentes entre processos (`O_EXCL` + fsync ou equivalente), sem remoção/TTL mesmo se houver falha parcial. A resposta deve provar `consumed/durable/noRetry/noTtl: true`, claimKey/runId/hash do request e referência coerentes. O executor mantém também tombstone de tentativa no processo; **não substitui a persistência do supervisor**. Não há fábrica local permissiva ou liberação automática de claim.

## Incerteza e parada

Resultados sanitizados distinguem DDL tentada (`ddlCount`) de contrato físico comprovado (`ddlVerifiedCount`). Não expõem alvo, SQL recebido, credenciais ou diagnóstico do driver. `noRetry: true` e `retryAllowed: false` são fixos. ACK de DDL sem prova física ou erro depois de efeito deixa incerteza e impede marker. Falha antes de tentar COMMIT pode tentar rollback apenas da transação do marker; não desfaz DDL. COMMIT enviado/ACK perdido ou prova pós-COMMIT divergente mantém `journalOutcomeUncertain: true`, sem rollback compensatório, reexecução ou nova tentativa automática. Reconciliação futura exige procedimento e autorização específicos.

Callbacks injetados que nunca resolvem são uma dependência explícita do integrador: o supervisor/adapter operacional futuro precisa impor prazo e cancelamento/isolamento a cada operação. O núcleo não declara execução temporalmente limitada nem usa corrida global que permita comando tardio seguido de retry. A preparação offline não comprova homologação TiDB, backup, recuperação, TLS real ou aplicação de produção.

## Pins e pendências do HEAD final

Os pins estritos de artefatos no executor0152 abrangem SQL0144…0152, snapshots0149…0152, journal atual, schema.ts, schema-catalogo-tiss.ts, schema-catalogo-upload.ts e executor/teste/documento históricos0151. Alterar qualquer um exige nova revisão; **nenhum pin da0151 foi editado**. Seus pins pré0152 fazem `loadRestricted0151Attestation()` recusar corretamente a árvore nova.

Os pins de revisão abaixo não congelam bytes transitórios dos agentes. São capturados exclusivamente por comparação filesystem ↔ **HEAD final limpo**, incorporados a `fileSha256`, vinculados ao manifesto futuro, e imutáveis dentro do processo:

- Os três arquivos novos deste pacote.
- `server/catalogoMatMedUploadFinalizacaoDb.ts`.
- `server/catalogoMatMedUploadFinalizacao.ts`.
- `server/catalogoMatMedUpload.ts`.
- `server/catalogoBrasindiceSimproService.ts`.
- `server/PR249F04.persistenciaFinalizacao.test.ts`.
- `server/PR249F04.resultadoTransacional.test.ts`.
- `server/PR249F04.test.ts`.
- `server/catalogoMatMedUploadChunks.test.ts`.

Os dois novos arquivos `.mjs` são ignorados pela regra `*.mjs` atual do repositório. Não foi alterado `.gitignore` nem feito staging. Na futura revisão autorizada, o parent precisa incluí-los explicitamente no Git; sem inclusão no HEAD, a attestation recusa `git show` e nunca aceita arquivos apenas presentes no filesystem.

Enquanto a composição está suja/uncommitted, attestation/review reais devem recusar; isso é bloqueio intencional, não algo a contornar. O HEAD de origem 10452a02 não pode ser apresentado como revisão final desses novos arquivos.

## Suíte offline a executar serialmente pelo parent

```bash
node --test tests/scripts/0152-catalogo-upload-finalizacoes-restrita.test.mjs
```

A suíte chama a API real, usa mocks apenas de filesystem/Git/ledger/adapter/supervisor, preserva hash real dos artefatos e remapeia unicamente a fixture sintética de 105 linhas para o digest histórico. Isso testa política, não atesta conteúdo real do banco. Não importa mysql2 nem instancia driver/socket. Cobre import inerte; SQL2DDL e pins; negativa da0151 naárvore0152; revisão local; PREP atual negada; manifesto/revisão/janela/backup específicos; 112→113/prefixo112; layout/tails/marker; TLS/sessões independentes; callbacks e contexto single-use; supervisor fresh/false sem fallback; claim físico e falha parcial noRetry; contrato15cols/defaults/PK/UNIQUE/index/FKs/contagens; DDL parcial/ACK perdido; revogação/expiração; lock/INSERT; COMMITACK perdido e divergência pósCOMMIT.

Não reexecutar os positivos0151 nesta árvore nova: foram escritos para journal/schema históricos e sua recusa é correta. Evidências históricas0151 não autorizam reaplicação. Demais gates, revisão do HEAD final, homologação, aceite futuro de Sergio e eventual procedimento de produção permanecem pendentes e fora desta autorização de preparação.
