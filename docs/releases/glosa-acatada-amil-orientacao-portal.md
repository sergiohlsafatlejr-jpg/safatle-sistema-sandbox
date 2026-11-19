# Demonstrativo — recuperação Amil informada na orientação

## Escopo autorizado

Sergio autorizou preparar esta PR em 19/11/2026, às 14:43 BRT. A base é a main `2781f6c58c9da27c239c0ec3efcf92bc99f33294`, preservando OCR local, Onda 1, carregamento do Demonstrativo e as demais entregas publicadas. A autorização não inclui merge, sincronização do WebDev, checkpoint ou publicação.

O problema reproduzido é a rejeição do formato Amil já presente na orientação da análise. A regra anterior aceitava apenas os padrões fechados P1/P2. A combinação da referência ao portal Amil, saldo residual e julgamento não satisfazia esse catálogo, fazendo o reconhecimento ficar inválido e fora do total.

## Novo padrão fechado P3

Exemplo **inteiramente fictício**, sem reprodução de contas, protocolos, valores ou datas do usuário:

```text
LIMPEZA – Recurso ACATADO pela Amil (portal Amil – recurso 000001 – pago em 03/02/2026): R$ 80,00 recuperado. Saldo R$ 20,00 sem direito contratual (recomendado já atingido). Glosa resolvida – baixar do pendente.
Orientação: Recurso acatado – R$ 80,00 recuperado. Situação no portal: Julgado: Acatado Total (100%).
```

A orientação principal pode aparecer sozinha ou na composição expressamente reconhecida com a orientação curta. A referência numérica, a data civil, a moeda brasileira e os textos delimitadores são validados, sem extração genérica de qualquer frase contendo a palavra acatado. O nome do convênio no catálogo deve ser exatamente Amil, com vínculo de hospital coerente; não é introduzido lookup aproximado por marca ou nome.

Para uma glosa fictícia de R$ 100,00, o exemplo informa recuperação de R$ 80,00 e saldo de R$ 20,00. Somente R$ 80,00 contribui para Glosa acatada. A repetição na orientação curta não duplica esse valor. O julgamento Acatado Total (100%) refere-se ao portal; não autoriza converter o saldo restante nem a glosa inteira em pagamento.

O valor recuperado deve ser positivo, não exceder a glosa e atender ao limite monetário do reconhecimento. O saldo não pode ser negativo. No P3, recuperação e saldo devem reconciliar exatamente com a glosa individual. Valores divergentes entre as duas orientações não são escolhidos nem somados. A data de aceite, execução ou importação não substitui a data textual do pagamento.

## Preservações

Os padrões Bradesco/P1/P2 anteriores, o delimitador Unicode e o recorte otimizado da PR #212 permanecem protegidos. A orientação atual da própria linha é a única fonte textual examinada; não se procura uma nota antiga ou em outra conta.

Hospital, convênio, guia, código, sequencial e data de execução continuam exigidos. Duplicidade global ou reimportação permanece bloqueada, mesmo fora do recorte da tela. Não se escolhe um ID para resolver ambiguidade. Recursos incompatíveis, cancelamento, indeferimento e conflito entre recebimento manual e orientação conservam suas guardas.

A decisão Não/não recorrer é operacional e continua separada do pagamento informado. Não são reescritos aceite, justificativas, valores, saldo de classificação ou andamento. O frontend apenas exibe a situação e o valor validados pelo servidor; não passa a extrair dinheiro do texto no navegador. A fonte permanece Recuperação informada na orientação, sem alegar extrato ou conciliação bancária.

## Validação e limites

As provas devem cobrir parser TypeScript, SQL realmente emitida, recuperação parcial, repetição, saldo, data, moeda, convênio, duplicidade e conflitos, além das regressões anteriores. O executor SQLite em memória é diferencial e não substitui TiDB. A prova física separada deve ser identificada por versão e SHA, usando somente SELECT/CTEs fictícias, sem criar tabelas de negócio ou executar DDL/DML.

A prova Chromium utiliza o componente real e transporte interceptado com dados fictícios; não é homologação da linha real do usuário. O relatório final apresentará os resultados efetivos, a comparação com as falhas legadas da main e o SHA congelado antes de solicitar promoção.

Não se altera schema, SQL de migração, dependências, Dockerfile, importador ou writer financeiro. Nenhum banco hospitalar ou de produção é usado. Não há reimportação, backfill, IA, RPA, automação, gravação real ou alteração de segredo.

Após eventual publicação autorizada, o reconhecimento é uma projeção de leitura: não exige reimportar a planilha para linhas atuais que satisfaçam o formato e todas as guardas. Isso não promete que toda linha Amil se torne válida; variantes fora do catálogo, vínculos ambíguos ou dados ausentes continuam fora do total.
