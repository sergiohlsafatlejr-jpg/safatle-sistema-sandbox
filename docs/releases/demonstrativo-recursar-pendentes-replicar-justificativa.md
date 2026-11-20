# Demonstrativo — recursar pendentes e replicar justificativa

## Escopo

Corretiva preparada sobre a main após a PR #218. O comportamento solicitado permite colocar itens pendentes marcados como **A recursar**, além de desfazer o aceite dos itens elegíveis, e replicar uma justificativa salva para outros itens marcados mediante escolha explícita da fonte e confirmação.

Não inclui envio/criação de recursos no portal, IA, pagamentos, estornos, migrações, reimportação de planilhas ou tratamento de filas. Merge e publicação dependem do aceite da revisão final por Sergio.

## Recursar marcados

- Trabalha somente com IDs reais do Demonstrativo, dentro do hospital, convênio e filtros atuais.
- Pendentes em estado conhecido passam para A recursar e recebem como valor de recurso a glosa do próprio item; a justificativa e a orientação existentes são preservadas.
- Aceitos elegíveis mantêm a reversão protegida do aceite anterior.
- Itens já em A recursar não devem ser contados como uma nova aplicação.
- Pagamentos comprovados, provas ausentes/inválidas, fontes conflitantes, vínculos ambíguos e recursos vinculados/enviados não podem ser estornados ou reabertos por essa ação.
- Seleção, confirmação e resultado são associados ao recorte vigente. Não há seleção automática de outros itens, ampliação silenciosa do filtro ou corte automático de um lote acima do limite.

## Replicar justificativa dos marcados

Esta operação é separada da marcação A recursar. Sua única escrita de produto é a justificativa do recurso dos destinos elegíveis; valores, classificação, aceite, orientação, pagamento e vínculos são preservados.

O usuário escolhe expressamente um item de origem com justificativa já salva, vê o texto e confirma a aplicação nos destinos marcados. O servidor relê a origem e rejeita divergência entre o texto apresentado e o texto salvo. Rascunhos ainda não salvos e a orientação da análise não são usados como justificativa de origem.

A fonte e os destinos pertencem ao mesmo hospital e convênio, respeitando o recorte enviado. O item de origem não é regravado como destino. Justificativas existentes são mantidas por padrão; substituição exige seleção explícita da opção de sobrescrita. Uma justificativa já idêntica não representa nova aplicação.

A implementação utiliza um endpoint separado da replicação legada, porque o writer legado também altera decisões e valores. Esta corretiva não amplia o comportamento desse writer legado.

## Integridade e limites

As operações exigem autorização de edição, transação, locks, confirmação da identidade, ACK de escrita e readback. A primeira falha interrompe a execução e provoca rejeição da transação; COMMIT incerto não é tratado como ausência comprovada de efeitos. Não existe retry automático da mutação.

A interface deve bloquear respostas e confirmações antigas após troca de hospital, usuário, convênio, filtros, detalhe, seleção ou fonte. Conclusões tardias invalidam o cache da origem, sem afirmar sucesso no recorte novo.

Testes usam somente fixtures sintéticas, rede bloqueada e evidências privadas. Evidências de mocks ou DOM não equivalem a homologação física de locks e rollback em TiDB. O relatório privado da revisão registra os testes efetivamente executados e eventuais limitações.

A seleção tem limite de 500 IDs por ação, sem truncamento silencioso. A interface oferece fontes de até 10.000 caracteres; o servidor também valida o limite físico de 65.535 bytes UTF-8 do campo TEXT. Texto maior permanece salvo, mas não é oferecido para esta cópia.

Os detalhes persistidos atuais identificam `fonte: "demo"` e omitem `somenteLeitura` e, em alguns retornos, `estabelecimentoId`. A interface aceita essas ausências somente na origem `demo` dentro da query escopada; `somenteLeitura: true`, valores malformados e o fallback `envio-informativo` continuam bloqueados. O servidor não confia nessa prévia: revalida a autorização, o hospital, a origem XML/Excel e o estado físico de cada destino.

Uma classificação já A recursar sem aceite é ignorada. Se a flag de aceite operacional ainda estiver presente, permanece disponível a reversão legada, sob as mesmas proteções de pagamento e vínculo; o contador da interface acompanha o critério do servidor.
