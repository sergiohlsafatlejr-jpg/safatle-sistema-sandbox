# Recurso Demonstrativo — exibição do status da decisão

## Escopo autorizado e base

Sergio escolheu expressamente, em 13/11/2026: **“Não; quero apenas corrigir a exibição dos status”**. A correção parte da árvore publicada da PR #193, revisão `7cd6976e2a022013b4b759a799a32eb019b7af93` (checkpoint `038a081e`), preservando PRs #185, #189, #191 e #192. Branch própria: `fix/glosas-status-exibicao-decisao`.

## Comportamento entregue

A classificação existente `recursar` aparece como **A recursar (Sim)**; `aceitar`, como **Glosa aceita (Não)**. A coluna **Status da decisão** é independente da coluna **Andamento operacional**, que conserva `Pendente`, `Iniciado` ou `Finalizado` conforme a leitura original. Nos detalhes, a decisão gravada recebe um badge visível; orientação, justificativa e demais informações existentes são preservadas.

Por guia, o status deriva de contagens dos itens no mesmo recorte: decisões homogêneas recebem seu rótulo; mistura ou classificação parcial recebe **Decisões mistas/parciais** e contagens Sim/Não/sem decisão. Classificações ausentes ou não correspondentes a Sim/Não não fabricam uma decisão. Contagens ausentes ou inválidas são informadas como indisponíveis. Não há inferência por URL, filtro, andamento operacional, valor financeiro ou `MAX` de classificação textual.

O serviço adiciona somente nove linhas de projeções `SELECT`: três contagens em cada agrupamento — guia, item e motivo. A tela principal usa essas contagens por guia; os detalhes das três abas usam a classificação individual já disponível. Descontando as nove projeções, o serviço permanece byte a byte igual à base. Os testes também comparam hashes dos SQLs originais, preservando joins, recortes, paginação, valores, KPIs e status operacionais.

## Sem nova importação ou escrita

Não é uma nova aplicação da planilha. Após publicação futura aprovada, a tela lerá as decisões já efetivadas: **não é necessário reimportar a planilha apenas para atualizar esses rótulos**.

Não atualizar registros, classificações, aceite operacional, justificativas, valores ou andamento. Não duplicar itens, decisões ou históricos. Importador, transações, locks, permissões, seleção de hospital/convênio, filtros, paginação, consultas monetárias/KPIs e ações existentes continuam intactos. Nenhum DDL/migração, OCR/IA real, importação, envio ou integração foi executado. A 0146 já aplicada não foi reaplicada.

**Importante:** “Glosa aceita (Não)” aqui descreve a decisão gravada, não uma nova marcação de aceite operacional. “A recursar (Sim)” não significa recurso criado, fundamentado, enviado ou finalizado. Valores de recurso/aceite, barras e totais continuam operacionais e não são recalculados nesta correção.

## Validação e evidências

Todos os testes foram executados na worktree isolada com `DATABASE_URL=''`, valores sintéticos e bloqueio de rede. Não se iniciou backend e não se consultou produção.

| Verificação | Resultado |
| --- | --- |
| Reconfirmação focada final | **141 testes Vitest / 7 arquivos aprovados** |
| Novos testes backend | 21 cenários: contagens, recortes e preservação dos SELECTs legados |
| Novo helper visual | 31 cenários: classificações estritas, misturas, ausência, precisão segura e imutabilidade |
| DOM real novo | **11/11 cenários aprovados**, incluídos no wrapper Vitest; não somados novamente aos testes |
| DOM da ponte | 35 cenários, com a expectativa textual adaptada; wrapper aprovado na reconfirmação |
| Harness do dossiê | 20 cenários originais preservados; wrapper aprovado na reconfirmação |
| Node do legado 0145 | **165 testes aprovados**, somente offline |
| Node da 0146 | **109 testes aprovados**, somente offline; sem modo apply |
| Build completo | Aprovado, sem banco ou rede externa |
| `db:check` | Aprovado, somente conferência de artefatos com URL fictícia |
| TypeScript global | Falha preexistente: **157 diagnósticos**, igual à baseline; **zero novos/retirados** |
| Diff e artefatos imutáveis | Aprovados |

A execução ampla inicial testou 142 arquivos: **3.327 testes passaram e 1 falhou** porque o harness antigo tinha uma lista explícita de imports que ainda não admitia o novo helper visual. A evidência inicial foi preservada. Acrescentou-se somente o import exato do helper real à lista; nenhuma das vinte asserções foi retirada ou enfraquecida. A suíte afetada e as seis suítes diretamente relacionadas passaram na reconfirmação final de 141 testes. **Não se declara uma segunda execução ampla integral:** não houve alteração de produto após a execução ampla.

Antes da bateria ampla, atualizou-se somente a expectativa textual do DOM da ponte: “Decisão individual não disponível” foi substituída por “Sem decisão Sim/Não registrada”. As verificações de não fabricar orientação e de não disparar mutations continuam iguais. A falha textual anterior do relatório frontend é histórica e foi resolvida nessa adaptação de teste.

Os hashes das fontes inventariadas foram preservados durante os testes. Uma atestação adicional confirma que o serviço possui apenas as nove projeções novas e que as duas fixtures legadas receberam somente as adaptações acima. Valores, flags operacionais e handlers não foram modificados para produzir o status visual.

A prévia foi capturada no Chromium local usando a página real, dados fictícios, fronteiras sintéticas e CSS de teste. Os cenários DOM cobrem Sim/Não/mistos/sem decisão, divergência operacional, abertura sem mutations, preservação de valores e descarte de respostas atrasadas após troca de hospital/recorte. A captura **não é homologação conectada nem produção**.

## Liberação e limites

A preparação desta PR não autoriza merge, sincronização do WebDev, checkpoint ou Publish. A revisão deve ser apresentada com SHA e testes para aceite de Sergio. O WebDev permaneceu no checkpoint `038a081e`, com árvore equivalente à base publicada.

Não houve teste das novas contagens em TiDB físico: SQL e recorte foram avaliados sinteticamente e comparados com os SELECTs originais. A mudança apenas usa a coluna de classificação já consumida pela release base. Esta entrega não regulariza estados operacionais existentes, não altera critérios de geração/envio de recursos e não cria automação ou envio em lote. Essas funcionalidades ficam fora do escopo visual confirmado.
