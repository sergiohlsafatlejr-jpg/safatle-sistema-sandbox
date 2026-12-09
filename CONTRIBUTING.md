# Guia de Contribuição — Portal Safatle

Este guia orienta quem vai trabalhar no repositório `sergiohlsafatlejr-jpg/safatle-sistema`. Ele cobre a preparação do ambiente, o fluxo obrigatório de branch e Pull Request, os testes esperados, o processo de banco de dados e as regras de segredos e de dados hospitalares. A visão geral do sistema, os módulos e a estrutura de pastas estão no [README.md](README.md).

> **Regras inegociáveis:** nunca faça push direto em `main`. Nunca execute `pnpm db:push` ou `pnpm db:migrate` contra produção. Nunca registre credenciais ou dados de pacientes no repositório, em Issues, em PRs ou em logs.

---

## 1. Papéis e aprovação

| Pessoa | Papel |
| --- | --- |
| **Sergio** | Único aprovador obrigatório das PRs. É o responsável final por prioridades, ações destrutivas, migrações e liberações em produção. |
| Danilo e Paulo | Desenvolvem em branches próprias e podem fazer revisão técnica opcional, que não substitui o aceite de Sergio. |
| Agentes de IA / Automação | Apoiam implementação, análise, testes e coordenação em branches próprias e Pull Requests. Só executam ações em produção com autorização específica de Sergio. |

A aprovação de uma PR vale para o escopo e a revisão apresentados. Ela não autoriza outras PRs nem, por si só, migrações, cargas, exclusões, importações ou ativação de automações. Cada uma dessas ações precisa de autorização própria. Pareceres automatizados ajudam na análise, mas nunca são registrados como aprovação humana.

---

## 2. Preparando o ambiente

**Pré-requisitos:** Node.js 22.x, pnpm 10.4.x (`corepack enable` usa a versão fixada em `package.json`), Git e um editor com suporte a TypeScript, Prettier e Tailwind CSS.

```bash
git clone https://github.com/sergiohlsafatlejr-jpg/safatle-sistema.git
cd safatle-sistema
pnpm install
```

Crie um `.env` local na raiz. Ele é ignorado pelo Git. A lista de variáveis está na seção 5 do [README.md](README.md). Peça os valores de **homologação** ao Sergio. Colaboradores não precisam de credenciais de produção e não devem usá-las para desenvolver.

```bash
pnpm dev     # http://localhost:3000
```

Nunca aponte o ambiente de desenvolvimento ou uma prévia para o banco de produção para testar mutações, importações ou migrações. Use um banco **MySQL 8.0 local em Docker** (`utf8mb4_bin`). Desenvolvedores autorizados podem baixar uma cópia do último backup no bucket privado **`easyvision-dump`** (`https://data.safatle.com.br`) — basta solicitar o acesso (somente leitura) ao **Administrador**. O arquivo de backup deve permanecer apenas na máquina local de desenvolvimento, nunca ser versionado no Git e seguir integralmente a seção 7 (segredos e dados hospitalares).

Para baixar o último backup sem instalar ferramentas extras além das dependências do projeto (`pnpm install`), execute na raiz do repositório (funciona em Windows PowerShell, Linux e macOS):

```bash
node --input-type=module -e '
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { pipeline } from "node:stream/promises";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const accessKeyId = (await rl.question("Access Key (usuario): ")).trim();
const secretAccessKey = (await rl.question("Secret Key (senha): ")).trim();
rl.close();

const outDir = path.join(os.homedir(), "easyvision-dumps");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "easyvision_mysql_latest.sql.gz");

const s3 = new S3Client({
  endpoint: "https://data.safatle.com.br",
  region: "us-east-1",
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
});

const res = await s3.send(new GetObjectCommand({ Bucket: "easyvision-dump", Key: "easyvision_mysql_latest.sql.gz" }));
await pipeline(res.Body, fs.createWriteStream(outFile));
console.log("Concluido:", outFile);
'
```

---

## 3. Fluxo de trabalho com Git

Toda alteração, inclusive as urgentes e as somente de documentação, entra em `main` por Pull Request.

```bash
git fetch origin
git switch -c feat/descricao-curta origin/main   # branch própria a partir da main atual
# ... implemente, teste e revise o diff ...
git add -p
git commit -m "feat: descrição objetiva em português"
git push -u origin feat/descricao-curta
gh pr create --base main                         # ou abra a PR pelo GitHub
```

