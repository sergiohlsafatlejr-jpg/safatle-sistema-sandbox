# Painel TV público — Todos os Hospitais

Base: main `8661ddc8f974555e951c0516232778abdde64f3a`, após PR #199. Esta entrega amplia somente o link público da TV para o escopo consolidado **Todos os Hospitais**. Não muda banco, schema, migrações, segredos, dispatch, crons ou workers.

## Como gerar o link global

Com administrador autenticado e acesso à central SAFATLE:

1. Abrir a Esteira e manter o filtro dos Relatórios em **Todos os Hospitais**, na competência desejada.
2. Abrir **Modo Painel TV**.
3. Clicar em **Link TV sem login** — agora habilitado também no escopo Todos.
4. Conferir o aviso de compartilhamento dos indicadores consolidados e clicar em **Gerar link TV**.
5. Copiar o link e abrir no navegador da televisão, sem login.

O link é uma capacidade de acesso: qualquer pessoa que o possuir poderá ver os indicadores agregados daquele escopo e competência. Não publicar o link completo em Issues, PRs, capturas ou logs. Validade: 30 dias; atualização automática: a cada 30 segundos após a consulta, com cancelamento/deadline/expiração preservados.

Selecionar um hospital continua gerando um link individual. Links individuais v1 já emitidos não são convertidos nem ampliados para Todos. Para o escopo global, gerar um **novo link**.

## Escopo e proteção de dados

Todos significa os hospitais **ativos e autorizados atuais** do administrador emissor, excluindo o estabelecimento central como hospital de origem. O conjunto é derivado no servidor e reavaliado na emissão e em cada atualização da TV; não é uma lista arbitrária enviada pelo navegador nem um snapshot congelado de IDs.

Hospitais ativados/desativados podem entrar/sair dos totais durante a validade. Emissor removido/rebaixado, falha efetiva de autorização, conjunto vazio ou retorno de autorização inválido bloqueiam a próxima consulta. A política global existente concede acesso total ao papel admin: **remover somente uma ACL central/hospitalar mantendo esse papel não revoga o link**. Esta PR não altera essa política. Público não ganha acesso às rotas autenticadas, cadastros ou telas de estabelecimentos.

O painel sem login mostra apenas totais consolidados, produção, prazos, metas e seis setores. Não retorna cards/listas/nomes/IDs de estabelecimentos no escopo global, pacientes, contas individuais ou nomes da equipe. O cabeçalho é **Todos os Hospitais**. As métricas são do escopo inteiro, sem amostra ou filtro de convênio.

## Backend e compatibilidade

A emissão autenticada aceita uma união estrita:

```ts
{ escopo: "todos", competencia: "2026-11" }
// ou o contrato individual existente:
{ hospitalEstabelecimentoId: 20, competencia: "2026-11" }
```

Objeto ambíguo com os dois campos, IDs/listas/permissões arbitrários e campos extras são recusados. Todos usa token v2 com AES-256-GCM, envelope/domínio/AAD próprios; token individual v1 permanece compatível e preso ao hospital original. O JWT existente continua exigindo pelo menos 32 caracteres úteis, sem fallback ou mudança de segredo nesta PR.

O consumo continua somente POST com token no corpo, sem autenticação do espectador e sem atualização de sessão. Fragmento do link, bloqueio de diagnóstico/analytics na TV, no-store, no-referrer, noindex e erros públicos sanitizados permanecem intactos.

As consultas de contas e setores recebem lista finita validada em IN parametrizado e intervalo mensal. Nunca removem WHERE, não materializam contas e não fazem join com metas que possa duplicar valores. Metas específicas autorizadas e globais legadas de hospital NULL são somadas uma vez em consulta separada; o ID central não equivale a meta global. Não há deduplicação semântica de metas distintas persistidas.

## Validação e limites

Testes e prévia usam banco ausente, segredo sintético, rede externa bloqueada e dados fictícios. A prévia emprega componentes e CSS do produto com transporte interceptado; não é homologação física de MySQL/TiDB nem emissão de link real de produção.

Validação focada abrange todos/v1, esquema estrito, revogação, lista vazia/inválida, expansão/redução do conjunto, SQL/parametrização, metas sem multiplicação, whitelist, botão/diálogo real, troca de escopo, fechamento, expiração e clipboard/respostas tardias.

Permanecem limites previamente documentados: rate limit em memória por instância, leituras sequenciais sem novo snapshot transacional e ausência de revogação persistente individual de token. A autorização é reavaliada por consulta, não atomicamente durante os SELECTs; uma mudança durante um request pode só repercutir no próximo. Não há apagamento remoto imediato do DTO já exibido.

Trocar escopo/fechar descarta respostas e confirmações tardias da interface, mas não cancela uma escrita já iniciada no clipboard do navegador nem revoga um link anterior. Alterar JWT pode invalidar sessões e links; não fazer rotação automática para contornar configuração.

Merge e publicação desta nova revisão dependem de aceite específico de Sergio. Produção e WebDev foram preservados durante a preparação; publicação anterior da PR #199 não incorpora automaticamente esta ampliação.
