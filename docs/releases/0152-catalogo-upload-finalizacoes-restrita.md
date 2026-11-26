# 0152 — Finalizações persistentes do upload de catálogo

## Estado e limites desta entrega

**Somente preparação e revisão**, sob a reserva da [Issue #34, comentário 7177017804](https://github.com/sergiohlsafatlejr-jpg/safatle-sistema/issues/34#issuecomment-7177017804), na branch `feat/catalogo-upload-persistente-0152`. A composição de trabalho parte de `10452a02`, reunindo #248/#249/#250. A 0151 já aplicada/liberada é referência histórica imutável, nunca candidata à reaplicação.

Esta preparação corretiva TLS P2 parte do HEAD limpo `ebe6ed52fd00b96d5b3fd10b992b379c68ee6b3b`, preservando a correção P1 e seus negativos de tempo/hash bruto. O achado preexistente era o descarte do fingerprint retornado por `peer()` em `execute`/`commit`. Foram preparados o pin nesses dois despachos e novos testes diretos da factory real com mysql/socket falsos. Estes bytes ficam uncommitted nesta preparação; resultados anteriores não os qualificam e não se declara PASS. Somente executor0152, teste0152 e este documento são alterados, sem SQL ou banco/produção.

A confirmação de preparação da publicação conjunta não é autorização de banco, merge, push, deploy ou ativação. Não há aprovação humana da 0152 registrada por este documento, manifesto operacional, configuração de produção, credenciais, destino real ou supervisor publicado. Sergio continua sendo o único aprovador humano obrigatório. Revisão técnica automatizada não representa o aceite dele e não cria aprovador humano adicional.

Esta entrega prepara apenas o executor (incluindo a factory TLS injetada nele), sua suíte offline e este documento. Não altera schema, SQL, journal, snapshots, 0150/0151, adapters ou serviços fora desse módulo restrito. A integração não executa gates nem instancia driver. Testes e demais verificações devem constar em evidências da revisão exata, sob serialização/heavylock; a existência da suíte **não significa PASS**.

## Artefatos exatos e contrato físico

| Item | Valor |
|---|---|
| Tag | `0152_catalogo_upload_finalizacoes` |
| SQL gerada | `drizzle/0152_catalogo_upload_finalizacoes.sql` |
| SHA-256 BRUTO dos bytes da SQL completa | `f764ea41cbb18dec4edce814862a238744c9d5c782378de360cbea277aae7e34` |
| Marker / `when` | `1795647948689` |
| DDLs | **2**, na ordem gerada: `CREATE TABLE` e `CREATE INDEX` |
| SHA-256 da DDL 1, statement aparado | `bedf4a7c76dd3b5d483f66213e673c77dc5d99478654c8ff6bb32cb271cbd851` |
| SHA-256 da DDL 2, statement aparado | `314b7a67878032b9cd28764ea933139575eed3ea14c16036601d5cdfdf3ab37c` |
| Snapshot novo | `drizzle/meta/0152_snapshot.json` |
| SHA-256 do snapshot | `815e3e93c2408c5893e4d19fc4b9e536573735c404a97ef0a6d8d689d9a665d6` |
| Ledger pré / pós | **112 → 113**, prefixo de 112 linhas integralmente preservado |

A evidência da geração isolada é `generation-run2/INSPECAO-GERACAO.json` no diretório privado de relatórios. Foram usados bytes gerados por Drizzle, sem editar SQL ou snapshot. A attestation0152 exige igualdade **byte-a-byte** filesystem ↔ HEAD e SHA-256 **BRUTO** para todos os artefatos estritos e de revisão. CRLF, newline extra/removido ou corrupção são divergência, mesmo que HEAD e filesystem coincidam na alteração de um artefato estritamente pinado. Somente depois do pin bruto exato há normalização CRLF→LF para parsing dos dois statements e seus hashes aparados. Não se normaliza antes de calcular `fileSha256`, não se altera nenhum byte da SQL ou pin e não se transporta a política antiga0151 para esta attestation.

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
| `loadRestricted0152Attestation({ root? })` | Faz leitura local explícita, exige Git limpo e bytes iguais ao HEAD, SHA-256 bruto/pins estritos, journal e cadeia de snapshots. Retorna falha sanitizada, nunca fallback. |
| `reviewRestricted0152({ root? })` | Somente revisão local, sem banco ou manifesto; retorna `productionAuthorized: false`. Não emite token de aplicação. |
| `assert0152LedgerBaseline(ledger)` | Validação pura do baseline fixo de 112 linhas. |
| `assert0152CommittedLedger(baseline, observed)` | Validação pura de 113 linhas e prefixo integralmente imutável. |
| `preflightRestricted0152(options)` | Exige contexto externo completo e específico 0152, antes de conectar; valida TLS e duas sessões independentes. Emite token opaco single-use em WeakMap. |
| `applyRestricted0152({ ...options, preflight })` | Consome token uma vez; exige mesmo contexto, claim externo persistente e checkpoints frescos; executa somente as duas DDLs pinadas e um marker. |
| `createInjectedMysql2TlsFactory({ mysql, connectionOptions })` | Valida configuração injetada; construí-la não cria conexão. Exige porta explícita, CA, verificação de identidade e `rejectUnauthorized`; veda stream custom, debug e multipleStatements. |

`options` exige `createConnection`, `canonicalTarget`, `readIssueApprovalManifest`, `supervisor`, `runId` e, opcionalmente, `root`. O alvo canônico inclui referência, host, **porta**, databaseName, TiDB/version, fingerprint SHA-256 e PEM do certificado. Certificado deve ser válido e casar com hostname/fingerprint. O adapter exige métodos `query`, `execute`, `getIdentity`, `close`, `beginTransaction`, `commit`, `rollback`; identidade e objetos TLS/sessão são conferidos em toda inspeção. Sessão, objeto de conexão ou objeto TLS reutilizados são recusados.

Nos despachos de mutação, o contrato injetado é `execute(sql, params, budget)` e `commit(budget)`. A correção TLS preparada neste mesmo módulo exige `peer() === fingerprint` (o pin capturado na criação da sessão) **antes** de `assertDispatchBudget(budget)` e da invocação de `raw.query`/`raw.commit`, **sem await entre pin, guarda e despacho**. Um certificado diferente, ainda que autorizado pelo socket e válido para o mesmo host, deve bloquear a mutação. A guarda reamostra o tempo depois do hash/TLS pin e dos hashes/vínculos do envelope, mantendo janela, limite de autoridade de 30s e validade do preflight. Isso não é wrapper de produção, deadline/cancelamento de rede ou supervisor operacional implementado. Adapters externos futuros não podem ignorar o argumento, obter autoridade substituta, aumentar o prazo ou enfileirar envio fora dele.

O manifesto futuro precisa vincular Sergio, Issue34, revisão exata, hashes de todos os arquivos atestados, SQL exata, alvo e contrato físico. Precisa trazer autorização `applyRestricted0152` / `only0152: true`, operador delegado, reserva exclusiva **`preparationOnly: false`** explicitamente atualizada, revisão e tag 0152; prova durável de backup/restauração/homologação ou exceção expressa própria da 0152 sem herança; janela exclusiva de até 300.000 ms aprovada por Sergio. **A reserva atual PREP/REVISÃO (`preparationOnly: true`) é recusada antes da primeira conexão.** Nenhum desses documentos é criado por este pacote.

O preflight exige ausência da tabela nova, colunas/índices/FKs indevidos, layout e baseline ledger fixos, além do contrato físico da 0151 já aplicada em `bases_mat_med` (12 colunas) e `contrato_regras_auditoria` (32 colunas) e contagens independentes coincidentes. A ordem física das nove colunas acrescentadas por ALTER na 0151 é preservada; não é confundida com a ordem da declaração TypeScript no snapshot.

Após as duas DDLs, uma sessão independente e o writer devem provar os 15 campos, índices, ausência de FKs, tabela nova vazia e predecessores/contagens imutáveis. Somente depois começa `BEGIN PESSIMISTIC`, com conferência do ledger sob `FOR UPDATE`, nova prova independente e checkpoint antes do INSERT. Há checkpoint final separado imediatamente antes do COMMIT, seguido de validação física e ledger em outra sessão independente.

### Correção P1: identidade → autoridade final → guarda síncrona → despacho

O achado auditor era real no núcleo preparado: `getIdentity()` consulta SQL e faz await; rodá-lo **depois** da autoridade final permitia vencer lease/janela antes do DDL/INSERT/COMMIT. Cada identidade final agora ocorre **antes** de `control(checkpoint)`. Os controles locais, TLS, janela, manifesto, pins e prova independente são mantidos; `control` devolve o envelope completo validado, em vez de descartar `expiresAt`.

Depois de retornar o último await de autoridade, o núcleo constrói e verifica um budget imutável. A guarda revalida os vínculos do envelope, nonce/fonte/leitura fresca, idade menor que 30.000 ms, janela e idade do preflight, e reamostra o relógio depois dos hashes. Não há await entre a última guarda e `writer.execute`/`writer.commit`; os contadores de tentativa só são marcados depois da guarda. A resposta que chega já expirada, ou vence antes dessa guarda, provoca **zero despacho correspondente**, parada noRetry e claim consumido. Um lease de 1 ms ainda válido só pode despachar se a guarda também o encontrar válido; não há renovação local ou fallback.

O risco de **DDL2** continua: a tabela pode já ter sido criada quando uma revogação, atraso, expiração ou falha bloqueia `CREATE INDEX`. Nesse caso não enviar DDL2 ou marker, não repetir DDL1, não compensar com DROP e manter o claim/tombstone. A preparação não oferece atomicidade entre as duas DDLs.

### Correção TLS P2 preparada: pin mantido no despacho final

O achado preexistente na factory era assimétrico: `getIdentity()` exigia o pin da sessão, mas `execute()` e `commit()` apenas chamavam `peer()` e descartavam seu retorno. Uma troca de certificado A por B entre identidade e despacho poderia continuar com hostname válido e hash diferente. Os dois métodos agora exigem a igualdade com o fingerprint inicial antes da guarda de orçamento. Não se altera `getIdentity`, a política de outros métodos, a janela, o limite de 30s, a reamostra final após os hashes, os claims ou `noRetry`.

Foram acrescentados, sem remover os testes existentes, casos que chamam diretamente `createInjectedMysql2TlsFactory` com mysql/socket falsos e certificados públicos sintéticos. Eles reutilizam **o mesmo objeto budget original** capturado por evento da DB mock na fixture positiva do núcleo; não fabricam autoridade nem clonam/reassinam o budget. O fake conta mutações na entrada de `raw.query`/`raw.commit`, sem guarda própria capaz de mascarar envio tardio. Estes testes estão **preparados e pendentes de execução**, não comprovam handshake/rede/driver reais, wrapper operacional ou supervisor durável.

## Supervisor externo: boundary confiada, sem fallback

O contrato exige o mesmo objeto `options.supervisor` e métodos `review(request)`, `claimOnce(request)`, `finalAuthorityFresh(request)` desde o preflight até a aplicação. Não existe implementação/configuração operacional publicada nesta entrega. Um futuro supervisor aprovado deve validar a fonte original do aceite de Sergio e o estado fresco da Issue34 e vincular revisão, manifesto, alvo, execução e evidências; **um hash local ou resposta sintética não autentica Sergio**. O executor confia explicitamente nessa boundary injetada e apenas valida os vínculos e a frescura das respostas. Não há aprovação criptográfica independente nem supervisão externa demonstrada por testes offline.

Cada request contém tag, runId, revisão, SQL e fileSha256, alvo, hash canônico do manifesto, referência da reserva, checkpoint, nonce aleatório e requestedAt. Respostas de `review`/`finalAuthorityFresh` exigem `decision: 'continue'`, hash canônico do request, nonce/runId/manifestSha256/reservationReference coerentes, referência da fonte, capturedAt/expiresAt e taskReadAt/issueReadAt posteriores ao pedido. Validade máxima: 30 segundos, limitada à janela do manifesto. `false`, null, timeout/rejeição, nonce errado, fonte antiga ou decisão divergente param sem consultar autoridade anterior ou fabricar resposta positiva.

`authority` preserva uma cópia profundamente congelada `{ kind: 'restricted-0152-authority-envelope-v1', request, response }`. Não é uma nova API pública de aprovação; é o envelope interno transmitido ao adapter dentro do budget:

```js
{
  kind: 'restricted-0152-dispatch-budget-v1',
  checkpoint, runId,
  authorityEnvelope: { kind: 'restricted-0152-authority-envelope-v1', request, response },
  preflightIssuedAt, preflightExpiresAt, // issuedAt + 300000
  windowIssuedAt, windowExpiresAt,
  deadlineAt, // min(response.expiresAt, capturedAt + 30000, windowExpiresAt, preflightExpiresAt)
}
```

Todos os limites são exclusivos (`now < deadlineAt`). O futuro wrapper/driver de deadline limitado deve receber **esse mesmo objeto/budget**, usar o prazo mínimo sem reset a cada camada, revalidá-lo imediatamente antes do envio real e impedir dispatch tardio após qualquer await interno/queue. Deve também impor prazo/cancelamento ou isolamento de operações pendentes sem permitir retry de resultado incerto. A existência deste envelope e das guardas no núcleo/factory não demonstra essas capacidades operacionais; wrapper e supervisor de produção **não estão implementados/publicados/verificados** neste pacote.

`claimOnce` recebe ainda `physicalTarget = { host, port, databaseName }` e `claimKey = SHA256(JSON canônico de physicalTarget)`. Referência, certificado, revisão, runId ou metadados não entram na chave e não podem reabrir o alvo físico. Deve consumir claims do alvo e run persistentes entre processos (`O_EXCL` + fsync ou equivalente), sem remoção/TTL mesmo se houver falha parcial. A resposta deve provar `consumed/durable/noRetry/noTtl: true`, claimKey/runId/hash do request e referência coerentes. O executor mantém também tombstone de tentativa no processo; **não substitui a persistência do supervisor**. Não há fábrica local permissiva ou liberação automática de claim.

## Incerteza e parada

Resultados sanitizados distinguem DDL tentada (`ddlCount`) de contrato físico comprovado (`ddlVerifiedCount`). Não expõem alvo, SQL recebido, credenciais ou diagnóstico do driver. `noRetry: true` e `retryAllowed: false` são fixos. ACK de DDL sem prova física ou erro depois de efeito deixa incerteza e impede marker. Falha antes de tentar COMMIT pode tentar rollback apenas da transação do marker; não desfaz DDL. COMMIT enviado/ACK perdido ou prova pós-COMMIT divergente mantém `journalOutcomeUncertain: true`, sem rollback compensatório, reexecução ou nova tentativa automática. Reconciliação futura exige procedimento e autorização específicos.

Callbacks injetados que nunca resolvem são uma dependência explícita do integrador: o supervisor/adapter operacional futuro precisa impor prazo e cancelamento/isolamento a cada operação, vinculado ao mesmo budget final de mutação quando aplicável. Se um callback de autoridade resolver tarde, o núcleo recusa o envelope vencido antes de despachar. O núcleo não declara execução temporalmente limitada nem usa corrida global que permita comando tardio seguido de retry. A preparação offline não comprova homologação TiDB, backup, recuperação, TLS real ou aplicação de produção.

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

Os dois arquivos `.mjs` já estão tracked no HEAD base `ebe6ed52fd00b96d5b3fd10b992b379c68ee6b3b` do clone, apesar do ignore global. Não foi alterado o ignore; eventual congelamento futuro deve incluir explicitamente ambos os arquivos tracked. Sem inclusão de qualquer artefato no HEAD final, a attestation recusa `git show` e nunca aceita arquivos apenas presentes no filesystem.

Em qualquer árvore suja/uncommitted, attestation/review reais devem recusar; isso é bloqueio intencional, não algo a contornar. O HEAD base `ebe6ed52fd00b96d5b3fd10b992b379c68ee6b3b` não pode ser apresentado como revisão final destes bytes corrigidos. Não houve commit/push, testes/gates, driver real, DB, browser ou rede nesta preparação; apenas geração offline do certificado público sintético B, cuja chave foi descartada.

## Suíte offline a executar serialmente pelo parent

```bash
node --test tests/scripts/0152-catalogo-upload-finalizacoes-restrita.test.mjs
```

A suíte chama a API real, usa mocks de filesystem/Git/ledger/adapter/supervisor e mysql/socket falsos nos novos casos diretos da factory TLS real, preserva hash real dos artefatos e remapeia unicamente a fixture sintética de 105 linhas para o digest histórico. Isso testa política, não atesta conteúdo real do banco. Não importa mysql2 nem instancia driver/socket reais. Cobre import inerte; SQL2DDL e pins; negativa da0151 naárvore0152; revisão local; PREP atual negada; manifesto/revisão/janela/backup específicos; 112→113/prefixo112; layout/tails/marker; TLS/sessões independentes; callbacks e contexto single-use; supervisor fresh/false sem fallback; claim físico e falha parcial noRetry; contrato15cols/defaults/PK/UNIQUE/index/FKs/contagens; DDL parcial/ACK perdido; revogação/expiração; lock/INSERT; COMMITACK perdido e divergência pósCOMMIT.

Os **19 testes originais são preservados**, com hashes de fixtures alterados para bytes brutos. Foram preparados novos casos determinísticos para as quatro mutações DDL1/DDL2/INSERT/COMMIT: identidade final assíncrona que termina na expiração da janela; resposta de autoridade que resolve em `expiresAt`; lease nearExpiry de 1 ms válido na validação da resposta mas expirado antes do despacho; e positivo de orçamento ainda válido sem nova identidade após autoridade. Os negativos verificam zero chamada de mutação ao adapter (contada antes da validação do mock, sem mascarar dispatch tardio), zero envio correspondente, ausência de COMMIT, prefixo112, claim consumido e não reutilização. Também há limite preflight/janela de 300s e negativos CRLF/newline extra/newline removido/corrupção da SQL, simulando filesystem divergente ou HEAD igualmente alterado, sempre antes da conexão. CRLF de schema/snapshot/arquivo de revisão também é recusado. **Todos estão PREPARADOS, não executados e sem declaração de PASS.**

Para cada mutação há ainda negativo que mantém válidas as amostras da resposta e do início da guarda, mas atinge `expiresAt` na reamostra após os hashes da validação síncrona. Esse caso exige que a última verificação temporal não reutilize a amostra anterior e bloqueie a chamada ao adapter.

Os **28 novos casos diretos da factory** (sete para cada DDL1/DDL2/INSERT/COMMIT) foram apenas acrescentados após todos os P1/raw-SHA existentes. Cobrem orçamento ausente/inválido e expirado; obtenção do peer ou SHA real do certificado consumindo o último 1ms; hash real dos vínculos vencendo após a amostra inicial e exigindo reamostra antes do raw; positivo de budget 1ms ainda válido com microtask que venceria o prazo se houvesse await entre pin/guarda/raw; e troca A→B, ambos válidos para o mesmo host e com hashes diferentes, depois de identidade e antes de despacho. Os negativos exigem zero `raw.query` de mutação/`raw.commit`; o positivo conta o raw antes do deadline. Os budgets são os originais capturados nos eventos da DB mock, e todo o tempo é determinístico sem sleep/rede. **Execução desses casos e nova revisão dos bytes corrigidos permanecem pendentes; nenhuma conclusão PASS é registrada. Wrapper/deadline/cancelamento e supervisor de produção também continuam pendentes, sem implementação/publicação/verificação neste escopo.**

Não reexecutar os positivos0151 nesta árvore nova: foram escritos para journal/schema históricos e sua recusa é correta. Evidências históricas0151 não autorizam reaplicação. Demais gates, revisão do HEAD final, homologação, aceite futuro de Sergio e eventual procedimento de produção permanecem pendentes e fora desta autorização de preparação.
