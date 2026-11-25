# Upload MAT/MED em blocos — finalização persistente (0152)

## Escopo e dependências

Esta etapa conclui o desenho F04 da corretiva da PR #249 e integra a composição com o Cadastro Global de Bases MAT/MED da PR #248. A PR #247 já publicada deve ser preservada. A 0151 já foi aplicada e liberada; não pode ser reaplicada. A 0152 permanece reservada exclusivamente para preparação/revisão na Issue #34, comentário 7177017804. Esta documentação não comprova testes executados nem autoriza banco, merge ou publicação.

A fonte é `drizzle/schema-catalogo-upload.ts`. O Drizzle gerou `0152_catalogo_upload_finalizacoes.sql`, marker `1795647948689`, SHA-256 bruto `f764ea41cbb18dec4edce814862a238744c9d5c782378de360cbea277aae7e34`. São dois DDL: criação da tabela `catalogo_upload_finalizacoes` e de seu índice composto. A tabela possui 15 colunas, PK de sessão, execução única e índice de ator/escopo; sem FK, bytes de arquivo, carga inicial ou alteração de tabelas anteriores. O journal foi somente acrescido pelo gerador. SQLs e snapshots anteriores permanecem imutáveis.

## Coordenação e atomicidade

O adapter é criado de forma lazy e utiliza o getter de banco efetivamente injetado na rota. A importação de módulos e a construção da rota não abrem conexão. `assertAvailable` verifica a leitura das colunas, mas não substitui a conferência física de constraints/índices nem a homologação TiDB.

A aquisição usa uma chave de sessão única, transação, bindings SQL, conferência de `affectedRows` e readback integral. Ator, escopo, manifesto e JSON de metadados/partes são imutáveis. Uma duplicata existente jamais é uma nova aquisição, nem mesmo com o mesmo token. Colisão, deadlock ou perda de confirmação não recebem retry automático. A garantia de idempotência é por sessão; não é deduplicação global de qualquer novo envio do mesmo arquivo.

Os importadores de arquivo e base64 propagam um callback exclusivamente do servidor. O resultado integral, seu hash e o estado terminal são persistidos pelo mesmo executor transacional de preços, readbacks e auditoria, antes do COMMIT. Falha no callback aborta a transação. Depois da importação, `concluir` somente confirma um terminal idêntico já gravado; não cria sucesso HTTP 200 em outra transação. O multipart existente permanece sem esse callback de sessão.

Os metadados duráveis permitem consultar resultado terminal depois do TTL, sem depender do arquivo/partes no storage. A rota exige autenticação, ownership e permissões atuais antes do replay. Erro na leitura persistente não vira ausência nem permite fallback ao storage. Expiração barra aquisição nova, nunca libera uma sessão em processamento/incerta.

## Limites e recuperação

Cada JSON de metadados, partes e resposta tem limite de 60.000 bytes UTF-8, compatível com TEXT. JSON que perderia informação na serialização é rejeitado. Os arquivos continuam no storage e as montagens usam temporários exclusivos com limpeza limitada à própria execução. Não há DDL em runtime, cron, limpeza por TTL ou remoção de tombstones.

`processando` ou `incerto` após falha/reinício não é retomado automaticamente. Deve haver reconciliação administrativa separada, verificando COMMIT/rollback e evidência da execução. Não reiniciar a importação nem criar outra sessão para contornar uma confirmação incerta. Um terminal confirmado não pode ser sobrescrito por `marcarIncerta`.

## Gates antes de produção

Exigir nova revisão exata com testes Linux, TypeScript comparado à baseline fresca, build, `db:check`, integridade de fontes/dependências e DOM F06. Os mocks F06 isolam as seções irmãs de Catálogo/Bases; não homologam o CRUD de Bases ou backend físico. Testes com SQL-aware mocks também não comprovam locking distribuído.

A homologação física sintética deve usar TiDB Community 8.5.3 com PD/TiKV reais em cluster novo, rede isolada e fixtures, incluindo concorrência, rollback atômico, replay, reinício e perda de ACK. Registrar explicitamente se a prova cobre apenas o adapter com writer sintético ou também o importador real.

A produção depende de condições próprias da 0152: backup/recuperação/restauração/homologação aplicáveis ou exceção específica aceita por Sergio, executor/delegação, janela e pacote exato. As autorizações consumidas da 0151 não se transferem. A publicação deve ser conjunta, somente após a liberação sequencial da 0152 e aceite da revisão final. Permanecem proibidos `db:migrate` geral, `db:push`, reaplicações e tratamento de dados/filas ou ativação de automações fora do escopo.
