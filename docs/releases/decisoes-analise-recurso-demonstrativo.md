# Decisões da análise → Recurso Demonstrativo

## Regra e base

Em 13/11/2026, Sergio confirmou: **Sim para recurso; Não como glosa aceita**. A ponte é preparada em branch própria sobre a árvore aprovada da PR192 (`e98955a`, checkpoint `14bb2727`), preservando PR185, PR189 e PR191. Merge, sincronização e nova publicação dependem do aceite da revisão exata; esta preparação não autoriza operações com dados reais.

Origem e destino já usam o item canônico do demonstrativo. Não são criadas cópias de contas ou itens nem reprocessada a planilha. A entrega acrescenta a consulta da decisão registrada, orientação e motivo de aceite dos itens existentes.

## Comportamento entregue

Após **aplicação confirmada com novas decisões gravadas**, a análise guarda os metadados confirmados de hospital/convênio, atualiza itens e aceitos, invalida as sete famílias de leitura do destino e oferece **Abrir Recurso Demonstrativo**. Prévia, erro, divergência, replay sem nova aplicação ou resposta tardia de outro escopo não geram nova confirmação.

**A recursar (Sim)** consulta a classificação estrita `recursar`. A orientação da análise aparece em coluna própria, somente leitura, separada da justificativa operacional. **Glosa aceita (Não)** consulta a classificação estrita `aceitar`; os itens permanecem consultáveis em Glosas Aceitas da análise e podem ser conferidos no destino. `Avaliar`, vazio e classificações automáticas não são convertidos silenciosamente em Sim/Não.

A conferência não preenche defesa, não altera a flag operacional de aceite ou valores, não cancela recursos existentes e não cria, envia ou finaliza recurso. A classificação atual e o andamento operacional podem divergir; essa distinção está na interface.

## Escopo, navegação e segurança

Lista, count, resumo e detalhes por guia/item/motivo recebem o mesmo predicado de decisão combinado ao hospital, convênio, calendário e busca. As leituras filtradas mantêm autenticação, exigem permissão `visualizar` no hospital e validam o convênio, inclusive para administrador. Erros internos são sanitizados. Com filtro ativo, o fallback de detalhe para itens de envio é desativado; uma PK de resumo não é fabricada como identidade de vários itens.

URI e hospital são incorporados juntos: a página deriva síncronamente o novo recorte antes do efeito, limpa detalhes/editores e invalida handlers retidos por assinatura/geração. A alteração da URI no componente já montado e hospital carregado tardiamente não mantêm o filtro anterior nem abrem silenciosamente o modo legado. URI inválida, duplicada ou de outro hospital mantém aviso e bloqueios. Ajustes manuais persistem quando a entrada não muda; menus abertos no contexto antigo são invalidados.

No modo Sim/Não, edição, aceite, ações em lote, IA, lançamento manual e dossiê editável são bloqueados na UI e em handlers retidos. A orientação não alimenta editor ou gravação em blur/Enter. A exportação legada não aplica decisão; fica desabilitada nesse modo com aviso explícito. **Todos — modo legado** permanece disponível no contexto válido, com suas regras anteriores, e não equivale à exportação do recorte Sim/Não.

## Limites explícitos

Não existe proveniência durável por arquivo de decisões no schema atual. O filtro representa **decisão registrada atual**, inclusive decisões manuais, não o lote exato/permanente desta planilha. Decisões posteriores podem mudar a composição do filtro. O link preserva apenas hospital/convênio confirmados: período, busca e demais filtros da análise não são herdados. As contagens das duas telas podem diferir.

Valores, KPIs e status mantêm significado operacional legado; não são prova de envio ou aceite financeiro. O join operacional por hospital/guia/código já existente não foi redesenhado. Se houver múltiplas correspondências operacionais, os agregados podem divergir dos detalhes canônicos. Não se afirma ausência de duplicação de agregados em qualquer dado real: o demonstrado é ausência de nova cópia de fonte/PK e de nova escrita pela ponte.

Opções de competências, convênios e datas permanecem consultas existentes, sem filtro de decisão. Classificações automáticas existentes em Glosas Aceitas não são equivalentes ao filtro estrito de Não.

## Validação final

| Gate | Resultado |
|---|---|
| Vitest, seleção consolidada de 139 arquivos | **3.275/3.275 testes aprovados** |
| Node do legado 0145 | **165/165 aprovados**, offline |
| Node 0146 | **109/109 aprovados**, offline; nenhuma aplicação de migration |
| Build | Aprovado |
| `db:check` | Aprovado em ambiente sintético |
| `git diff --check` e artefatos imutáveis | Aprovados |
| TypeScript global | Continua falhando com **157 diagnósticos legados**, contra 157 da base; **zero novos/zero removidos** |
| DOM real offline da ponte | **35/35 cenários**, incluindo 12 de URI/hospital; zero erros do navegador |
| DOM do importador preservado | **44/44 cenários** |

A primeira bateria falhou apenas no whitelist do harness legado do dossiê ao encontrar o helper novo. Foi preservada; ajustaram-se somente imports/mocks de `useSearch` e `URLSearchParams`, sem alterar suas asserções. A expectativa exata de um teste backend legado também recebeu o contexto indeterminado que já era retornado pela base. Nenhum desses ajustes altera o modal de produto ou enfraquece autorização. A revisão independente revelou o defeito D1 de navegação; ele foi corrigido e comprovado pela mesma prova externa e pelos 12 novos cenários DOM, sem apagar a evidência histórica.

As fontes foram atestadas por hashes antes/depois da bateria completa. Testes usam dados sintéticos, sem banco real, IA real ou backend de negócio. Chromium opera offline com rede bloqueada inclusive loopback; capturas usam componentes reais e CSS copiado do build anterior, rotulado como sintético. Não são homologação do Portal. As contagens de cenários DOM já pertencem aos wrappers Vitest e não são somadas novamente à bateria.

## Preservações e próxima etapa

Schema, SQL, snapshots/journal, executores de migração, OCR192, helper global de IA, upload/Poppler, `ContratoDossieModal.tsx`, importador backend atômico, segredos e integrações permanecem intactos. Nenhuma DDL, reaplicação0146, tratamento de filas, importação real, IA real, alteração de perfis/valores ou publicação foi executada nesta ponte.

Após aceite da PR/SHA por Sergio: revalidar a árvore isolada correspondente; executar somente preflight de catálogo/contagens autorizado, sem dados individuais nem tratamento de filas; parar em incompatibilidade ou processamento ativo. Apenas então sincronizar/reiniciar quando seguro, salvar checkpoint e seguir o escopo de Publish expressamente autorizado. Checkpoint não comprova publicação.
