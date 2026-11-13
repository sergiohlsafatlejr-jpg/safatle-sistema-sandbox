# Issue188 — OCR contratual: integridade, escopo e efeitos explícitos

**Nova base exata autorizada:** `fd6737446431a0c1aa25251d77d4d7e2ae319c07` (release isolada PR185/PR189/PR191). **Proveniência OCR:** somente OCR3656903 + corretiva PR190 `d0ae8cd44fa2f190a1847b3f6daae618fa4efba5` + ajuste dedicado de modelo/caminho. **Nova branch:** `fix/issue188-ocr-model-fd67374`. Sergio é o único aprovador obrigatório; este guia não autoriza merge, dados, IA ou publicação.

## Escopo e preservações

Preservados OCR individual/lote, os botões recebidos e reanálise de cláusulas. Corrigidos somente leitura/persistência/identidade/resultados OCR, concorrência da página e compatibilidade da geração do dossiê. Não foram alterados `ContratoDossieModal.tsx`, helper de produto da Issue182, `contratosConveniosDossieService.ts`, upload/chunks/Poppler, core/LLM/storage, BI/Logo, schema/journal/migrations, dependências ou bootstrap.

O corpo PDF anterior à seção OCR permanece idêntico, exceto imports mínimos. Fixtures legadas ganharam suporte às novas dependências: os vinte cenários/91 chamadas assert do harness182 e os cinco nomes/18 chamadas expect do router182 permaneceram textualmente idênticos. A fixture `sem_texto` explicita zero PDFs; o mock conta pendentes após os filtros reais, com seis provas adicionais de agregado/isolamento/fronteira79/80. Mocks dos testes novos são próprios, sem dependência da ordem de outra suíte. O caminho de guard preexistente do harness182 foi preservado; nenhuma fonte nova introduz caminhos privados.

## Leitura e vínculo do PDF

Antes de storage/IA, exige gerenciar, contrato/documento do mesmo estabelecimento e comparação das versões. Valida namespaces produzidos pelo upload, MIME, tamanho, SHA256 e assinatura PDF. Usa bytes obtidos pelo helper autorizado; não envia URL de storage ao modelo.

O parser PDF já instalado roda isoladamente, separado do upload/Poppler, e verifica a quantidade real de páginas. PDFs cifrados, reparados ou com diagnóstico são recusados. Resposta deve finalizar normalmente, ser JSON estrito e conter cada página na ordem, numerada, declarada completa e com texto transcrito próprio. Resumo/pontos não são convertidos em texto para fabricar sucesso. Ausência, duplicação, ilegibilidade, truncamento, ordem errada ou schema divergente impedem gravação como OCR integral.

**`integral` valida cobertura estrutural e declaração do modelo frente ao parser, não fidelidade semântica/acurácia física.** Não houve IA com PDF real nesta tarefa.

## Persistência e incerteza

Após IA, transação bloqueia contrato/documento, revalida fingerprints e faz UPDATE comparando versão/estado/origem. Exige uma linha atualizada, readback completo e reconhecimento do COMMIT antes de apresentar persistência confirmada. Texto/pontos ficam disponíveis ao indexador existente; OCR não sobrescreve preços históricos nem executa sincronização financeira automaticamente.

Rollback confirmado preserva o estado anterior e informa falha/cancelamento. ACK perdido de COMMIT/rollback não vira falso zero: retorna `status:incerto`, `persistido:null`, efeitos totais desconhecidos e contagens separadas de confirmados/incertos/não iniciados. Lote para na primeira incerteza. Falhas omitem texto/pontos legados do envelope, sem truncar ou reescrever documentos.

Quarentena tem cem slots **process-local, não duráveis/distribuídos nem preservados após reinício**; não exclui custos concorrentes entre réplicas. Não há TTL/eviction liberando retry incerto. Reentrada é somente leitura, sem IA/storage/UPDATE, sem declarar autoria do commit. Liberação depende de pós-estado exato/renovação; a chamada reconciliadora continua incerta e a ação posterior é separada. Divergência não recebe reparo automático.

