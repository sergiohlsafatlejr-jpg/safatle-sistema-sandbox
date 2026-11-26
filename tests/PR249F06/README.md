# PR249F06 — regressões DOM offline

**Estado: somente preparado; não executado pelo agente F06.** Este harness não é SSR, `renderToStaticMarkup`, inspeção de strings do componente nem extração isolada de callbacks. `entry.tsx` importa o `TabelasPreco.tsx` produto real e monta-o por `ReactDOM.createRoot`, com React e React Query reais. Os controles HTML disparam eventos DOM que passam pelos handlers React; dois casos adicionais retêm os handlers reais instalados no DOM para testar closures antigas.

## Fronteiras e isolamento

`boundaries.tsx` simula explicitamente tRPC, contexto de hospital, DashboardLayout, catálogo periférico, toast e os primitivos UI. O tRPC mock usa `useMutation` real, com promises controladas para resolver/rejeitar requests em qualquer ordem. O catálogo/backend/autenticação/storage reais não são carregados. Os modelos e definições shared usados pelo produto continuam reais, somente leitura. FileReader pode ser retido, mas a leitura liberada usa o FileReader nativo do DOM. Todos os arquivos são sintéticos.

`build.mjs` aplica allowlist de fronteiras e rejeita backend/SDK/DB no bundle. Gera JS e HTML autocontidos em diretório de saída privado explicitamente fornecido, fora da fonte. Não hospeda HTTP nem faz requests de rede. O HTML tem CSP `default-src 'none'`, `connect-src 'none'` e script inline local. O harness bloqueia e registra tentativas fetch/XHR. O runner Python abre somente `file://` local em Chromium headless, sem appserver nem servidor de testes; não roda JS pela rede.

**O agente F06 não executa build/Node/Chromium/testes. O parent precisa envolver os dois comandos abaixo no seu runner `env -i`, guard de credenciais/SDK/filhos, namespace de rede sem interfaces externas, fontes/deps RO e serialização.** `PR249F06_ISOLATED=1` é um opt-in fail-closed, não uma prova de isolamento. A configuração de guard existente pode precisar permitir este build e o processo Chromium explicitamente; não remova o guard para obter execução. Nenhuma dependência deve ser instalada.

Com o clone integrado como diretório corrente, dependências já disponíveis montadas RO e saída privada RW:

```sh
# Valores e comandos internos do runner, NÃO execução fora dele.
PR249F06_ISOLATED=1 PR249F06_DEPS_ROOT=/caminho/node_modules \
  node tests/PR249F06/build.mjs /saida/privada/PR249F06
PR249F06_ISOLATED=1 \
  python3 tests/PR249F06/run.py /saida/privada/PR249F06 --chromium /usr/bin/chromium
```

O build resolve esbuild/deps pelo caminho explícito, sem symlink/escrita no clone e sem mudar package/lock/config. O runner escreve `dom-final.html`, `chromium.log` e `evidence.json`; termina com código não-zero se faltar evidência, houver erro de setup/runtime/rede, caso falho ou Chromium falhar. Limites: 30s de virtual time e 90s de wall time. A suíte Vitest padrão não inclui este harness; o parent precisa executá-lo como gate DOM separado.

## Casos preparados

1. Respostas B→A fora de ordem e erro antigo: não substituir preview/delta nem limpar confirmação atual.
2. Objetos File com metadados iguais, retorno A→B→A e resseleção do mesmo objeto exigem request/revisão novos.
3. Invalidar antes da leitura B terminar; handlers antigos de importar/confirmar não podem consentir/publicar seleção nova.
4. Leitura velha não dispara transporte; erro da leitura corrente bloqueia importação.
5. Hospital A→B→A, convênio e escopo catálogo/convênio invalidam preview e checkbox.
6. Categoria/modalidade IPASGO, tipo, modelo, atualização, separar, substituir, data e modo de vigência invalidam imediatamente.
7. Unimed lote→planilha: o callback antigo do modo anterior não reaparece no novo modo.
8. Cancelar e Escape, fechar/reabrir: success/error antigos descartados.
9. Unmount/remount: callbacks e handler de importar anteriores não publicam nem reaparecem.
10. Desmarcar a confirmação revoga consentimento até para closure de importação anterior.
11. Importação legítima: conteúdo, formato, nome, escopo, modelo, categoria, modo e opções são exatamente os do preview, sem releitura, com lista das datas confirmadas; sequence/fingerprint não vão para backend.
12. Unificar sem data bloqueia; novo preview libera vigência única; retornar às datas da planilha exige nova confirmação.
13. Gates positivos de delta/sem alterações/erros/retroativos preservados e recuperação por preview novo válido.
14. Arquivo acima de 20 MiB: rejeição explícita, sem bypass de importação quando não há preview.

Não há prova de aprovação visual dos componentes Radix, integração tRPC/auth, parser/writer real, banco, concorrência distribuída ou QA #248+#249. Esses são limites deliberados do achado exclusivamente UI.
