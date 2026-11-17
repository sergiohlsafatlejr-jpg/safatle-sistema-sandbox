# Painel TV sem login — link seguro

Base: `282f5b7b7e2df2bc86b8734ea6a346417e0f1600`. Branch: `feat/painel-tv-publico-seguro`.

## Uso após aprovação e publicação

1. Entrar no Portal como administrador e abrir a Esteira de Faturamento.
2. Selecionar um hospital específico e a competência dos relatórios. Não é possível emitir um link de todos os hospitais ou da Central.
3. Abrir o Modo Painel TV e clicar em **Link TV sem login**.
4. Clicar em **Gerar link TV**, copiar o link completo e abri-lo no navegador da televisão.
5. Clicar em **Tela cheia**, se desejado. Não é necessário usuário ou senha na televisão.

O link permite a qualquer pessoa que o possua consultar os indicadores agregados daquele hospital e competência. Compartilhar somente com quem deve visualizá-los. Validade: 30 dias. A competência é fixa; para outro mês, gerar um novo link.

## Indicadores e atualização

A página apresenta quantidade e valor agregado das contas, faturadas, enviadas, distribuição por seis setores, devolvidas, guias acima de 25 dias, SLA de faturamento acima de 60 horas e metas. O período é o mês de recebimento na Safatle, como no painel gerencial. Recursos/finalizado compõem o setor de enviados sem duplicar a conta. Valores finais zero são preservados; o valor inicial só é usado quando o final está ausente. A meta monetária é rotulada como valor agregado, não como valor faturado inferido.

O navegador consulta imediatamente e agenda nova consulta 30 segundos após cada conclusão; uma consulta trava no máximo 15 segundos e é abortada. Falha remove os indicadores anteriores e sinaliza indisponibilidade, com nova tentativa automática. A validade conhecida do link também tem timer independente: vence e apaga dados mesmo com uma consulta pendente. Respostas tardias, troca da chave e fechamento não restauram dados de outro escopo.

Não há pacientes, números de contas/guias, nomes da equipe, documentos, observações livres ou operações financeiras na resposta pública. Não é uma amostra de uma página de contas. As consultas novas só materializam agregados no banco.

## Proteções

- Emissão restrita a administrador com hospital existente/ativo; consulta revalida o emissor existente e ainda administrador e o hospital ativo.
- Token opaco AES-256-GCM, IV/nonce aleatórios, competência/hospital fixos, finalidade separada e expiração autenticada.
- Usa chave derivada do `JWT_SECRET` existente (mínimo 32 caracteres), sem valor previsível de fallback e sem novo segredo.
- A chave vai no fragmento do link e no corpo POST da API, nunca nos parâmetros de consulta. A página não persiste a chave em storage nem envia cookies.
- Consulta HTTP pública usa contexto anônimo mesmo com cookie de sessão, inclusive batches e caminhos prefixados que o adaptador resolve à mesma operação. Um batch que mistura essa consulta e operações privadas não herda sessão; as operações protegidas continuam negadas.
- Respostas públicas com `no-store`/`no-referrer`/`noindex,nofollow`; HTML da TV sem SQL.js externo, analytics ou execução do runtime de diagnóstico que possa capturar o fragmento.
- Limite por hash do token válido: 10 consultas/minuto, até 200 chaves ativas por processo. Não é um limite distribuído ou proteção de borda.

## Limites operacionais

Não há revogação individual persistente: **gerar novo link não invalida links anteriores**. Expiração, remoção/rebaixamento do emissor, inativação do hospital ou troca/remoção da chave invalidam o acesso nas próximas consultas. No modelo legado, administrador tem acesso amplo; retirar somente uma flag de permissão do administrador, mantendo seu papel, não é revogação comprovada. Rotação de `JWT_SECRET` afeta sessões e não deve ser feita apenas para retirar um link sem procedimento e autorização específicos.

Sem migração, DDL, tabela nova ou cron. Refresh é local à televisão enquanto a página está aberta. Não foram acessados bancos, contas ou documentos reais na preparação. As evidências de testes e navegador são sintéticas: não substituem verificação do funcionamento do link no ambiente publicado, de latência/carga SQL real ou dos cabeçalhos no proxy de produção.

A autorização desta preparação não inclui merge, sincronização WebDev, checkpoint, Publish, ativação XML ou mudanças em workers/segredos. A publicação depende de aceite de Sergio na revisão exata apresentada.
