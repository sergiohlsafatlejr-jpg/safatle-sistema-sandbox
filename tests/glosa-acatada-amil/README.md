# Gate DOM offline — Amil inteiramente fictícia

Esta suíte monta **o arquivo real `client/src/pages/RecursoGlosaDemonstrativo.tsx`**, sem duplicar nem instrumentar o componente, com React/Radix/React Query reais. Intercepta as fronteiras tRPC, hospital, autenticação, navegação e diálogos fora do escopo. Os dados são inteiramente fictícios, incluindo o recurso `000001`, a glosa `100`, a recuperação `80` e o saldo textual `20`.

**É prova de apresentação de payload sintético projetado no formato SQL/tRPC. Não executa parser, SQL, backend, banco, conciliação bancária nem dados reais.** A nota Amil fechada é duplicada em motivo e orientação; o frontend recebe explicitamente `glosaAcatadaValor: "80.00"`, situação `paga` e fonte `orientacao_legada`. A ausência desse contrato não pode ser substituída por inferência da nota, aprovação, deferimento ou data.

## Execução

No worktree autorizado, com dependências e Chromium já instalados:

```bash
DATABASE_URL='' \
NODE_OPTIONS='--require=/home/ubuntu/reports/issue168/network-guard.cjs' \
GLOSA_ACATADA_AMIL_EVIDENCE_DIR='/home/ubuntu/reports/amil-acatada/frontend/dom' \
node node_modules/vitest/vitest.mjs run client/src/lib/glosaAcatadaAmilDom.test.ts --maxWorkers=1 --minWorkers=1
```

Também é possível executar `node tests/glosa-acatada-amil/run-dom.cjs` com as mesmas variáveis. O diretório absoluto de evidências é obrigatório; nenhum arquivo de evidência é criado no repositório. O guard e `/usr/bin/chromium` são pré-requisitos locais existentes, não baixados pela suíte. O wrapper Vitest limpa o ambiente filho para não repassar segredos.

O runner Node usa Puppeteer em Chromium local por **pipe privado**, offline, com DNS desabilitado e todas as requisições do renderer abortadas. Não abre servidor nem porta HTTP. Todas as mutações de hooks e do cliente tRPC direto são interceptadas e lançam erro. Nenhuma delas pode ser chamada nos 29 casos aprovados. Cada cenário novo usa página isolada; provas de troca de escopo/cache preservam a montagem dentro do respectivo cenário. Execução sequencial, sem usar browser externo compartilhado.

## Cobertura limitada e objetiva

Os 29 casos cobrem guia/item/motivo; recuperação80 distinta de glosa100, aceite100, saldo20 e aprovação100%; decisão Não operacional separada; origem textual não bancária; repetição da recuperação sem dupla soma; notas negativas, futuras ou aprovação/deferimento sem payload; vínculos ambíguos, registros inválidos e conflitos; payload monetário malformado; compatibilidade sem origem; data inválida sem fallback; zero confirmado; total integral do recorte e segunda página; loading/refetch/error/placeholder/absent fail-closed; filtros; mudança de hospital e convênio com respostas/erro tardios e cache; clique no selo sem mutação; prévias desktop/mobile e invariância das fixtures.

Não existe campo residual criado pelo teste. A distinção é comprovada pelo pagamento80, glosa original100, Aceite100 e origem `Recuperação informada na orientação`. O saldo de classificação não é saldo de caixa nem saldo residual da nota.

O build compila o CSS real `client/src/index.css` e os candidatos das fontes locais. Só o banner de teste e o padding externo são próprios da fixture. `fixture/manifest.json` e `dom-amil-results.json` incluem versões exatas, hashes das dependências carregadas, fontes reais, lockfile, helper financeiro, CSS, bundles, Chromium e guard. As capturas são prévias privadas fictícias, não publicação nem prova de homologação/produção.

Reexecutar o wrapper no SHA final da PR. Um resultado verde não autoriza merge, implantação, migração ou operação de dados; a aprovação humana segue Sergio e o escopo da PR.
