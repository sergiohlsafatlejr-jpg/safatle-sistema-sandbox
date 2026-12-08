# Infraestrutura Docker em Produção (`srv-cloud-01`)

Este documento descreve a arquitetura, o fluxo de deploy, o backup e as regras operacionais do **Portal EasyVision / Safatle** em produção no servidor dedicado `srv-cloud-01` (stack `/data/stacks/03-easyvision`).

> **Segurança:** nunca registre senhas, tokens, chaves S3/API, arquivos `.env`, dumps ou dados de pacientes neste documento, em commits, Issues ou Pull Requests.

---

## 1. Visão geral e topologia

- **URL oficial de produção:** `https://app.easyvision.com.br`
- **Servidor:** `srv-cloud-01` (Ubuntu LTS · 8 vCPUs · 32 GB RAM · 400 GB NVMe)
- **IP fixo de saída (allowlist dos hospitais):** `187.77.250.29`
- **Código-fonte no servidor:** `/data/easyvision_src` (branch `main`)
- **Stack Docker Compose:** `/data/stacks/03-easyvision/docker-compose.yml` (modelo versionado em `deploy/03-easyvision/docker-compose.yml`)
- **Variáveis de ambiente:** `/data/stacks/03-easyvision/.env` (permissão obrigatória `chmod 600`; modelo em `deploy/03-easyvision/.env.example`)

```mermaid
flowchart LR
    U["Usuários / Navegador"] -->|HTTPS 443| NPM["Nginx Proxy Manager (frontend_net)"]
    NPM --> APP["easyvision-app (Node 22 + Express/tRPC + Playwright)"]
    APP -->|backend_net| MYSQL["easyvision-mysql (MySQL 8.0 utf8mb4_bin)"]
    APP -->|backend_net| REDIS["easyvision-redis (Redis 7)"]
    APP -->|backend_net http://rustfs:9000| RUSTFS["RustFS S3 (bucket easyvision-files)"]
    U -->|Presigned URL SigV4 https://data.safatle.com.br| RUSTFS
    APP -->|HTTPS 443| GEMINI["Google Gemini API (gemini-2.5-flash)"]
    APP -->|IP fixo 187.77.250.29| EXT["Bancos Externos (Warleine / EASYLocal / Atendimentos / Tasy)"]
```

---

## 2. Serviços e orçamento de recursos (teto de 12 GB RAM)

| Container | Imagem / Build | Limite RAM | Configuração principal |
| :--- | :--- | :--- | :--- |
| `easyvision-mysql` | `mysql:8.0` | `4608M` (3.0 vCPUs) | `--character-set-server=utf8mb4`, `--collation-server=utf8mb4_bin`, `ONLY_FULL_GROUP_BY`, `--innodb-buffer-pool-size=3G`, `--innodb-redo-log-capacity=1G`, `--max-connections=250`, `--max-allowed-packet=128M`, volume `/data/easyvision_mysql` |
| `easyvision-redis` | `redis:7-alpine` | `640M` (1.0 vCPU) | `--maxmemory 512mb`, `--maxmemory-policy allkeys-lru`, persistência desativada (cache efêmero), volume `/data/easyvision_redis` |
| `easyvision-app` | Build de `/data/easyvision_src/Dockerfile` | `~6.8G` (Node + Playwright) | `shm_size: 1536m`, `init: true`, `HEALTHCHECK` HTTP local, conectado às redes `frontend_net` e `backend_net` |

---

## 3. Fluxo oficial de deploy (somente após PR aprovada na `main`)

Todo código entra na `main` exclusivamente via Pull Request revisada e aprovada pelo Sergio (veja [CONTRIBUTING.md](../../CONTRIBUTING.md)). Depois do merge na `main`:

```bash
# 1. Atualizar o código no servidor a partir da main
git -C /data/easyvision_src fetch origin
git -C /data/easyvision_src checkout main
git -C /data/easyvision_src pull origin main

# 2. Reconstruir e recriar apenas o container da aplicação
cd /data/stacks/03-easyvision
docker compose up -d --build --force-recreate easyvision-app

# 3. Validar saúde do container e resposta pública HTTPS
docker ps --filter "name=easyvision"
curl -4 -I https://app.easyvision.com.br/login
curl -6 -I https://app.easyvision.com.br/login
docker logs --tail 50 easyvision-app
```

