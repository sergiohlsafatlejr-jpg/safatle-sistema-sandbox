# Demonstrativo — recuperação paga informada na orientação

## Escopo

Sergio confirmou que os padrões legados de **Recurso ACATADO TOTAL** e **Recurso acatado — valor recuperado** representam pagamento ao hospital. Esta entrega amplia a projeção de leitura da PR #210, sem lançamento financeiro, atualização de decisão ou alteração do banco.

Na tela **Recurso de Glosa — Demonstrativo**, um item com orientação atual válida, valor positivo e identidade inequívoca passa a exibir **Recurso acatado**. O valor reconhecido contribui para **Glosa acatada** no cabeçalho e nos agrupamentos. A origem textual é indicada como **Recuperação informada na orientação**, sem alegar conciliação bancária ou extrato.

## Fontes e reconhecimento

O servidor examina somente `demonstrativo.classificacao_motivo` atual da própria linha. Não procura textos antigos, justificativas de envio ou dados de outros hospitais. O cliente não extrai valores do texto.

São aceitos padrões inteiros e fechados, não palavras isoladas:

1. A orientação de limpeza informa recurso totalmente acatado pelo convênio, referência de protocolo, data civil e valor em reais recuperado, seguida de resolução da glosa.
2. A orientação curta informa recurso acatado e valor em reais recuperado.
3. A composição conhecida do primeiro padrão seguida de `Orientação:` e do segundo, com o mesmo valor, representa uma repetição e contribui uma única vez.

A referência admite formato curto delimitado ou o prefixo específico `Orizon` com número de protocolo. Não se aceita qualquer frase livre como referência. Valores exigem formato brasileiro estrito de duas casas, sem sinais, moeda ambígua ou precisão adicional; devem ser positivos e não superiores à glosa individual. A data explícita do primeiro padrão deve ser civil válida. O segundo não tem data: não se inventa data de pagamento a partir de aceite, importação ou execução.

Texto extra, negativa, previsão, citação, estorno, retificação, múltiplas afirmações divergentes ou formato não reconhecido não viram pagamento automático. A presença da decisão **Não/aceitar** não prova nem nega pagamento: a decisão operacional permanece separada.

## Identidade, duplicações e conflitos

O novo reconhecimento requer hospital/convênio coerentes, guia/código, sequencial de item positivo e data de execução válida. Uma segunda referência global à mesma guia/sequencial, reimportação ou identidade insuficiente fica fora do reconhecimento; não é escolhido o menor ID nem duplicado o valor. Itens distintos que compartilhem texto/valor não são globalmente deduplicados por semelhança.

O vínculo direto e único da PR #210 continua protegido. Orientação não contorna recurso inexistente, incompatível, compartilhado, cancelado ou registro manual inválido. Convênio citado no primeiro padrão exige compatibilidade exata no catálogo, sem aproximação por nome.

Recebimento manual e anotação textual não têm identidade comum comprovada de evento. Quando coexistirem, **nem mesmo igualdade de valor/data autoriza somá-los ou escolher uma fonte**: o resultado combinado fica em conflito e não contribui para o total. A parcela manual anteriormente elegível permanece identificável para revisão, sem apagar registros. Conflitos e sua contagem são apresentados separadamente. A regra de prevalência ou acumulação depende de definição específica de Sergio.

## Totais e preservações

Cabeçalho e agrupamentos usam a mesma expressão de leitura do servidor, em todo o recorte autorizado de hospital, convênio, competência, datas, busca e decisão. Não somam apenas a página ou os itens expandidos. Grupos mistos não são marcados integralmente como pagos.

Flags, enums, textos, decisões Sim/Não, valor a recursar, aceite/retorno para recurso, importações e recebimentos persistidos permanecem intactos. O novo total não é novamente subtraído dos saldos de classificação. Itens sintéticos informativos do XML não recebem pagamento e permanecem fora de ações de decisão.

Não há DDL, migração, backfill, reimportação, integração geral de ledger, IA, RPA, cron ou alteração de segredo nesta entrega. A publicação não autoriza executar qualquer operação financeira.

## Evidências e limites

A validação é sintética, com guarda de rede e banco operacional ausente. A prova diferencial executa a SQL emitida em SQLite em memória com adaptações explícitas de funções/casts; **não substitui homologação MySQL/TiDB**. A prévia usa dados fictícios e transporte interceptado, não contas ou pagamentos reais.

Antes da promoção, devem ser apresentados o SHA congelado, testes, dívida TypeScript comparada à base, revisão independente e pendências. Compatibilidade física da collation, execução SQL MySQL/TiDB e plano/custo das consultas globais precisam de homologação sintética autorizada. Não foi medida a cobertura de orientações ou identidades existentes no Portal: registros sem os requisitos podem continuar pendentes, sem inferência ou preenchimento automático.

Aprovação e publicação desta revisão exigem aceite específico de Sergio. A autorização anterior da PR #210 não se estende automaticamente à ampliação.

## Reconfirmação do conflito de indeferimento

A nova fonte textual não tem precedência automática sobre recurso vinculado `indeferido`: esse caso produz **conflito**, sem contribuição ao total, até haver regra explícita de prevalência. O CASE manual da PR #210 permanece idêntico; recebimento manual sem orientação não foi restringido por esse reparo. A prova independente e as regressões versionadas foram repetidas preservando suas assertivas.
