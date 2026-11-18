# Frontend — protocolo estruturado e Recursar marcados

O runner compila a página **real** `RecursoGlosaDemonstrativo.tsx` e os componentes UI locais, substituindo exclusivamente hooks tRPC/autenticação/hospital/roteamento/toast e diálogos externos por dados inteiramente sintéticos. A mutação é um Promise local; não chama backend, banco, IA ou portal.

```bash
cd /home/ubuntu/safatle-glosas-protocolo-recursar-frontend
DATABASE_URL='' \
NODE_OPTIONS='--require /home/ubuntu/reports/issue168/network-guard.cjs' \
GLOSAS_PROTOCOLO_RECURSAR_EVIDENCE_DIR='/home/ubuntu/reports/glosas-protocolo-recursar/frontend' \
/home/ubuntu/.local/share/pnpm/.tools/pnpm/10.4.1/bin/pnpm exec vitest run \
  client/src/lib/glosasProtocoloRecursar.test.ts \
  client/src/lib/glosasProtocoloRecursarDom.test.ts
```

Node 22; Chromium instalado em `/usr/bin/chromium`. Evidências precisam de diretório absoluto explícito. Chromium é offline, service workers bloqueados e todos os pedidos são interceptados; apenas três arquivos locais em `fixture.invalid` são atendidos. Nunca inicia serviço. `build.mjs` é allowlist explícita no commit apesar do ignore global `*.mjs`.

Cobertura: protocolo exato sem trim/coerção, zeros e espaços preservados, maxlength 50 (coluna legado `demonstrativo.protocolo`); encaminhamento para listagem, detalhes das três abas, exportação e mutação; seleção mista com pago/vinculado/conflito/contrato ausente excluídos; confirmação e cancelamento; resultado quantitativo positivo, zero informativo, erro sanitizado e COMMIT potencialmente incerto sem retry; respostas/closures descartadas por hospital, convênio, competências, datas, busca, protocolo, URI, decisão e aba; carregamento, fetching, error, placeholder, ausência de dados e pending; seleção invisível descartada; PKs inválidas não selecionáveis; limite específico de 500 sem truncar; conferência somente leitura e transição operacional explícita; XML informativo somente leitura; orientação textual, recebimentos e Glosa acatada não alterados.

Ações individuais legadas permanecem. A antiga ação em lote “Voltar p/ recurso” foi substituída por confirmação protegida de Recursar marcados. As demais ações em lote mantêm o limite legado de 5000; **o novo endpoint exige 1..500**. Mais de 500 marcados desabilita recursar, mesmo se parte da seleção for inelegível; reduza explicitamente a seleção.

Enquanto o frontend estiver separado da branch backend, apenas o cliente da nova procedure usa cast restrito `unknown` para contrato Input/Output explícito. Na integração, preferir `utils.client.faturamentoUnificado.recursarItensMarcadosDemonstrativo.mutate(input)` inferido e remover somente esse adaptador/types temporários. Não há `any` novo para mascarar tipagem. O backend deve suportar protocolo nas quatro leituras e no exportador antes de liberar a combinação; publicar este frontend sozinho não é autorizado.
