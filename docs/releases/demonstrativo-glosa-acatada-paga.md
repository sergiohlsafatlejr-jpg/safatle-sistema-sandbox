# Demonstrativo — Glosa acatada paga pelo convênio

## Significado solicitado por Sergio

Na tela **Recurso Glosa Demonstrativo**, **Glosa acatada** significa pagamento do recurso registrado no sistema. Não significa aceitar a perda nem decidir não recorrer. A mudança não grava, reclassifica ou concilia pagamentos reais.

O cabeçalho passa a ter **Glosa acatada — Paga pelo convênio**, substituindo o campo antigo `Rec. Recebido`, que era um placeholder sem fonte financeira implementada. O valor também aparece nos agrupamentos por guia, item e motivo e no detalhe dos itens. Pagamento inferior ao valor da glosa é identificado como parcial.

O rótulo da decisão `Não / aceitar` passa a ser **Não recorrer (Não)** somente nesta página. Aceite operacional e decisão da análise permanecem separados do pagamento; suas flags, valores e ações existentes não são convertidos em recebimentos.

## Fonte e precisão

A leitura usa os campos existentes de recebimento manual do recurso: `recursosGlosa.valorRecebido` e `recursosGlosa.dataPagamento`. Exige recurso diretamente vinculado ao demonstrativo, identidade consistente de hospital, convênio, guia e código, situação válida e não cancelada, valor positivo e data válida registrada.

Isso é evidência de **registro de recebimento no sistema**, não uma reconciliação bancária independente. Deferimento e `valorRecuperado` representam aprovação do recurso, não comprovam seu pagamento. O pagamento original do demonstrativo, os textos das justificativas, as orientações de análise, a decisão `Não` e as datas de aceite não entram no novo total.

Qualquer segunda linha de demonstrativo que referencie o mesmo recurso impede a atribuição do valor às linhas: sem uma alocação por item, não é permitido escolher arbitrariamente uma linha, repetir o valor ou rateá-lo. Recursos pagos sem vínculo direto no recorte não são buscados por semelhança nem incluídos.

Os valores novos são somados com SQL `DECIMAL`, devolvidos como strings canônicas e apresentados com precisão em centavos, sem acumulação em ponto flutuante. Vínculos ambíguos e registros inválidos ficam fora do total, identificados por contagens. Falha de leitura ou resposta ausente/malformada não é apresentada como total zero confirmado.

## Recorte e apresentação

O cabeçalho acompanha hospital, convênio, competências, datas de pagamento do demonstrativo, busca e decisão registrada da análise. **As datas filtram a competência/pagamento original do demonstrativo, não a data do recebimento adicional do recurso.** O filtro de apresentação operacional restringe a tabela, não os KPIs, mantendo o contrato existente da tela. O filtro de motivo interno restringe somente o detalhe.

O novo valor não é subtraído novamente do saldo existente, pois pode se sobrepor a recurso/aceite. A tela explica que **Saldo aberto é saldo de classificação da análise, não saldo de caixa**. Os demais valores não são recalculados como uma conciliação financeira.

Dados de outro recorte, placeholders e respostas antigas não são exibidos como pagamentos atuais. Durante atualização ou falha, o campo aparece **Indisponível**.

## Itens informativos do XML

Itens apresentados pelo fallback do XML não representam decisões individuais do demonstrativo. Eles não recebem pagamentos do resumo por cópia ou rateio. A implementação deve mantê-los identificados e somente informativos, sem seleção, edição ou ações de decisão individuais sobre a PK do resumo.

## Escopo e preservações

Mudança de leitura e exibição em branch própria. Sem DDL, migração, nova tabela, carga de dados, alteração de segredos, recebimentos reais, importação/reprocessamento, IA real ou ativação de automação. Rotas, autenticação, writers, auxiliares globais de decisão e valores originais permanecem fora da alteração.

As provas são sintéticas e offline, com banco ausente, rede externa bloqueada e Chromium com respostas interceptadas. Não substituem homologação física de SQL, avaliação de desempenho ou confirmação de pagamentos no Portal. A revisão exata, contagens e parecer final são registrados na PR; merge e publicação dependem de autorização específica de Sergio.
