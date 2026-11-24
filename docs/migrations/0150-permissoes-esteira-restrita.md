# 0150 — preparação do executor restrito de permissões da Esteira

## Estado e limites

Preparação offline da PR237 (`2e6a45604407575162b681e790e9bd9dd25a23a0`), não aplicada, não aprovada para produção. Sergio é o único aprovador humano obrigatório. Reserva exclusiva de preparação: https://github.com/sergiohlsafatlejr-jpg/safatle-sistema/issues/34#issuecomment-7141226321. A reserva atual **não satisfaz** `preparationOnly: false` nem autorização de janela. Backup durável, recuperação/restauração e homologação permanecem pendentes. Exceções 0146/0147–0149 não se transferem.

Único arquivo SQL: `drizzle/0150_permissoes_escopo_esteira.sql`, SHA256 `076f4ed2674f27706f9624a260ad8e373b21fe433976301ea3b5ba0038353ae8`, idx150, when1795544416742. Único efeito: `ALTER TABLE permissoesEstabelecimento ADD somenteEsteira enum('sim','nao') DEFAULT 'nao' NOT NULL`. Não alterar SQL, schema, snapshot ou journal. Histórico conhecido: 110 linhas pós0149, divergente do migrador geral. Nunca usar db:migrate/db:push/reparo do ledger.

## Artefatos e importação

`scripts/migrations/0150-permissoes-esteira-restrita.mjs` não possui CLI, acesso ao ambiente ou execução por importação. Chamar sem contrato retorna falha fechada. Somente reutiliza os helpers inertes `assert0149CommittedLedger` e `createInjectedMysql2TlsFactory` do executor0149 integrado; nunca chama preflight/apply anteriores. Três arquivos novos bastam; nenhum helper novo externo é necessário. Os artefatos são preparados para versionamento em PR própria sobre a revisão de produto acima. O uso operacional exige revisão futura dos três arquivos, SHA Git aprovado e árvore limpa; commit ou atestação local não concedem autorização de execução. A leitura de colunas e índices usa ordem global por tabela/ordinal para evitar diferenças artificiais entre sessões.

## Contrato do wrapper futuro (não implementado nesta preparação)

Um delegado de Sergio deve fornecer driver e configuração TLS injetados, jamais descoberta via env ou URL. A factory exige CA, rejectUnauthorized=true, verifyIdentity=true, servername=host, sem stream customizado, debug ou multipleStatements. Verifica handshake autorizado, hostname/certificado real, pin SHA256 do certificado, identidade TiDB, versão/database/host e sessão em cada leitura/escrita. Conexões independentes têm objetos, sessões e contexto TLS exclusivos. Valores de identidade e credenciais não são emitidos nos resultados.

`readIssueApprovalManifest` deve obter evidência confiável independente da Issue34 (não eco dos parâmetros) e retornar contrato aprovado **para 0150**:

- `approvedBy: Sergio`, issue34, scope exclusivamente0150, `productRevision` exato acima; `gitRevision`, `approvalRevision`, `reviewRevision`, `procedureRevision` iguais à revisão futura atestada; referências de revisão/procedimento e todos `fileSha256` iguais à atestação.
- `canonicalTarget`: referência, host, databaseName, serverProduct=tidb, versão exata e certificateFingerprint. Entrada do executor inclui também certificatePem válido para hostname e data corrente.
- `physicalContract: { alteredTables: 1, addedColumns: 1, statements: 1, rowCountInvariant: true }`.
- `authorization`: approvedBy Sergio, referência/operator identificados, operation `applyRestricted0150`, only0150=true, productRevision e procedureRevision exatos.
- `reservation`: referência exclusiva acima, issue34, status `MIGRAÇÃO RESERVADA`, exclusive=true, preparationOnly=false, migrationTag exata, revision do procedimento e operator igual à autorização. Conversão de preparação para aplicação precisa aceite futuro específico, não presumido.
- `backupExceptionOrProof`: migrationTag0150, approvedBy Sergio, confirmed=true, confirmação e referência de risco. `kind: proof` exige durable/restorationVerified/homologationVerified=true e referências de backup, restauração, homologação, retenção e recoveryOwner. Alternativa `kind: exception` exige exceptionAuthorized=true e dispensa **específica0150** de backup/recovery/homologation, apresentada e autorizada futuramente. Não há dispensa atualmente.
- `window`: approvedBy Sergio, referência, exclusive=true, issuedAt/expiresAt inteiros, corrente e com duração máxima 300000ms. Não autoriza crons, dispatchXML, sincronização de permissões ou deploy.

## Ordem única, invariantes e parada

1. Atestar HEAD limpo e conteúdo comprometido dos artefatos + script/teste/doc; pins imutáveis inclusive helper0149, ancestralidade da revisão de produto, journal e cadeia de snapshots. Aprovação exata antes de abrir conexão.
2. Preflight em duas sessões independentes: layout ledger exato, todas as110 linhas (digest legado fixo + markers anteriores), ausência da coluna e de qualquer colisão hash/when0150. Colunas/índices completos da tabela alvo e de todas as tabelas alteradas147/148/149 compatíveis com snapshot149; FKs internas ou de entrada são comparadas integralmente ao snapshot149 (incluindo a FK de credenciais_portais para convenios); FK divergente é bloqueada, não ajustada. COUNT da tabela alvo em ambas sessões deve coincidir.
3. Token opaco single-use, janela e contrato rechecados, writer independente, catálogo/histórico/count idênticos ao preflight. Um único ALTER com bytes versionados, tentativa registrada antes do driver. Sem retry.
4. Prova independente pósDDL e no writer: tipo enum exato, default nao, NOT NULL, posição adicional final; todas as colunas/índices/FKs anteriores e catálogo predecessor preservados, COUNT invariável. ACK não é prova. Falha impede marker.
5. BEGIN PESSIMISTIC, ledger bloqueado/readback integral110, revalidação independente de estrutura/count, única INSERT parametrizada de marker, affectedRows=1, readback111 preservando integralmente110 anteriores. Revalidar contrato/identidade antes de COMMIT.
6. COMMIT único, pósCOMMIT em nova conexão independente: estrutura/count/ledger111. Resultado somente completo quando tudo verificado. COMMIT incerto **não** causa rollback ou retry. Antes de COMMIT, rollback do marker pode ser tentado; nunca desfaz ALTER. Toda falha encerra e fecha sessões. DDL já tentada impede outra no mesmo processo; reserva exclusiva deve garantir exclusão entre processos.

Não usar DROP/TRUNCATE/DELETE, reordenar DDL, restaurar automaticamente, aceitar coluna existente ou marker ambíguo como sucesso. COUNT pressupõe janela sem escrita concorrente na tabela alvo; se divergir, parar. Falhas/erros de driver são sanitizados, sem dados/segredos. Preservar resultado e evidência agregada para Sergio decidir recuperação específica. Não liberar reserva como aplicada sem conclusão real autorizada.

## Testes reproduzíveis offline

`node --test scripts/migrations/0150-permissoes-esteira-restrita.test.mjs` em ambiente allowlist com DATABASE_URL='' e APP_DATABASE_URL='', sem env real e sem rede externa (namespace isolado + guard). Fixtures sintéticas substituem Git e exclusivamente o digest conhecido de105 linhas legadas; isso está **somente no teste**, não é política injetável no executor. Testa import inerte, únicoALTER/markerTX/readback, gates negativos e incertezas. Não conecta banco, não é homologação/restauração TiDB. Um wrapper operacional e evidências reais continuam dependências de futura autorização.
