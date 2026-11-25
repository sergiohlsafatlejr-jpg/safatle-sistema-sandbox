# PR237 — corretivas de equipe e acesso da Esteira

Esta entrega local corrige os residuais R1–R7. Não autoriza merge, migração, produção ou execução da SQL0150. Sergio continua sendo o aprovador humano obrigatório.

## Semântica

A inclusão explícita passa exclusivamente por `salvarPerfilColaborador`: grava revisão ativa auditada e sincroniza permissões na mesma transação. Permissão hospitalar legada sem PERFIL não comprova participação na equipe e não permite atribuir uma conta ao destinatário.

Inclusão, remoção e sincronização bloqueiam a mesma linha estável em `users` antes de ler/gravar o perfil. A sincronização faz uma locking read da última revisão **dentro** da transação: revisão removida/corrompida não autoriza grants e não consulta histórico para recuperar uma revisão antiga. A listagem externa só escolhe candidatos, nunca autoriza a write.

A remoção lê todas as contas ativas atribuídas e todos os vínculos num plano sob lock, independente do escopo filtrado da listagem. Autoriza cada hospital que será alterado antes da primeira write, e então aplica CAS/affectedRows/readback existentes. Vínculos são excluídos por identidade, usuário, hospital e origem `somenteEsteira=sim`, não por DELETE global. Até 10.000 contas e vínculos são processados integralmente; 10.001 detecta overflow e aborta antes de qualquer write. A opção de não devolver contas é válida apenas quando não existem atribuições ativas. Não se confirma perfil removido deixando essas contas órfãs.

O salvamento e a sincronização também planejam/autorizaram os hospitais selecionados e vínculos somente-Esteira que seriam removidos antes de gravar PERFIL. Uma restrição do gestor não legitima limpar hospitais fora de sua autoridade.

Vínculos diretos hospitalares `somenteEsteira=nao` não recebem qualquer UPDATE: todos os bits anteriores, inclusive `nao`/null, permanecem intactos. A inclusão na equipe não é consentimento para ampliar o Portal. Novos grants operacionais e o acesso corporativo à Central mantêm sua finalidade original.

Convênio próprio positivo usa canal operacional explícito no router e consumidores de auditoria, banco e limpeza da Esteira. A permissão de edição hospitalar operacional é exigida, o cadastro é relido e o proprietário é validado. A guarda compartilhada conserva o default Portal; o canal Esteira exige opt-in interno explícito e não se aplica a excluir/gerenciar. O getter existente continua a reler o cadastro na conexão da transação. A validação de identidade ANS permanece vigente.

Callbacks de equipe capturam geração do modal e sessão autenticada antes do envio. Cancelar/reabrir/trocar identidade/desmontar invalida efeitos antigos: sucesso, erro, fechamento, limpeza e invalidação de cache não podem atuar em novo contexto. Não há retry automático de COMMIT incerto.

## Regressões

Os testes `server/fabricaEquipeResiduais*.test.ts` e `server/fabricaEquipePlanoCompleto.test.ts` executam o caller tRPC/router real, com DB/transporte sintéticos. Os controles conservam as expectativas seguras; no original elas falham, não esperam o defeito como resultado positivo.

O roteiro `tests/dom/pr237/entry.tsx` renderiza a página, DashboardLayout, EstabelecimentoProvider, useAuth, QueryClient/tRPC, Dialog e inputs reais. Só painéis periféricos/tema/escala/login externo são substituídos. Com o loopback em namespace sem rede externa e URLs DB vazias:

```sh
node tests/dom/pr237/build.mjs /diretorio/privado
python3 tests/dom/pr237/run.py /diretorio/privado /relatorios/privados nome-da-execucao
```

O output não deve ser colocado no repositório. Use deps em mount somente leitura, env allowlist, guard Node herdado, cache/TMP privados e lock serializador. O runner verifica ausência de rota externa. O roteiro exige que resposta antiga não feche o novo modal nem apague alvo89; verifica o payload da nova inclusão, feedback antigo suprimido e callback cruzando sessão. Falhas ficam registradas no DOM e tornam a execução não aprovada.

## Integração e limites

Main fixada `5bd5dde0de67ebbe1d59f9b626b42e33410cd93b` incorporada por merge local, preservando #233/#234/#236, sem #231/#235/#232/#238. A duplicação de declaração `utils` criada pelo merge textual foi removida mantendo ambos consumidores e a lógica da #236. SQL0150/schema/journal/snapshots/helper0149 não mudam.

Locks/CAS/rollback aqui têm provas sintéticas de SQL/caminhos, não homologação física TiDB/MySQL. Não há migração aplicada, backup/restore comprovado, nem acesso a dados reais. TypeScript continua vermelho devido à dívida baseline de produção; não se declara verde por contagem igual. Os resultados exatos, deltas e SHA/tree finais ficam no parecer externo desta rodada.
