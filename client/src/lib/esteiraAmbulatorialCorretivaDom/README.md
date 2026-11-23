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
