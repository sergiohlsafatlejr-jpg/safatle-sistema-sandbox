---
summary: Regras obrigatórias de arquitetura, MySQL 8.0, segurança e fluxo de PR do Portal EasyVision (stack Docker autônoma).
---

# Regras do Projeto — Portal EasyVision / Safatle

O sistema opera em infraestrutura Docker dedicada (`srv-cloud-01`, `https://app.easyvision.com.br`), **totalmente desacoplado da plataforma Manus**. Leia [README.md](README.md), [CONTRIBUTING.md](CONTRIBUTING.md) e [docs/operacao/infraestrutura-docker-srv-cloud-01.md](docs/operacao/infraestrutura-docker-srv-cloud-01.md) antes de propor mudanças de infraestrutura.

## 1. Regras Inegociáveis de Banco de Dados (MySQL 8.0)

- **Proibido rodar `pnpm db:push` ou `pnpm db:migrate` contra produção.** O histórico `__drizzle_migrations` diverge do journal. Toda alteração de schema segue a **Issue #34** e entra via **executor restrito** (`scripts/migrations/01xx-*.mjs`).
- **Nunca defina `APP_DATABASE_URL` apontando para banco externo/produção:** em `server/db.ts`, `APP_DATABASE_URL` tem precedência sobre `DATABASE_URL`.
- **Compatibilidade obrigatória com MySQL 8.0 (`utf8mb4_bin`, `ONLY_FULL_GROUP_BY`):**
  - Em queries SQL brutas com `GROUP BY`, **use sempre expressões explícitas completas** (ex.: `GROUP BY COALESCE(...)`) — nunca aliases que colidam com colunas de tabelas em `JOIN` (como `codigo`, `tipo`, `descricao`).
  - **Não referencie a mesma `TEMPORARY TABLE` mais de uma vez na mesma instrução SQL** (`ER_CANT_REOPEN_TABLE`, ex.: CTE reutilizada em `UNION ALL` ou auto-join sobre tabela temporária). Separe em queries distintas ou tabelas temporárias diferentes.
  - Homologue localmente em container **MySQL 8.0** com `--character-set-server=utf8mb4 --collation-server=utf8mb4_bin` (não use MariaDB ou TiDB).
- **Isolamento multiestabelecimento:** toda consulta/mutação operacional deve respeitar `estabelecimentoId` do usuário autenticado.

## 2. Arquitetura Autônoma (Sem Manus)

- **Storage S3 (`server/storage.ts`):** usa RustFS S3 (`S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`) via `@aws-sdk/client-s3` + Presigned URLs SigV4, ou `localDevStorage` em desenvolvimento local. Não introduza chamadas ao legado `BUILT_IN_FORGE_API_*`.
- **IA (`server/_core/llm.ts`, `server/contratosOcrIssue188Model.ts`):** usa Google Gemini API direta (`GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`), com fallback opcional OpenAI.
- **Autenticação & Alertas:** login nativo e-mail/senha (`passwordAuthRouter`, cookie JWT `COOKIE_NAME`) e alertas via SMTP (`server/_core/notification.ts`). Não reintroduza `vite-plugin-manus-runtime` nem dependências obrigatórias de OAuth Manus.
- **Agendamentos (`server/_core/heartbeat.ts`):** persistidos em `internal_heartbeat_jobs` e executados por `node-cron` em UTC.

## 3. Segurança, LGPD e Fluxo Git

- **Nunca versione** `.env`, credenciais, tokens, chaves, dumps (`.sql`/`.sql.gz`) ou dados hospitalares/de pacientes (nomes, carteirinhas, guias, XML/PDF/planilhas reais).
- **Backup para desenvolvimento local:** devs autorizados podem baixar o último dump no bucket privado **`easyvision-dump`** (`https://data.safatle.com.br`, chave `easyvision_mysql_latest.sql.gz`) solicitando credencial somente leitura ao **Administrador**. Use o comando Node.js com `@aws-sdk/client-s3` (seção 2 do [CONTRIBUTING.md](CONTRIBUTING.md) ou skill `dev-local-setup-easyvision`) para salvar em `~/easyvision-dumps/easyvision_mysql_latest.sql.gz` — sempre fora do repositório Git e apenas na máquina local.
- **Fluxo obrigatório de PR:** nunca faça push direto em `main`. Trabalhe em branch própria (`feat/...`, `fix/...`, `docs/...`), valide `pnpm check`, `pnpm build`, testes focados e `git diff --check` comparando com o baseline da `main`, e abra PR para aprovação do Sergio.
