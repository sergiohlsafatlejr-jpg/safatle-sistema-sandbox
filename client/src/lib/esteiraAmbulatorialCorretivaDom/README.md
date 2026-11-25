# DOM offline — corretiva Esteira Ambulatorial PR228

`run.cjs` compila a **página EsteiraAmbulatorial.tsx real**, React/ReactDOM, TanStack Query e componentes reais de tabela, checkbox, botão, Tabs e Dialog/Radix. O transporte em `transport.tsx` é exclusivamente sintético; não importa backend, App, workers, IA ou banco. DashboardLayout e o painel XML são fronteiras mínimas e Select é substituído por HTML nativo. O runner não representa homologação do backend nem testes do painel XML.

Os 22 checkpoints incluem versão/snapshot/identidade no modal/payload, aprovação externa explícita separada de avanço, protocolo e auditor/parecer vazios, confirmação obrigatória do envio manual externo, recusa de PROT-ENV, cache erro/fetching/placeholder, A-B-A de página/contexto/cache/sessão inclusive no mesmo tick, respostas tardias de sucesso/erro, serialização/duplicados, seleção só na página por pertencimento, filtros/aba, perfil de setores/hospitais, decimal autoritativo zero e KPI tipado, fluxos Faturamento/Auditoria Interna/Devolução/Iniciar/Concluir, quatro famílias reais de invalidação e prévia privada com CSS real.

Requer dependências **já instaladas** e Chromium `/usr/bin/chromium`. Não instalar nada. Rodar com Node em `env -i NODE_ENV=test`, URLs de banco vazias, guard de rede, HOME/cache/TMP privados e saída privada. O Chromium usa `pipe:true`, perfil próprio, resolução externa bloqueada e aborto de requisições; nenhuma porta HTTP ou servidor é aberto. `finally` encerra o browser. CSS é compilado diretamente do arquivo da aplicação e candidatos da página/componentes, não um build global.

Exemplo do ambiente desta entrega:

```bash
cd /home/ubuntu/hospital_file_manager
cd /home/ubuntu/safatle-pr228-229-corretiva-20261123-1914
# TMP curto é um symlink privado para frontend/tmp, necessário ao limite de socket Unix do Chromium.
env -i \
  PATH=/home/ubuntu/.nvm/versions/node/v22.13.0/bin:/usr/bin:/bin \
  NODE_ENV=test DATABASE_URL= APP_DATABASE_URL= DBURL= APPDBURL= \
  NODE_OPTIONS=--require=/home/ubuntu/private/pr220-corretiva-20261123/network-guard.cjs \
  HOME=/home/ubuntu/private/pr228-229-corretiva-20261123-1914/frontend/home \
  XDG_CACHE_HOME=/home/ubuntu/private/pr228-229-corretiva-20261123-1914/frontend/cache \
  TMPDIR=/home/ubuntu/private/pr228-fe-tmp \
  FRONTEND_DOM_OUT=/home/ubuntu/private/pr228-229-corretiva-20261123-1914/frontend \
  FRONTEND_DOM_REPORT=/home/ubuntu/reports/pr228-229-corretiva-20261123-1914 \
  node client/src/lib/esteiraAmbulatorialCorretivaDom/run.cjs
```

Saída: `dom-evidence.json`, `dom-bundle.js`, `app.css` e screenshot `previa-ficticia.png` nos diretórios privados especificados. Nenhum desses outputs é versionado. TSC/build global, integração backend, Git/commit e decisão de liberação pertencem ao coordenador e ao aceite de Sergio.

## Corretiva de sessão dos lotes — 24/11/2026

A suíte passa agora **26 checkpoints**: reexecuta os 22 anteriores, confere oito famílias (incluindo os quatro endpoints novos) e acrescenta quatro provas. A principal usa página/painel e `QueryClient`/`useQuery` reais: resumo A pendente; auth B; perfil B confirmado e fetch B novo; resolver A sem identidade A (também MutationObserver); resolver B com identidade B. O transporte captura a resposta no início de cada sessão e ignora AbortSignal intencionalmente. Há exatamente um fetch A e um fetch B nesse caso.

Os demais casos cobrem revogação de setor do mesmo usuário, conclusão individual refletida no status do lote com invalidação de revisão e Atualizar dados geral refazendo resumo/descartando revisão anterior. Observer desabilitado pode reconstruir registro vazio; a asserção exige ausência de dados antigos/fetch pendente, não ausência absoluta do registro vazio.

```bash
cd /home/ubuntu/wt-prb
mkdir -p /tmp/prb-fix-home /tmp/prb-fix-tmp
R=/home/ubuntu/reports/limpeza-ambulatorial-20261124/corretiva-pagina
env -i PATH="$PATH" HOME=/tmp/prb-fix-home TMPDIR=/tmp/prb-fix-tmp \
  XDG_CACHE_HOME=/tmp/prb-fix-home/cache NODE_ENV=test DATABASE_URL= APP_DATABASE_URL= \
  NODE_OPTIONS="--require=$PWD/client/src/lib/limpezaAmbulatorialLotesDom/network-guard.cjs" \
  FRONTEND_DOM_OUT="$R" FRONTEND_DOM_REPORT="$R" \
  node client/src/lib/esteiraAmbulatorialCorretivaDom/run.cjs
```

Capturas novas fictícias/privadas: `sessao-b-resposta-a-bloqueada-ficticia.png` e `sessao-b-nova-leitura-ficticia.png`. Não prova autenticação/reautorização backend, parser, SQL, CAS ou homologação física. Os 29 checkpoints do painel foram reexecutados separadamente na revisão corrigida, não reutilizados como prova histórica do fix.
