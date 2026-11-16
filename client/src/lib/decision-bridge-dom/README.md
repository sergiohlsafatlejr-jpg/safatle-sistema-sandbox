# Ponte de decisões — regressão DOM offline

O runner monta componentes reais de Análise de Glosa, importação e Recurso Demonstrativo com transporte sintético, sem banco, backend ou IA real. As páginas de prova são identificadas como sintéticas e usam uma cópia versionada do CSS do build anterior. Isso não é homologação de produção.

No Node LTS/Linux, na raiz do repositório:

```bash
DATABASE_URL='' NODE_OPTIONS="--require=$(pwd)/client/src/lib/decision-bridge-dom/network-guard.cjs" node node_modules/vitest/vitest.mjs run client/src/lib/decisaoAnaliseBridge.test.ts client/src/lib/decisaoAnaliseBridgeDom.test.ts --no-cache --maxWorkers=1 --minWorkers=1
```

É necessário Chromium headless existente. Se não for localizado automaticamente, informe `DECISION_BRIDGE_CHROMIUM` com seu caminho local. `DECISION_BRIDGE_EVIDENCE_DIR` permite salvar JSON e capturas sintéticas em diretório privado escolhido; não use dados reais nas fixtures.

As provas distinguem aplicação confirmada, prévia, erro e replay; verificam contexto de hospital/convênio, filtro Sim/Não, campos somente leitura separados da defesa, exportação bloqueada no novo recorte e handlers retidos após mudança de escopo. O guard versionado proíbe rede externa, loopback e abertura de servidor. O runner não se conecta ao Portal.

A expectativa `nao_readonly_aceite_not_operational_and_old_defense` foi adaptada apenas à nova apresentação individual de `aceitar`: badge vermelho `Aceita`, origem `Decisão da análise (Não)` e Vlr Recurso zero não acionável substituem `Não marcado`. A fixture mantém flag operacional falsa e valor original 100; nenhuma importação ou mutation operacional é feita por essa apresentação. As verificações de decisão, motivo, data, defesa antiga, divergência e zero writes continuam presentes. A cobertura de valores/raw flags/KPIs e decisões JÁ importadas em modo legado está no runner `status-display-dom`.