Releitura pós-transação usa a sessão/pool original fora do callback; pode reutilizar conexão física. **Não foram comprovados conexão física nova, leitura canônica de nó/réplica, isolamento ou recuperação em TiDB.** Readback dentro da transação não é reconhecimento de COMMIT.

## Página e dossiê intacto

A página congela hospital/contrato/documento/lista/UUID e confere referência, identidade, frescor e eventos do cache no handler. Promessa originária mantém lock compartilhado da Issue182. Fechamento, mudança de escopo, unmount, interrupção e timeout de acompanhamento não soltam lock backend pendente. Resposta antiga não altera outro hospital/contrato nem gera toast fora da origem; invalidação é direcionada à base originária.

Sucesso exige identidade/flags exatas; lote exige contagens e resultados individuais coerentes. Fallback, erro, parcialidade e incerteza têm aviso próprio. Interromper acompanhamento **não cancela fisicamente IA/HTTP nem desfaz commit**.

`gerarDossieIA` deixa de executar OCR implícito que ocultaria efeitos no modal preservado. Faz preflight somente leitura das pendências; havendo PDF pendente, exige ação explícita na página. Após atualizar os documentos, gerar dossiê é uma segunda ação. Sucesso mantém `{dossie,geradoComIA,salvo,motivo}` na raiz; erro sanitizado não afirma desfazer OCR confirmado em ação anterior.

## Limites e readiness

| Controle | Limite desta revisão |
|---|---:|
| PDF admitido no OCR | 2 MiB e 2 páginas |
| Lote OCR | 5 PDFs, 10 MiB e 10 páginas |
| Prazo lógico documento/lote | 90 s/150 s |
| Acompanhamento frontend | 185 s, sem cancelamento upstream garantido |
| Parser | 10 s, heap de 128 MiB e saída limitada |
| Texto/resposta JSON | 160.000/256.000 bytes |
| Slots locais ativos/incertos | 100 |

**Não reduz os limites existentes de upload.** PDFs maiores continuam pendentes, sem gravação parcial, exigindo solução ampliada aprovada. Limites são de admissão, não capacidade homologada do modelo.

O helper global herdado continua byte-identicamente como recebido. Por autorização específica de Sergio, a invocação **padrão somente do OCR** passa ao adaptador `contratosOcrIssue188Model.ts`, sem alterar análise de cláusulas/dossiê ou qualquer outra funcionalidade de `server/_core/llm.ts`. Injeções internas de testes preservam a fronteira PDF verificado, mas não representam o payload externo.

### Compatibilidade isolada de modelo e entrada

Os catálogos atuais do projeto e técnico foram consultados somente via GET, sem documentos ou geração. `gemini-2.5-flash` não foi listado. A revisão prepara explicitamente **`gpt-6.1-sol`**, listado em ambos os catálogos com visão/JSON schema, `reasoning: {effort:"high"}` e `max_completion_tokens:16384`. Sem `max_tokens`, temperature, top_p, tools, streaming, seleção automática, retry ou fallback. Preços do catálogo técnico consultado em 12/11/2026: US$2/US$10 por milhão de tokens de entrada/saída; isto não mede custo por documento.

Cada tentativa consulta o catálogo atual da origem HTTPS canônica do projeto, sem cache, antes de renderizar ou enviar conteúdo à IA. Catálogo é limitado a 512 KiB/10 s, com rejeição de ausência, duplicidade, estrutura inválida, capacidades explicitamente negativas e depreciação. Metadados ausentes do catálogo de projeto não são fabricados. Requests/respostas recusam redirects, HTML, erro em HTTP200, modelo retornado divergente e leitura excessiva. O catálogo comprova listagem, não sucesso da geração.

Deadline usa relógio monotônico além do timer: confere os prazos antes/depois das esperas e antes de renderizar/enviar, inclusive quando o event loop atrasa o callback. O teto de catálogo permanece 10 s, e o orçamento de documento permanece 90 s. Expiração provoca aborto lógico/HTTP, não permite iniciar a etapa seguinte e não se torna sucesso por promessa já resolvida.

