# Issue #187 — regressão DOM frontend offline

Harness adaptado do `run-dom.cjs` da auditoria de 5199039. Executa fontes originais em React 19, Radix, Sonner e React Query; somente a fronteira tRPC, auth, contexto de hospital e layout são sintéticos. XLSX gerados em memória. Não inicia backend, banco ou servidor, não executa IA nem usa navegador compartilhado. Chromium privado headless via pipe, DNS desabilitado e requests abortados. O guard local é carregado pelo executor e bloqueia inclusive sockets/listen/HTTP/DNS/fetch de Node e loopback. Nenhum path privado de relatório é necessário para executar.

Dependências já instaladas do projeto e Chromium local são pré-requisitos; não instalar nem alterar lockfiles durante esta validação. O runner faz bundle esbuild em memória em cada execução, sem cache. `--no-cache` documenta a intenção e é aceito pelo comando. Saída padrão mostra PASS/FAIL e RESULT; JSON e captura offline são gravados no diretório de evidências ou em diretório temporário, fora do repositório.

## Cobertura e contagem

São **44 cenários**: as 42 provas anteriores, sem alteração de suas asserções, mais duas provas dirigidas. Subetapas não são contadas como novos cenários nem somadas aos testes Vitest.

- `ttl_during_apply_keeps_inflight_guard_and_truthful_outcome`: exercita tanto sucesso quanto erro tardio após o TTL local terminar com apply já enviado. Verifica captura do payload/plano, exclusão de novas prévias/aplicações, controles de arquivo/convênio desabilitados, preservação da prévia, mensagem explícita de espera e tratamento do retorno. Usa clique DOM duplicado e handlers reais de apply/reanalisar retidos; não invoca handlers de arquivo/convênio durante busy, pois as 42 provas anteriores preservam suas guardas de invalidação explícita de escopo.
- `cancel_during_apply_warns_not_rollback`: verifica aviso visível **antes** de Cancelar, Escape e X; fechamento/cancelamento lógico, mutation ainda pendente e descarte de respostas/handlers antigos após reabertura. Fechar não é abort nem rollback, e a aplicação pode concluir no servidor.

Expiração antes do envio continua bloqueando apply. TTL/atomicidade no servidor não são provados pelo relógio nem pelos resultados sintéticos deste harness. Uma aplicação em curso deve aguardar o retorno, salvo fechamento, mudança explícita de escopo ou desmontagem, que mantêm as guardas anteriores.

## Reprodução isolada

Usar o PATH real e executável Node local, sem carregar `.env`. Exemplo desta worktree, com terminal ancorado no diretório autorizado e subprocesso com cwd explícito:

```sh
cd /home/ubuntu/hospital_file_manager
python3 - <<'PY'
import subprocess
root = '/home/ubuntu/safatle-issue187-validation'
node = '/home/ubuntu/.nvm/versions/node/v22.13.0/bin/node'
path = '/home/ubuntu/bin:/home/ubuntu/.local/bin:/home/ubuntu/.local/share/pnpm/bin:/home/ubuntu/.nvm/versions/node/v22.13.0/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
base = ['env', '-i', 'HOME=/home/ubuntu', f'PATH={path}', 'DATABASE_URL=']
guard = root + '/client/src/lib/issue187-dom/network-guard.cjs'
runner = root + '/client/src/lib/issue187-dom/run-dom.cjs'
for mode in ['red', 'green']:
    env = [f'ISSUE187_DOM_EVIDENCE_DIR=/home/ubuntu/reports/issue187/frontend/final-dom-{mode}']
    if mode == 'red':
        env += ['ISSUE187_DOM_GIT_REF=c6393323c5ac94adb37e890494915061af9abc0e', 'ISSUE187_DOM_EXPECT_RED=1']
    subprocess.run(base + env + [node, '--require', guard, runner, '--no-cache'], cwd=root, check=True)
# Entrada Vitest focada: 1 teste agregador, não mais 44 testes unitários.
subprocess.run(base + [f'NODE_OPTIONS=--require={guard}',
    'ISSUE187_DOM_EVIDENCE_DIR=/home/ubuntu/reports/issue187/frontend/final-dom-vitest',
    node, 'node_modules/vitest/vitest.mjs', 'run',
    '--config', 'client/src/lib/issue187-dom/vitest.config.mts', '--no-cache'],
    cwd=root, check=True)
PY
```

Em outro ambiente, ajustar somente worktree, PATH e executável Node para os caminhos locais reais. `ISSUE187_DOM_CHROMIUM` pode indicar um executável Chromium local alternativo. RED tem sucesso operacional apenas se houver regressões demonstradas; o JSON/log registra as asserções falhas, não aprovação da base. A comparação substitui diálogo, página e extrator pelo conteúdo da referência Git, sem checkout/reset/stash e sem modificar fontes. As primitivas UI e dependências permanecem da worktree atual. O teste Vitest `importarDecisoesGlosaDom.test.ts` é a entrada para a suíte GREEN e exige os nomes das duas regressões novas.

Trocas durante pendência usam props reais, file input real ou handlers reais retidos via internals React (caso síncrono difícil de alcançar com controles visualmente desabilitados); não substituem a implementação do diálogo. `capture()` pode reter wrapper interno Radix de `onValueChange`, e esse wrapper não é prova inequívoca de retenção do callback original do Select do produto.

## Captura suplementar e limites

`page-dialog-synthetic-offline.png` captura o DOM durante apply, antes do fechamento no caso F2. O rótulo do fixture acima do diálogo é **PRÉVIA SINTÉTICA — sem dados reais, sem publicação**. Os pixels vêm diretamente do Chromium, sem retoque, PIL ou IA; nenhum layout do produto é modificado para a captura. CSS é **sintético de teste**, não valida responsividade nem constitui homologação visual. JSON e asserções DOM são as evidências funcionais principais.

Não comprova router HTTP, transação backend ou persistência em banco. Plano/atomicidade/TTL no servidor devem ser testados pelo backend separadamente. Não executar build full, tipos, DB/BI/OCR/Dossiê, instalação, commit, PR, push, merge ou publicação como parte desta reprodução focada.
