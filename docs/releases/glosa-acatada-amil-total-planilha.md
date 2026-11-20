# Glosa acatada Amil — pagamento total sem saldo e orientação parcial com saldo

## Escopo e base

Branch `fix/amil-acatado-total-planilha-8a`, sobre a main oficial `b258d2760b0d4e911a2aa4ba5d23380e4d02c7ea` (PR #215). Corretiva SELECT-only da projeção de leitura. Nenhuma mudança em schema/migrações, importador, writers, rotas, dependências, Docker, filas, crons, segredos ou integrações.

## Formatos adicionais fechados

### P4 — pagamento total Amil sem saldo

Exemplo integralmente fictício:

```text
LIMPEZA – Recurso ACATADO pela Amil (portal Amil – recurso 123456 – pago em 10/06/2026): R$ 120,00 recuperado. Glosa resolvida – baixar do pendente.
```

Pode aparecer sozinho ou composto com o delimitador exato `\nOrientação: ` e a cauda fechada:

```text
Recurso acatado – R$ 120,00 recuperado. Situação no portal: Julgado: Acatado Total (100%).
```

Exige convênio exatamente `Amil`, referência numérica, data civil válida, valor positivo e **recuperado igual à glosa do próprio item**. Sem frase de saldo, pagamento menor que a glosa não é admitido; não se presume saldo zero. A cauda, quando presente, deve repetir o mesmo valor e nunca é contabilizada novamente.

### P3 — recuperação com saldo separado

Preserva o formato da PR #215, no qual recuperado + saldo = glosa do item. Além da cauda total preexistente, admite a cauda parcial fechada:

```text
Recurso acatado – R$ 90,00 recuperado. Situação no portal: Julgado: Acatado Parcial.
```

Exemplo fictício: glosa de R$ 120,00, recuperação de R$ 90,00 e saldo de R$ 30,00. Somente R$ 90,00 entra em glosa acatada. A aprovação parcial por si não constitui pagamento; a nota principal com pagamento e data continua obrigatória.

## Preservações

- P1/P2 e o P3 aprovado permanecem disponíveis.
- Nome exato, data civil, moeda, caixa, travessão, pontuação e referências continuam restritos.
- Não aceitar valor zero, texto sem data, afirmações genéricas, julgamento isolado, notas de outro convênio ou textos modificados.
- Hospital/convênio/guia/código/sequência/data da execução e guardas globais de duplicidade continuam obrigatórios.
- Recurso cancelado, indeferido, vínculo inválido e conflito entre nota e recebimento manual não são liberados.
- Não somar saldo, percentual, repetição de recuperação ou fontes conflitantes.
- Decisão `Não` continua separada do pagamento do convênio. Não altera decisões, aceite, status de recurso, valor pago original ou montantes armazenados.

## Excel e carga pontual: contratos separados

A aba de itens contém as identidades e os valores por item. O resumo por guia é somente uma conciliação dos mesmos itens, não uma segunda fonte de pagamento. Não repetir nem ratear um total de guia sobre itens. Fórmulas sem resultado salvo não são zero e não podem ser consumidas como valores confirmados.

Esta PR **não executa nem adiciona uma carga de dados reais**. A preparação autorizada da carga deve primeiro verificar, em leitura restrita, se a orientação já está gravada no item correto. Notas já iguais não devem ser regravadas ou reimportadas. Duplicidades ou vínculos conflitantes devem ser apresentados como bloqueados, sem escolher um ID arbitrário ou excluir registros.

Se uma carga se tornar necessária, seu procedimento e aprovação ficam separados: hospital/convênio e arquivo fixados, plano por ID exato, prévia e somatórios aprovados, backup durável e recuperação definidos, janela exclusiva, guardas de versões e conflito, transação única com rollback e readback. COMMIT incerto exige parada e reconciliação independente, nunca retry cego. Não autoriza `DELETE`, `TRUNCATE`, DDL, migrações de schema, criação de recebimentos ou mudança de Sim/Não.

## Validação e privacidade

Testes versionados usam somente fixtures fictícias. Nenhum Excel hospitalar, guia real, protocolo real, beneficiário, valor individual real ou credencial pode entrar em Git, Issues ou PRs. Evidências de análise e correspondência reais ficam privadas, fora da worktree. Provas sintéticas não substituem comprovação bancária, homologação de uma carga de dados ou autorização de produção.

O SHA final, os testes, a dívida legada e eventual prova TiDB física são registrados na entrega após validação. A alteração visual limita-se à legenda de cobertura; a UI permanece dependente do payload explícito do servidor, sem inferir pagamento lendo texto no navegador.
