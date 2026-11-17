# Reconciliação #194 — decisões no Demonstrativo

Base: `7ffcac3f9ae9e7bcadb2a5b759738e5cdc3b65c9`. Fonte: `github/pr194-review`, `8de32cf63cbb1ea70e1bc401a14a5ee6ba0c9413`. Branch: `reconcile/pr194-decisoes-demonstrativo`. Entrega local, sem push, merge ou publicação; aceite humano final de Sergio continua necessário.

## Delta útil e invariantes

O filtro operacional Todas/A Recursar/Glosas Aceitas/Pendentes e os KPIs clicáveis filtram tabela, detalhes e Excel. O resumo mantém hospital, convênio, período e busca, sem o novo filtro. “A Recursar” é potencial, não criação ou envio de recurso. O filtro estrito `decisaoAnalise` e a conferência somente leitura de #193/#195/#196 permanecem independentes.

A página reutiliza o diálogo seguro de importação de decisões, remontado por usuário e contexto. A importação herda hospital/convênio, não os demais filtros da página. Somente aplicação nova confirmada invalida glosa, Demonstrativo, recursos e dossiê. Cancelamento não equivale a rollback; respostas tardias e handlers retidos não operam no novo escopo.

Excel separa decisão, motivo do aceite, orientação da análise e defesa. Aceitas continuam com recurso exibido/exportado zero. Importar Sim/Não não altera `recurso_status`, FK, flags, valores ou defesa; parser, token, TTL, replay e serviço de importação não foram modificados. Apenas uma ação operacional explícita pode criar recurso.

Edição explícita da defesa sincroniza o motivo e preserva FK/status enviado, deferido e indeferido, inclusive sem FK. O fallback descritivo de orientação em cinco leituras de lote/XML não muda elegibilidade, reserva nem status. Preflight bloqueia lote com aceite antes de legado/storage/XML, sem ocultar a origem aceita e ressuscitá-la pelo fallback. Seleção/reserva continuam exigindo `recurso_criado`, ausência de FK, escopo e ausência de aceite.

### Corretiva R1 — defesa apagada

A revisão independente do SHA `748fd4fd0ead9804318f8fa3b3bf280fa6c1086b` reproduziu defesa manual apagada sendo recuperada pela cópia em `classificacao_motivo`. As cinco projeções agora permitem orientação somente quando `justificativa_recurso IS NULL`. String vazia (inclusive espaços SQL após TRIM) permanece vazia: não apaga orientação/decisão nem promove silenciosamente o texto antigo a defesa. Não há DDL nem mudança de elegibilidade, flags, status, FK, escopo, reserva ou transação.

O contrato manual do router é `z.string()`, sem `nullable`; o serviço recebe string e grava `''` ao apagar. NULL não é uma remoção aceita por esse fluxo: a tentativa direta falha antes de escrever. Mantém-se NULL como ausência para o fallback legado, sem migração/backfill ou inferência sobre a origem de dados históricos. Caso outro escritor passe a representar remoção por NULL, precisará preservar o marcador vazio explícito; não se pode distinguir os dois históricos apenas olhando uma coluna nula.

`reconcilePr194DefesaApagada.test.ts` executa salvar/exportar reais, cinco SQLs reais em memória e prefixo AST real do XML com preflight, mais a expressão real do campo ANS. O teste para antes de metadados/artefato/envio. Fixtures issue163/issue182 recebem campos nulos e o helper real ausente na extração; assertivas e proibição de escritas dos consumidores são preservadas. A prova issue182 de rejeição XML usa fundamentação nula no item do escopo, pois o novo caminho filtra itens externos antes da projeção. Evidências, resultados da reprodução exata e limites da corretiva ficam no relatório sanitizado `CORRECAO-R1.md` fora do Git.

## Validação offline em 17/11/2026

- 24 suítes focadas: **533/533 testes**, incluindo o wrapper DOM #194 (**15/15 cenários**).
- DOM originais, com assertivas intactas: **3/3 suítes**; #193 **35/35**, #195/#196 **18/18**, issue187 **44/44** cenários; nenhum erro de página.
- `git diff --check`: aprovado.
- `server/recursoLoteEnvioRouter.test.ts`: falha **legada de coleta**, zero testes; mock `./db` não exporta `getRawPool`. Reproduzida separadamente na baseline intacta e na reconciliação, com mesma pilha em `atendimentosHopDiarioService.ts:324`. Não corrigida fora do escopo e não contada como aprovação.

Execuções com Node 22, `env -i`, `DATABASE_URL=''`, JWT sintético, TZ `America/Sao_Paulo`, `NODE_OPTIONS=--require=/home/ubuntu/reports/issue168/network-guard.cjs` e dependências por symlink. DOM usa Chromium privado via pipe, guard próprio e interceptação de requisições; nenhum backend/banco real. Os runners DOM originais permanecem intactos. O wrapper novo aceita `PR194_EVIDENCE_DIR` e `PR194_PRIVATE_DIR` explícitos, usando diretório temporário isolado quando omitidos.

Logs detalhados e evidências sintéticas ficam fora do Git, no diretório privado da validação. Relatório sanitizado: `reports/reconcile-pr184-pr194/pr194/IMPLEMENTACAO.md` no workspace de entrega.

## Não portado / limites

Não portar a precedência da fonte que ignorava flag de aceite, promoção de status na importação, orientação como defesa de editor, motivo no lugar do autor, retorno aceite→pendente ou fallback que contorne preflight. Não substituir recursos integrados da base por patch contra branch antiga.

Somente seis arquivos de produto, testes/harness específicos e esta documentação. Sem schema/Drizzle/migrações, importador protegido, configuração/automação/Docker/helpers IA. Sem acesso à worktree #184, integração de seus commits, banco real, IA, rede externa, ERP, SMTP ou dados reais. Sem restart, checkpoint, Publish ou qualquer operação remota. Build e tsc global não executados nesta entrega; validações globais e composição ficam com o parent. Fixtures transacionais/MySQL/TiDB não demonstram homologação física TiDB ou implantação.