| Item | Padrão |
| --- | --- |
| Nome da branch | `feat/...`, `fix/...`, `chore/...`, `docs/...` ou `hotfix/...`, sempre curto e descritivo |
| Commits | Mensagens em português, no imperativo e com prefixo (`feat:`, `fix:`, `chore:`, `docs:`, `test:`) |
| Escopo | PRs pequenas, com um único objetivo. Não misture refatoração com funcionalidade nova. |
| Descrição da PR | Use o modelo `.github/pull_request_template.md`: escopo, testes executados, limitações, impacto e pendências |
| Arquivos críticos | `drizzle/`, `drizzle.config.ts`, `package.json`, `pnpm-lock.yaml` e `.github/workflows/` exigem a revisão de Sergio (CODEOWNERS) |

Depois do merge, apague a branch. Branches antigas não devem ser reaproveitadas. Para uma nova entrega, crie outra branch a partir da `main` atualizada.

---

## 4. Testes e verificações antes da PR

Execute e registre na PR os resultados de:

```bash
pnpm check                               # tipos
pnpm build                               # build completo
npx vitest run caminho/do/arquivo.test.ts  # testes focados no que você alterou
pnpm test                                # suíte completa, comparada com o baseline
git diff --check                         # espaços e marcadores de conflito
pnpm db:check                            # obrigatório quando houver mudança em drizzle/
```

A `main` ainda tem dívida técnica conhecida: erros de tipo preexistentes e testes que dependem de banco ou rede. A regra é **não introduzir nada novo**. Rode o baseline da `main` no mesmo ambiente e compare os resultados. Por exemplo, use uma worktree com `git worktree add ../base-main origin/main` e rode `npx vitest run --reporter=json` nas duas árvores. Nunca declare como aprovada uma verificação que falhou. Se uma falha preexistente aparecer, identifique-a como tal na PR.

Mudanças visuais devem vir com uma prévia que use dados sintéticos e backend isolado de produção, além de capturas sem dados reais.

---

## 5. Padrões de código

O backend segue o modelo de domínio. Os procedimentos tRPC ficam em `server/routers/<dominio>Router.ts` e são registrados em `server/routers.ts`. A lógica reutilizável fica em `server/services/` ou em módulos de serviço em `server/`. Use `protectedProcedure` em rotas autenticadas e aplique sempre o filtro de estabelecimento do usuário. Os arquivos de `server/_core/` são infraestrutura e só devem ser alterados quando a mudança for realmente de infraestrutura.

No frontend, consuma os dados com `trpc.<router>.<procedimento>.useQuery` e `useMutation`. Reutilize os componentes de `@/components/ui/*` (shadcn/ui) e o `DashboardLayout`. Cada página nova precisa ser registrada em `client/src/App.tsx` e, quando aparecer no menu, em `DashboardLayout.tsx` ou `SettingsMenu.tsx`, com o `modulo` de permissão correspondente.

Para datas vindas do banco, use `safeParseDate` e `formatDateBR` de `@/lib/dateUtils`. Nunca use `new Date(string)` diretamente, porque isso desloca o dia por causa do fuso UTC-3. Para valores financeiros, use precisão decimal e nunca arredonde com ponto flutuante antes de persistir.

Não deixe `console.log` de depuração, arquivos temporários, dumps, planilhas, XML ou PDF de exemplo no commit. Logs de produção devem usar o logger (`server/_core/logger.ts`) e nunca imprimir parâmetros de consulta, tokens ou dados de pacientes. Formate o código com `pnpm format` (Prettier).

---

## 6. Banco de dados: fluxo obrigatório

O schema TypeScript em `drizzle/schema*.ts` é a fonte de verdade. O histórico Drizzle de produção diverge do journal. Por isso, as migrações são aplicadas somente por **executores restritos** (`scripts/migrations/01xx-*.mjs`), e **`pnpm db:migrate` e `pnpm db:push` não podem ser usados**.

