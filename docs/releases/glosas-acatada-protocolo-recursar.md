# Demonstrativo — recuperação, protocolo e recursar marcados

## Escopo

Esta revisão consolida a leitura de recuperação informada na orientação legada da PR #211, corrige o delimitador Unicode que falhou em TiDB e acrescenta um filtro de protocolo e uma ação explícita de recursar itens marcados. Não contém migrações nem mudanças de configuração.

## Glosa acatada

Glosa acatada continua significando recuperação/pagamento ao hospital informado pelo servidor, separado de aceitar a glosa pela equipe. A orientação textual reconhecida é uma fonte legada declarada, não uma conciliação bancária. O wrapper longo + orientação curta conta uma única recuperação. Conflitos, indeferimento, valores inválidos e vínculos ambíguos permanecem bloqueados. O reparo troca somente a construção binária do delimitador por um literal textual Unicode.

Os padrões SQL monetários também usam quantificadores equivalentes sem interrogação literal, para preservar os binds reais de `mysql2.query`. Isso não amplia os formatos monetários aceitos. As provas originais falhas devem ser preservadas separadamente das execuções corrigidas.

## Protocolo

O campo **Protocolo do demonstrativo** filtra o número estruturado já exibido na listagem. A correspondência é textual, preserva zeros à esquerda e normaliza espaços nas extremidades; não pesquisa o protocolo Orizon dentro da orientação. Limite: 50 caracteres. Campo vazio na tela significa ausência de filtro; entrada inválida na API não amplia o recorte.

O filtro alcança listagem, contagem, resumo, detalhes e exportação. O cabeçalho continua respeitando os filtros de escopo; a decisão de apresentação pode restringir a tabela sem restringir os KPIs, conforme o contrato anterior. Trocar protocolo revoga detalhe, seleção e confirmação anteriores.

## Recursar marcados

No detalhe operacional fresco, selecione itens aceitos pela equipe e use **Recursar marcados (N)**. A confirmação descreve que a operação desfaz o aceite operacional e restaura o valor a recursar da glosa positiva. A ação é limitada a 500 IDs e revalidada no servidor por hospital, convênio, protocolo e demais filtros enviados.

Itens já pagos/acatados, em conflito, com prova inválida ou desconhecida, vinculados a recurso ou fora do recorte não são revertidos. Itens informativos do XML e o modo de conferência permanecem somente leitura. As ações individuais legadas são preservadas.

A nova ação não estorna dinheiro, não registra recebimento, não modifica valores pagos, orientação ou justificativa, não executa IA e não cria nem envia recursos ao portal. Usa transação, locks e confirmação de leitura/escrita. Falha ou COMMIT incerto não anuncia sucesso nem dispara repetição automática; exige releitura do resultado.

O estado `recurso_criado` sem vínculo real permanece reversível; recurso vinculado, enviado ou com resultado permanece bloqueado. Se o usuário trocar o recorte durante a operação, a conclusão não restaura seleção, confirmação ou mensagem do recorte antigo, mas invalida os caches do hospital/convênio original. O retorno àquele recorte exige sua releitura; não há repetição automática da mutação.

## Liberação

Esta documentação não autoriza merge, publicação ou aplicação em registros reais. A revisão exata deve ser apresentada a Sergio com os gates Linux, Chromium e TiDB sintético concluídos. Os resultados e as limitações devem constar na PR antes do aceite final. Não há DDL em produção, db:migrate, db:push, alteração de segredos ou ativação de automações neste escopo.
