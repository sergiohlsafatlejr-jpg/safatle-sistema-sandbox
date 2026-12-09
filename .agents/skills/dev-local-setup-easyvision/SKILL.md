---
name: dev-local-setup-easyvision
description: >-
  Readequa ou configura do zero o ambiente local de desenvolvimento do Portal EasyVision
  após a migração da Manus para Docker/MySQL 8.0/RustFS/Gemini. Use quando um desenvolvedor
  pedir para atualizar o ambiente local, configurar MySQL 8.0 em Docker, restaurar o backup
  do bucket easyvision-dump ou limpar variáveis legadas da Manus no .env.
---

# Setup e Readequação Local — Portal EasyVision

Siga estes passos para alinhar a máquina local de desenvolvimento à nova arquitetura em `main` (`docs/operacao/infraestrutura-docker-srv-cloud-01.md`).

## Passos

1. **Atualizar o repositório na `main` e dependências:**
   ```bash
   git fetch origin
   git checkout main
   git pull origin main
   pnpm install
   ```
   Confirme que não há alterações locais conflitantes nem arquivos sensíveis/dumps não ignorados (`git status`).

2. **Subir MySQL 8.0 local em Docker com as mesmas flags da produção:**
   ```bash
   docker run -d --name easyvision-mysql-dev \
     -e MYSQL_ROOT_PASSWORD=dev_root_pass \
     -e MYSQL_DATABASE=easyvision \
     -e MYSQL_USER=easyvision_app \
     -e MYSQL_PASSWORD=dev_app_pass \
     -p 3307:3306 \
     mysql:8.0 \
     --character-set-server=utf8mb4 \
     --collation-server=utf8mb4_bin \
     --sql-mode=ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION \
     --max-allowed-packet=128M
   ```
   *(Ajuste a porta `3307` se a `3306` estiver livre.)*

3. **Restaurar o último backup de desenvolvimento (opcional, mediante permissão):**
   - Oriente o dev a solicitar ao **Administrador** acesso somente leitura ao bucket privado **`easyvision-dump`** em `https://data.safatle.com.br` e baixar `easyvision_mysql_latest.sql.gz` para uma pasta **fora do repositório Git** (ex.: `~/easyvision-dumps/`).
   - Importe no container local:
     ```bash
     zcat ~/easyvision-dumps/easyvision_mysql_latest.sql.gz | docker exec -i easyvision-mysql-dev mysql -uroot -pdev_root_pass easyvision
     ```
   - Valide que a view `warleine_faturamento_itens_ativos` existe (`SHOW FULL TABLES LIKE 'warleine_faturamento_itens_ativos';`).

4. **Readequar o `.env` local (baseado em `deploy/03-easyvision/.env.example`):**
   - **Remova ou comente** variáveis legadas da Manus: `APP_DATABASE_URL`, `BUILT_IN_FORGE_API_URL`, `BUILT_IN_FORGE_API_KEY`, `VITE_FRONTEND_FORGE_API_*`, `OAUTH_SERVER_URL`, `VITE_OAUTH_PORTAL_URL`.
   - **Configure o essencial local:**
     - `DATABASE_URL=mysql://easyvision_app:dev_app_pass@127.0.0.1:3307/easyvision`
     - `JWT_SECRET` (chave local de 32+ chars)
     - `PUBLIC_APP_URL=http://localhost:3000`
     - `GEMINI_API_KEY` (opcional, se for testar fluxos de IA) e `GEMINI_MODEL=gemini-2.5-flash`
     - Storage local em dev: deixe `S3_ENDPOINT` vazio para usar `localDevStorage`, ou aponte para um bucket S3 de desenvolvimento (nunca `easyvision-files` de produção).
   - **Nunca** salve `.env` no Git e nunca aponte `DATABASE_URL` para produção.

5. **Validar ambiente local:**
   ```bash
   pnpm dev
   npx vitest run server/selfHostedInfra.test.ts server/_core/localDevStorage.test.ts
   ```
   Confirme que o servidor sobe em `http://localhost:3000` com login nativo em `/login` (sem botão OAuth Manus) e que os testes focados passam.
