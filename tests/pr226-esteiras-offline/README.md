# PR226 — provas DOM privadas offline

Este runner usa **App, Wouter, DashboardLayout, FabricaFaturamento, EsteiraAmbulatorial, EsteiraAmbulatorialPanel, FabricaPainelTvModal e PainelTvLinkDialog reais**, compilados por esbuild. Os helpers de identidade, vínculo bancário e navegação também são reais. Usa o CSS do aplicativo compilado com as dependências Tailwind já instaladas; não instala pacotes nem lê `.env`.

Os hooks de tRPC, autenticação e seleção de estabelecimento são substituídos por DTOs inteiramente fictícios. Páginas lazy fora do recorte e componentes alheios à prova são stubs; o manifesto registra esses recortes. `ContaConvenioDetalhes` é **probe de rota/query**, não a tela completa de itens. Reunião Matinal e Limpeza SADT não são montados. O logo externo é fulfilled por uma figura SVG fictícia local, sem download.

O build rejeita backend/cliente tRPC no bundle. O executor cria ambiente mínimo, DBs vazios e HOME/cache/TMP privados. `network-guard.cjs` bloqueia rede externa no Node. Chromium roda em `offline=True`, bloqueia service workers/DNS e recebe os arquivos via `route.fulfill`; não há servidor, browser MCP, transporte RPC, XML de paciente ou conexão com banco. Chamadas chamadas de “mutação” nos relatórios são **callbacks em memória do mock**, não operações remotas.

## Execução isolada

Na sandbox preparada, a partir do checkout com dependências locais disponíveis:

```bash
cd /home/ubuntu/hospital_file_manager && \
  env -i PATH=/home/ubuntu/.nvm/versions/node/v22.13.0/bin:/usr/bin:/bin \
  HOME=/home/ubuntu/private/pr226-corretiva-20261123/frontend DATABASE_URL= \
  PR226_FRONTEND_RUN_ID=revisao-exemplo-001 \
  /home/ubuntu/.nvm/versions/node/v22.13.0/bin/node \
  /home/ubuntu/safatle-pr226-corretiva-20261123/tests/pr226-esteiras-offline/run.mjs
```

`run.mjs` usa o `cwd` do checkout e não herda credenciais, proxy ou conexões. Não executa Vite, tsc, build global, backend ou migrações. O identificador opcional aceita somente letras, números, `_` e `-`; quando ausente, é gerado pelo horário. Uma tentativa cria seu diretório privado exclusivamente e falha se ele já existir. Não repetir o mesmo identificador nem apagar provas anteriores para permitir repetição. Os dois arquivos `.mjs` são versionados explicitamente apesar do ignore geral do projeto.

## Casos

1. Hospitalar: escopo em resumo/listagem/desempenho/relatórios/TV; SADT/PS ausentes, sem embed ambulatorial, inclusive na URL antiga `aba=ambulatorial`.
2. Navegação real por sidebar e atalhos de ida/volta.
3. SADT/PS: filtros e resumo coerentes, badges e reset da identidade/seleção ao mudar tipo.
4. Lotes SADT/PS homônimos, inclusive mesmo arquivo: seleção/listagem distinguem tipo; liberação PS exige protocolo e envia identidade completa com `tipoAtendimento: pronto_socorro`.
5. Pendentes: não aparecem como prontas/conformes; sem liberação/justificativa indevida.
6. Itens: rota canônica/query XML para SADT e PS, caracteres especiais e bloqueio de identidade inválida.
7. XML puro PS: payload preserva tipo/flags; uma rejeição sintética não aparece como sucesso. Este teste não estabelece a política do backend; XML limpo SADT legado é outro fluxo.
8. Banco: abrir modal não consulta; resposta da consulta A não preenche B; resposta de sync B não fecha A.
9. Recepção manual: consentimento visível/desmarcado/desabilitado sem preview; sem busca automática; payload false.
10. Preview: consentimento inicialmente false; edição de identidade invalida preview/consentimento antes do cadastro.
11. TV local: query hospitalar com hospital escolhido; admin mantém botão público e props; link rotulado consolidado legado, sem emissão.
12. TV pública: botão ausente para não-admin.
13. Glosa: wrapper/layout e guarda do módulo real restaurados; conteúdo de glosa é stub.
14. Isolamento: zero APIs tentadas, erros JS ou requests não interceptadas; nenhum backend no bundle.

## Artefatos e limites

Logs, manifesto, hashes e snapshots ficam em `/home/ubuntu/private/pr226-corretiva-20261123/frontend/<tentativa>/`. Relatório e PNG ficam em `/home/ubuntu/reports/pr226-corretiva-20261123/frontend/<tentativa>/`. A PNG é marcada **RUNNER DOM OFFLINE PRIVADO / DADOS FICTÍCIOS / NÃO É HOMOLOGAÇÃO/PRODUÇÃO**.

As provas não homologam backend, autorização RPC, banco, integridade TISS, XML real, sincronização hospitalar, emissão de token público, transmissão ao convênio ou produção. A TV pública legada não ganha `escopoAtendimento`; TV local hospitalar e link consolidado (inclui SADT/PS) continuam distintos. Nenhuma migração, deploy, commit ou envio real é executado pelo runner.