> **Atenção:** se o PR incluir migração de banco de dados (Issue #34), execute primeiro o backup e o **executor restrito** (`scripts/migrations/01xx-*.mjs`) conforme o procedimento da PR — **nunca** execute `pnpm db:push` ou `pnpm db:migrate`.

---

## 4. Armazenamento S3 (RustFS), IA e Agendador Interno

- **Storage S3 (`server/storage.ts`):**
  - Escritas internas (`storagePut` / `storagePutFile`) trafegam na rede privada Docker (`S3_ENDPOINT=http://rustfs:9000`, bucket `easyvision-files`, `forcePathStyle: true`).
  - Downloads para o navegador usam URLs pré-assinadas SigV4 emitidas em `S3_PUBLIC_ENDPOINT=https://data.safatle.com.br` com TTL configurado por `S3_PRESIGN_TTL_SECONDS` (padrão `3600` segundos).
- **IA (`server/_core/llm.ts` e `server/contratosOcrIssue188Model.ts`):**
  - Integração direta com o endpoint OpenAI-compatível oficial do Google Gemini (`GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`).
- **Agendador interno (`server/_core/heartbeat.ts`):**
  - As tarefas agendadas ficam persistidas na tabela `internal_heartbeat_jobs` no `easyvision-mysql` e executadas por `node-cron` em **UTC**, disparando callbacks locais autenticados por JWT (`cron_internal`).
- **Notificações administrativas (`server/_core/notification.ts`):**
  - Enviadas via SMTP (`SMTP_*` e `ADMIN_NOTIFICATION_EMAIL`).

---

## 5. Regras críticas do MySQL 8.0 em produção

1. **Precedência de `APP_DATABASE_URL`:** em `server/db.ts`, `APP_DATABASE_URL` tem precedência sobre `DATABASE_URL`. Mantenha `APP_DATABASE_URL` **não definida** em `/data/stacks/03-easyvision/.env` para garantir que a aplicação nunca aponte para bancos legados.
2. **Collation e `sql_mode`:** o banco roda em `utf8mb4_bin` com `ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION`.
   - Ao escrever queries SQL brutas com `GROUP BY`, sempre use expressões explícitas completas (nunca aliases que possam ser sombreados por colunas de tabelas em `JOIN`, como `codigo`, `tipo`, `descricao`).
   - No MySQL 8.0, uma `TEMPORARY TABLE` **não pode ser aberta duas vezes** na mesma instrução SQL (`ER_CANT_REOPEN_TABLE`). Quando precisar reutilizar um resultado materializado em `UNION ALL` ou auto-join, divida em consultas separadas ou em tabelas temporárias distintas.
3. **View `warleine_faturamento_itens_ativos`:** é uma `VIEW` (`SQL SECURITY INVOKER`) que precisa ser preservada em qualquer procedimento de backup/restore.

---

## 6. Backup diário e procedimento de restauração

### Rotina automática
- **Script:** `/usr/local/bin/backup-cloud-daily.sh` (agendado diariamente às `02:00 AM`)
- **Artefatos gerados (em `/data/dumps`, permissão `chmod 700`):**
  - `/data/dumps/easyvision_mysql_latest.sql.gz` (dump lógico completo do `easyvision-mysql`)
  - `/data/dumps/configs_latest.tar.gz` (arquivos de configuração das stacks)
- **Publicação para desenvolvimento (`easyvision-dump`):** ao final do próprio `backup-cloud-daily.sh`, o arquivo `easyvision_mysql_latest.sql.gz` já gerado pode ser sincronizado (sobrescrevendo sempre a mesma chave única, sem rodar um segundo `mysqldump` nem acumular cópias) para o bucket privado **`easyvision-dump`** no RustFS (`https://data.safatle.com.br`). Desenvolvedores autorizados solicitam credencial somente leitura para esse bucket ao **Administrador**.

### Execução manual de backup antes de janelas críticas
```bash
sudo /usr/local/bin/backup-cloud-daily.sh
sudo ls -lh /data/dumps/easyvision_mysql_latest.sql.gz
```

### Restauração de emergência (somente com autorização do Sergio)
```bash
cd /data/stacks/03-easyvision
docker compose stop easyvision-app

sudo sh -c 'set -o pipefail; zcat /data/dumps/easyvision_mysql_latest.sql.gz | docker exec -i easyvision-mysql sh -c '\''mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'\'''

docker compose up -d easyvision-app
```

---

## 7. Checklist rápido de diagnóstico

```bash
# Uso de CPU/RAM da stack
docker stats --no-stream easyvision-app easyvision-mysql easyvision-redis

# Logs recentes da aplicação
docker logs --tail 100 easyvision-app

# Conexões ativas no MySQL
docker exec easyvision-mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "SHOW PROCESSLIST;"'
```
