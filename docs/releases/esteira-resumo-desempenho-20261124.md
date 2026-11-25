# Esteira Hospitalar — resumo rápido e estados honestos

## Escopo

Branch `fix/esteira-resumo-setores-desempenho-20261124`, sobre `6f40c9c4cb3a965498ab9f3f99c545a41e504864`. Corrige exclusivamente o custo da expressão IPASGO usada no resumo/listagem e a apresentação dos cards hospitalares durante carregamento/erro. Sem schema, migração, índice novo, mudança de dados, transmissão ou ativação de automação. As PRs #152, #231 e #232 não fazem parte desta entrega.

## Causa e correção

A consulta exata com filtro hospitalar fazia milhares de buscas correlacionadas no cadastro/credenciais, mesmo com nenhum caso IPASGO positivo na população observada. A expressão agora resolve pares distintos convênio/hospital por joins e agregação não correlacionados. Preserva ANS canônico 417548, precedência de credencial local ativa sobre global (inclusive local nula/vazia), rejeição de conflitos, convênio proprietário e tipos SADT/PS, limite estrito maior que R$ 800 e valor final autoritativo, inclusive zero. Convênio ausente continua falso, inclusive quando a expressão é negada.

Os cards não fabricam mais zero enquanto a consulta está pendente ou com erro. Exibem `Carregando...`/`Indisponível`, mensagem sanitizada e tentativa manual. Zero verdadeiro continua zero após resposta válida; dados em refetch/erro/placeholder não aparecem como frescos. Permissões, filtros, navegação e consulta separada da TV foram preservados.

## Provas de desempenho e equivalência

Reconferência de 24/11/2026, somente SELECT, TLS validado pela cadeia/hostname e identidade do destino. Foram comparadas 564 contas por agregado, sem divulgar dados individuais ou somatórios financeiros. Nenhuma classificação divergiu; contagens e somatórios por setor coincidiram exatamente antes/depois.

| Escopo da consulta agregada | Total observado | Consulta antiga, uma execução | Consulta nova, três execuções |
|---|---:|---:|---|
| Hospitalar | 525 | 69.082 s | 22.93 / 30.22 / 20.15 ms |
| Ambulatorial/PS | 39 | 9.555 s | 19.63 / 29.96 / 18.45 ms |
| Todos | 564 | 5.070 s | 22.49 / 36.97 / 42.92 ms |

Esses são tempos de SQL agregado na reconferência, não tempos de abertura do Portal, carga concorrente ou SLA. A distribuição entre setores mudou durante a operação normal entre observações, por isso não se fixa uma contagem histórica de cada setor como regra do produto. A prova real tem zero positivos IPASGO >800 e, isoladamente, não basta para comprovar a regra positiva.

Para cobrir isso, o runner `scripts/qa/ipasgo-tidb-equivalence.ts --local-synthetic` usa exclusivamente `127.0.0.1:14000`, TiDB Community 8.5.3 com PD/TiKV, sem ler `DATABASE_URL`. Testou 24 identidades cadastrais/credenciais, dois hospitais, três tipos e oito combinações de valores: 1.154 contas fictícias, 176 positivos, zero diferenças contra o SQL histórico e a expectativa independente. Comparou também filtros positivos, negativos e agregados. A primeira versão intermediária detectou diferença de semântica NULL para convênio ausente; o guarda explícito foi adicionado antes da revisão final. A variante intermediária com EXISTS por par era mais lenta na matriz positiva e foi substituída pelos joins finais.

## Validação e limites

Build e `db:check` offline passaram. O primeiro `db:check` com URL vazia recusou a configuração; foi repetido com destino local fictício, sem aplicar DDL. TypeScript mantém 148 diagnósticos preexistentes, zero novos, por comparação normalizada com a árvore publicada. Uma primeira execução do baseline foi encerrada por SIGTERM e não foi considerada validação.

A bateria de regressões do resumo, escopo/setores, XML/SADT, IPASGO, ciclo/competência, painel TV e interface real foi aprovada; os totais exatos finais estão no corpo da PR. O DOM usa React 19 e TanStack reais, transporte em memória e Chromium, sem banco ou requisições externas. Cobre carregamento, erro sanitizado, retry real, zero verdadeiro, refetch sem cache fresco, troca de hospital/competência e resposta atrasada. A asserção textual antiga de `fabricaSetoresVisiveis` foi atualizada para exigir o estado honesto, mantendo todas as guardas de permissão.

Há oito falhas preexistentes em `fabricaPainelTvPagina.test.ts`, de mock `trpc.useUtils` incompleto, reproduzidas também com a página original. Não foram ocultadas nem contadas como aprovação. Esta corretiva não pretende reparar a infraestrutura legada de mock.

O certificado TLS atual não coincide com o fingerprint histórico armazenado na migração anterior. A reconferência somente leitura verificou cadeia confiável, hostname, banco e versão esperados e manteve pin estável durante a sessão; não alterou a identificação histórica nem executou migrações. A janela de promoção exige preflight independente atual, com parada se houver incompatibilidade ou processamento ativo.

Não foi medida saturação de CPU/memória da aplicação publicada. Os recursos do sandbox não representam os limites/uso do Portal. A causa demonstrada para os cards é o plano SQL e o fallback visual, não insuficiência comprovada de capacidade. Não foi feito teste de carga nem ampliada infraestrutura.

## Promoção

Entrar exclusivamente por PR, nunca por push direto na main. Registrar revisão exata e evidências para Sergio; nenhuma revisão automatizada substitui seu aceite. Antes de sincronizar/reiniciar: somente leitura de catálogo e contagens das filas, parar em atividade/incompatibilidade, preservar flags de dispatch/crons e RPA manual/assistido. Checkpoint não comprova publicação; conferir a versão efetivamente publicada.