O modelo do request permanece fixo. A resposta pode usar o ID exato ou `response_model` explicitamente validado na mesma entrada selecionada do catálogo daquela tentativa. Alias vazio/malformado, alias de outra entrada ou ID de outro modelo falham fechado; nenhum alias promove fallback ou troca o modelo solicitado. O catálogo consultado não demonstrou um alias real; esse contrato foi exercitado apenas por mocks.

O PDF protegido é renderizado localmente em **páginas PNG integrais do MediaBox, em ordem**, com proporção preservada, sem recorte ao CropBox e sem enviar PDF direto ou URL de storage ao provedor. Usa subprocessos independentes dos pipelines preservados de upload/Poppler: `pdfinfo` confirma novamente a contagem; `pdftoppm` emite PNG por stdin/stdout, sem shell, arquivos temporários ou ambiente/segredos herdados. Requer `/usr/bin/prlimit`, `/usr/bin/pdfinfo` e `/usr/bin/pdftoppm`; ausência/falha recusa a operação, não instala nem desativa limites.

Contagem: 2 s/16 KiB. Renderização: até 12 s por página, 24 s total, CPU12 s e espaço de endereços512 MiB por filho; sem arquivos/core. PNG RGB8 não interlaçado: até4 MiB/3.000px/9 milhões de pixels por página, CRC de todos os chunks e descompressão/scanlines limitadas. Data URLs totais até11,2 MB; request até14 MiB. JSON mantém o teto256.000 bytes e validação de cobertura/transcrição da Issue188. Resposta incompleta/truncada não se torna sucesso só porque modelo ou renderer foram aceitos.

Abort/deadline encerra o processo local e o cliente HTTP; **não prova cancelamento físico da inferência ou ausência de cobrança pelo provedor**. A fidelidade semântica da transcrição não é provada pela declaração `completa` ou pela validação estrutural. Persistência, CAS/readback e incerteza do COMMIT da revisão anterior permanecem intactos.

**Readiness comprovado apenas neste host com PDFs sintéticos.** Não foram comprovados binários/limites no container publicado, acurácia, latência/custo ou compatibilidade efetiva da geração. Nenhuma IA real foi executada. Não considerar OCR homologado/operacional apenas pelos testes; promoção exige pré-checagem do runtime, e piloto real requer autorização específica separada.

## Validação da revisão original `d0ae8cd`

Node 22, `DATABASE_URL=''`, segredos fictícios, rede externa bloqueada e sem iniciar backend:

- **2.796 testes Vitest em 124 arquivos aprovados**; seleção/logs preservados.
- **165 testes Node do legado 0145 e 109 offline da 0146 aprovados**, sem qualquer apply/migração.
- Build, `db:check` com URL sintética, diff e artefatos imutáveis aprovados.
- TypeScript global mantém **157 diagnósticos legados, zero novos**, comparado com baseline nas mesmas dependências privadas. Não é tsc global limpo.
- Revisão independente: **20/20 provas novas** de COMMIT/rollback desconhecidos, reentrada, omissão de legado e cleanup, com wire próprio, serviço/parser/Drizzle reais e integrações sintéticas. Não somar probes à bateria nem chamá-los de TiDB físico.
- Primeira bateria: 41 falhas de mocks/dependências de fixtures e 3 diagnósticos da fixture, preservados. Ajustes exclusivos dos testes, sem enfraquecer asserções; repetição completa passou.

Reconfirmação final: **6/6 testes de router serializado e 64/64 cenários DOM aprovados**, com payload real do router sobre serviço/wire sintéticos e hashes finais conferidos. DOM usa React/Radix/TanStack/componentes reais, backend/contexto/transporte sintéticos e CSS de teste identificado; zero erros JS, requests e downloads. Captura não é homologação visual do Portal. Essas reconfirmações não se somam novamente ao Vitest.

## Reprodução e liberação

