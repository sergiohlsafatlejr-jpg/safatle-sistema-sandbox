# PR237 — refinamento B1/B2 de 24/11/2026

Base deste refinamento: `06281d1513a7c8c0d707e5fd619e1549e05cbeaa`, já contendo a main fixada `5bd5dde0de67ebbe1d59f9b626b42e33410cd93b`. Escopo: os dois bloqueadores concretos da revisão independente, adjacentes a R1/R2/R3/R4. Não altera schema, Drizzle, SQL0150, journal, snapshots, helper0149, executor238 ou funcionalidades externas.

## B1 — atribuição e remoção

`assumirConta` e `atribuirResponsavelConta` passam a executar em transação obrigatória, adquirindo a linha estável do destinatário em `users FOR UPDATE` antes das contas. Validam o PERFIL mais recente por locking read e revalidam após o await do nome, antes de qualquer write. A atribuição usa o CAS/readback integral já existente para transições. Nome, responsável, status, autoria e histórico continuam preservados em uso legítimo.

Os writers equivalentes de cadastro (manual e bancário), transição com destino explícito ou retorno ao faturista histórico e devolução SADT participam do lock/revalidação do destinatário. Autoatribuição nas importações XML adquire o lock do operador e guarda corrente dentro da transação; ausência legada comprovada do operador mantém a política existente, enquanto perfil removido nunca autoriza write. Destinatário explicitamente escolhido continua exigindo inclusão legítima em PERFIL; histórico de faturista não ressuscita acesso.

Se atribuição vencer, a remoção observa e devolve a conta; se remoção vencer, atribuição deve negar. O teste copiado do peer mantém seu interleaving adversarial e expectativa segura, inclusive com fixture que não emula locks físicos: o recheck nega a atribuição após a remoção. Teste complementar em memória serializa as transações e comprova ambas as ordens. Não se apresenta isso como homologação de isolamento/locking físico TiDB/MySQL.

## B2 — sincronização integral

`liberarAcessoEquipeRecepcao` executa uma única transação local. Percorre os candidatos em ordem de ID, mantém locks comuns, relê latest corrente, planeja e autoriza todos os hospitais selecionados e grants removíveis de todos os membros antes da primeira write. Só depois grava Central/grants. Snapshot antigo não exclui silenciosamente um candidato ativo corrente. Perfil removido ou corrupto não ganha fallback histórico. Não há redefinição da operação como parcial.

As regressões comprovam zero writes e zero commits no pedido misto hospital20 autorizado/hospital31 negado; sucesso multiusuário autorizado em um commit; rejeição por grant removível fora do escopo; latest removida e snapshot antigo; COMMIT incerto propagado sem repetição automática.

## Fixtures, gates e aceite

Expectativas de comportamento seguro e as cinco falhas legadas não foram relaxadas. Fixtures existentes ganharam transação, fluent locking reads, filtros por usuário corrente, affectedRows e readback coerentes; asserções de contagem de queries distinguem o novo lock. O detector de writes identifica comandos no início do SQL, não a palavra UPDATE de um SELECT FOR UPDATE. A fixture SADT distingue perfil do operador Limpeza e destinatário Faturamento, em vez de atribuir o mesmo perfil a ambos.

Os gates finais e identidades exatas estão no parecer externo de refinamento: bateria deduplicada, DOM real, build offline, db:check fictício, tipos comparados por diagnósticos completos, guard e atestação de bytes/SHA/tree. TypeScript e falhas legadas permanecem explicitamente vermelhos quando observados; não constituem aprovação verde.

A revisão independente anterior bloqueou a SHA base; **não aprova automaticamente a nova SHA**. Esta entrega é proposta para nova revisão independente pelo parent/integrador/executor, não aceite humano de Sergio, merge, push, produção ou pin atualizado do executor238. Homologação física, backup/restauração, migração real e autorização operacional permanecem fora da autorização desta tarefa.
