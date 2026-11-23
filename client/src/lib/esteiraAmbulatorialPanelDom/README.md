# DOM offline — integração do painel ambulatorial PR228/229

Compila **somente** `EsteiraAmbulatorialPanel.tsx` real e suas dependências frontend. React, TanStack Query, componentes UI/Radix e navegação são reais. Apenas transporte tRPC/toasts e Select são fronteiras sintéticas; não importa App, página principal, router, banco, worker ou serviço.

`run.cjs` usa Chromium próprio `/usr/bin/chromium`, `pipe:true`, perfil privado, sem servidor HTTP/porta. Bloqueia resolução de hosts e aborta toda requisição da página; encerra o browser em `finally`. Dados e XML são inteiramente fictícios, não representam pacientes nem envio real. Não instala dependências.

Execução preparada na revisão de 23/11/2026:

```bash
cd /home/ubuntu/hospital_file_manager
cd /home/ubuntu/safatle-pr228-229-corretiva-20261123-1914
bash /home/ubuntu/private/pr228-229-corretiva-20261123-1914/panel-integration/testar.sh
```

O wrapper utiliza `env -i NODE_ENV=test`, PATH Node22 existente, quatro DB URLs vazias, `NODE_OPTIONS=--require=/home/ubuntu/private/pr220-corretiva-20261123/network-guard.cjs` e HOME/cache/TMP próprios em `panel-integration`. Alias curto privado `pr228-panel-tmp` é necessário para limite de socket Unix do Chromium.

Cobertura: importação padrão/XML puro sem envio; envio sem checkbox/protocolo real bloqueado; payloads manuais dos três endpoints; snapshots humanos originais; justificativa com/sem envio e retenção IPASGO; fetching/error/placeholder; cache ABA e submit mesmo tick; seleção/filtros/refresh; troca hospital; serialização/duplicados; callbacks tardios sucesso/erro vs contexto/modal novos; leitura `arrayBuffer` tardia e protocolo/consentimento não herdados.

Logs/evidência ficam exclusivamente na saída privada `PANEL_DOM_OUT`. Esbuild/DOM **não são** TSC/build global, validação da transação/autorizações backend, homologação física, transmissão RPA/TISS ou deploy. A revisão exata e verificações finais pertencem ao coordenador; Sergio é o aprovador humano obrigatório.