1. **Reserve.** Só pode haver uma migração ativa por vez. Antes de gerar qualquer migração, consulte a Issue privada [#34 — Coordenação de migrações](https://github.com/sergiohlsafatlejr-jpg/safatle-sistema/issues/34) e registre `MIGRAÇÃO RESERVADA` com número, responsável, branch, PR e escopo. A próxima migração aguarda a liberação da atual.
2. **Gere.** Altere o schema e rode `pnpm db:generate` e depois `pnpm db:check`. Revise o SQL gerado. O schema, a nova SQL, o snapshot e o journal entram juntos na mesma PR.
3. **Não reescreva o passado.** Nunca edite, renumere ou apague uma migração já integrada, nem altere snapshots ou o journal à mão. Toda correção é feita com uma nova migração coordenada.
4. **Crie o executor restrito.** Siga o modelo dos executores existentes: hash fixado da SQL, preflight físico e do histórico, aplicação única, pós-validação e registro controlado. Inclua testes em `tests/scripts/` ou `scripts/migrations/*.test.mjs` e documente o procedimento em `docs/migrations/`.
5. **Homologue.** Teste em um container **MySQL 8.0 em Docker** configurado de forma idêntica à produção (`--character-set-server=utf8mb4 --collation-server=utf8mb4_bin` e `ONLY_FULL_GROUP_BY` ativo, conforme `deploy/03-easyvision/docker-compose.yml`), podendo restaurar localmente o último backup do bucket privado **`easyvision-dump`** mediante acesso concedido pelo **Administrador**. Valide estruturas, índices, contagens, somatórios e o isolamento por estabelecimento. Atenção especial a queries SQL brutas compatíveis com MySQL 8.0 estrito: evite aliases no `GROUP BY` que possam colidir com colunas de tabelas em `JOIN` e não referencie a mesma `TEMPORARY TABLE` mais de uma vez na mesma consulta (`ER_CANT_REOPEN_TABLE`).
6. **Faça backup e aplique.** Antes da janela, é preciso ter backup restaurável demonstrado e um responsável pela recuperação. Somente Sergio ou um delegado formal aplica em produção, apenas o escopo autorizado, uma única vez, em janela exclusiva. Na primeira falha ou incerteza, pare, preserve as evidências e não repita comandos às cegas.
7. **Libere.** Faça a pós-validação em conexão independente e registre na Issue #34 a revisão, o arquivo, o horário, o executor e os resultados agregados, sem segredos ou dados. Só então registre `MIGRAÇÃO LIBERADA`.

Remoção de tabela ou coluna, `TRUNCATE`, exclusão em massa, redução de tipo ou qualquer outra ação destrutiva exige alvo, impacto, backup e **autorização explícita de Sergio**, separada da aprovação da PR. Antes de propor a remoção de uma estrutura, confirme que ela não é usada em nenhum lugar: no schema, em SQL bruto (algumas tabelas legadas só existem fora do Drizzle), em testes ou em scripts.

O processo detalhado e os exemplos históricos estão em `docs/migrations/processo-migracoes-banco-equipe.md`.

---

## 7. Segredos e dados hospitalares

Credenciais, chaves, strings de conexão e tokens ficam em gerenciadores seguros ou no `.env` local. Eles nunca podem aparecer em código, chat, Issues, PRs, documentos, logs ou capturas de tela. Não registre nomes de pacientes, carteirinhas, guias, protocolos, valores individuais nem o conteúdo de XML, PDF ou planilhas de hospitais e convênios. Para evidências, use metadados mínimos, contagens e agregados sanitizados.

Se um dado sensível for commitado por engano, **não tente corrigir com um novo commit**. Avise o Sergio imediatamente, porque o dado continua no histórico do Git e precisa de expurgo coordenado.

As inspeções de produção, quando autorizadas, devem ser somente de leitura, com TLS e com consultas restritas.

---

## 8. Organização do repositório

| Local | O que colocar |
| --- | --- |
| `docs/arquitetura/` | Desenho técnico, fluxos de dados e análises de padrões (TISS, integrações) |
| `docs/operacao/` | Guias de uso e de operação de funcionalidades em produção |
| `docs/migrations/` | Procedimentos de migração e de executores restritos e SQL de reparos excepcionais |
| `docs/releases/` | Procedimentos de release referenciados por executores |
| `scripts/` | Somente scripts mantidos e documentados em `scripts/README.md`. Scripts de uso único não devem ser versionados. |
| `tests/` | Testes offline, de DOM e de scripts |

Não versione anotações pessoais, listas de tarefas, relatórios gerados, logs, dumps, arquivos de debug ou arquivos de dados na raiz. Use Issues para pendências e a descrição da PR para registros da entrega.

---

## 9. Checklist antes de pedir o merge

Antes de pedir o merge, confirme estes pontos:

1. A branch é própria, foi criada a partir da `main` atual e está sincronizada no GitHub.
2. A PR tem escopo, testes, limitações e impacto descritos.
3. `pnpm check`, `pnpm build` e os testes não introduzem erros novos em relação ao baseline.
4. `git diff --check` está limpo e não há segredos, dados hospitalares nem arquivos temporários no diff.
5. Se houver banco: há reserva na Issue #34, a SQL foi gerada pelo Drizzle, `pnpm db:check` passou, o executor restrito tem testes e o plano de backup, recuperação e homologação está descrito.
6. O pedido de aprovação ao Sergio indica a revisão (commit) exata.

Depois do merge, siga o procedimento de deploy em `docs/operacao/infraestrutura-docker-srv-cloud-01.md` e verifique o ambiente publicado (`https://app.easyvision.com.br`) antes de declarar que a mudança foi implantada. Um checkpoint de código não comprova deploy.

Em caso de dúvida, abra uma Issue ou fale com o Sergio antes de executar qualquer ação em produção.