Na raiz do repositório, com Node22/Chromium instalados, o harness DOM roda sem servidor:

```bash
GUARD="$PWD/client/src/lib/contratosOcrIssue188Dom.networkGuard.cjs"
env -i HOME="$HOME" PATH="$PATH" DATABASE_URL='' \
  NODE_OPTIONS="--require=$GUARD" \
  node client/src/lib/contratosOcrIssue188Dom.harness.cjs
```

Testes router/serviço usam mocks próprios e guard de rede efetivo. Guard DNS/loopback estrito requer configuração Vitest offline sem resolução de localhost; não liberar rede para contornar setup. Não executar OCR/IA real como smoke.

A nova PR parte da branch oficial de release `release/pr191-tidb-previa-isolada`/fd67374, preservando **PR185, PR189 e PR191**. O patch de OCR não altera os quatro arquivos canônicos da PR191 nem o importador/modal de decisões. A PR190 original permanece separada, sem merge. Não promover sua antiga base3656903/c639332 ao WebDev. Promoção/revalidação/checkpoint/ativação dependem de aceite de Sergio para SHA/escopo e dos gates aplicáveis. Nenhum merge/checkpoint/Publish OCR, dado real, DDL/reaplicação0146, segredo ou integração foi executado nesta corretiva.

## Validação do ajuste de modelo/caminho

A bateria herdada do ajuste de modelo em base d0ae8cd aprovou 2.984 testes, mas não é a validação desta nova base. A revisão independente encontrou duas lacunas do adaptador: timer atrasado e alias de resposta autorizado no catálogo. Os dois pontos foram corrigidos nesta nova branch; **248 testes focados em cinco suítes passaram**, incluindo fronteira do serviço padrão, sem alterar o helper global ou as guardas de persistência. As duas frentes de revisão inicialmente iniciadas nesta base foram interrompidas sem conclusão; não constituem pareceres independentes aprovados da nova árvore.

A bateria final sobre **fd67374**, Node **22.23.4 LTS**, dependências privadas equivalentes à baseline, `DATABASE_URL=''`, autenticação sintética e rede bloqueada, aprovou:

- **3.065 testes Vitest em 132 arquivos**, incluindo as suítes `server/importDecisoesGlosa*` e o agregador DOM de decisões Excel.
- **165 testes Node do legado 0145 e 109 offline da 0146**, sem execução de migração ou conexão de banco.
- Build, `db:check` com URL sintética, diff e prova de imutabilidade aprovados.
- TypeScript global continua com **157 diagnósticos legados, zero novos e zero removidos**, comparado com a release fd67374; não é `tsc` global limpo.
- Reconfirmação DOM offline: **64/64 cenários OCR e 44/44 de decisões Excel**, fonte atual montada, zero requests/downloads/erros JS no OCR. Os 248 testes focados e cenários DOM não devem ser somados novamente à bateria.

Os hashes dos arquivos de produto testados foram conferidos antes do commit. O port difere do OCR preparado anteriormente apenas nos dois testes/adaptador de modelo e nesta documentação. ContratoDossieModal, helper global, upload/chunks/Poppler existentes, serviço de dossiê e BI/Logo permanecem byte-identicamente à base. Os arquivos canônicos da PR191 e a árvore das PR185/189 são preservados; não houve reexecução do teste físico TiDB nesta frente, porque não houve alteração do importador.

Catálogos técnico/projeto foram consultados somente para metadados; a consulta técnica final confirmou visão, JSON schema e reasoning do modelo escolhido. **Nenhuma geração/OCR real, documento real, consulta/escrita no banco de produção ou homologação de acurácia foi executada.** Readiness dos binários no deployment e piloto real continuam pendentes e exigem autorização específica.

Nenhuma montagem de arquivos para testes representa merge Git, sincronização WebDev ou checkpoint. A nova branch/PR deve ser apresentada ao Sergio pelo SHA exato para aceite antes de qualquer promoção. **WebDev permanece no checkpoint dca698fd**, com árvore fd67374 e sem OCR.
