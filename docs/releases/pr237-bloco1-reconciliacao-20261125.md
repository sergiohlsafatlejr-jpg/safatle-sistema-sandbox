# Produto237/242 — reconciliação local com Bloco1

## Revisões e escopo

Preparação na branch própria `fix/pr237-reconciliacao-bloco1-20261125`, a partir do produto `c2dc6505f043b47ccc8952799f9dbf4ed7e2da59` / tree `1f9061047c08e9019c8a9472642e814248942747`. Merge local explícito da main `260f345a62a62f75eaf046e0c11db24d1bf5a308` / tree `392e0849309c89a6685e5c58b10d0bbbee5943bb`. Nenhuma atualização das PRs #237/#242, merge oficial ou push.

O merge textual foi automático. Foram preservados o XML231, o Demonstrativo235, a internação232 e as adjacências233/234/236, assim como as corretivas produto237 R1–R7 e B1/B2. Apenas os novos handlers de internação precisaram de alinhamento material com essas corretivas. Nenhum scheduler, flag, integração externa ou procedimento operacional0150 foi acrescentado.

## Integração material

As contraprovas `INTEGRATION237` exercitam o router real com dados sintéticos e expectativas seguras. Antes da correção, devolver internação podia atribuir novamente conta ao faturista histórico removido; as importações XML podiam usar o preflight ativo e gravar após a leitura corrente indicar remoção; os novos handlers de convênio negavam acesso interno legítimo ao colaborador exclusivo da Central.

As rotas novas de internação agora usam o helper já existente de lock comum em `users`, seguido da leitura latest `PERFIL ... FOR UPDATE` na mesma TX. A devolução pré-valida integralmente todos os destinatários históricos, sob lock comum, antes da primeira escrita. As validações de convênio dos handlers internos recebem o opt-in restrito `permitirSomenteEsteira`, sem alterar o default deny do Portal ou permitir exclusão/gestão hospitalar.

A promoção de Demonstrativo permanece uma operação do Portal: guard de edição no wrapper e dentro da TX, todos os convênios pré-autorizados, locks/CAS/readback e exclusividade `somenteEsteira` negada por padrão. Não foi propagado opt-in da internação a essa rota.

O controle positivo novo de XML foi ajustado para bytes inéditos, não para repetir o XML já confirmado da fixture de envio: o bloqueio de retry por hash/lote permaneceu intacto. Nenhuma asserção antiga de segurança ou falha legada foi relaxada.

## QA e leitura dos resultados

As evidências completas externas ficam em `/home/ubuntu/reports/prs-abertas-20261125-0016/produto237`: `PARECER.md`, `result.json`, atestação, arquivos da união, contagem por arquivo/fullName/ocorrência, logs brutos e códigos de saída. A QA usa archives de Git RO, ambiente allowlist com URLs de banco vazias antes de imports, guard herdado, namespace sem rede externa, dependências RO, HOME/envDir/cache/TMP privados, worker1/heap4096 e flock compartilhado. Somente saídas, uploads e dist sintéticos próprios são graváveis. Nenhum entrypoint foi importado como servidor.

A bateria relevante é união deduplicada das listas produto237 e Bloco1. Replays531/B1/B2 e DOMs não se somam à contagem única. Falhas antigas e falhas de setup permanecem explicitamente nos logs; TypeScript é comparado por blocos completos, normalizando apenas posições e ordem de unions literais, sem exigir zero dívida legada. Build é produção offline e db:check verifica exclusivamente metadados, com URL fictícia e rede bloqueada.

## Imutáveis e governança

Todos os artefatos Drizzle e o helper0149 permanecem byte-idênticos ao pin produto. SQL0150 SHA256 `076f4ed2674f27706f9624a260ad8e373b21fe433976301ea3b5ba0038353ae8`, idx150/when1795544416742, permanece não aplicada. Não há geração de migração nem mudança de schema/snapshot/journal/SQL.

Reserva0150 `7141226321` e último parecer `7150845706` continuam SOMENTE preparação; nenhuma aplicação, liberação ou autoridade operacional é inferida. Proposta técnica não libera banco, produção ou merge. Sergio é o único aprovador humano obrigatório. Novo peer da revisão exata e aceite de Sergio continuam separados da QA do implementador.

Zero banco real, sequer SELECT/preflight, DDL/DML/marker, db:migrate geral/db:push, env/segredos reais, automação, restart/checkpoint/deploy, IA/RPA/transmissão reais. WebDev e produção checkpoint `ceee1a9e` intactos. Fakes não homologam TiDB físico, locks/isolamento/COMMIT/durabilidade, backup/restauro, desempenho ou múltiplas réplicas. Locks multiusuário podem gerar abortos por deadlock real, sem retry automático ou promessa de homologação física.
