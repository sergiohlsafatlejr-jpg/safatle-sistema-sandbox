# Portal Safatle — Gerenciamento e Faturamento Hospitalar

O **Portal Safatle** (projeto interno `hospital_file_manager`) é a plataforma web da Safatle para automatizar o ciclo de faturamento hospitalar. Ela cobre a recepção e a produção das contas nas esteiras hospitalar e ambulatorial, a importação e a validação de XML TISS, o recebimento dos demonstrativos dos convênios, a conciliação entre faturado e recebido, a análise e o recurso de glosas, os relatórios de BI e a integração com os sistemas dos hospitais clientes (Warleine, Tasy, EASYLocal, Oracle e PostgreSQL).

Este README é o ponto de entrada técnico do repositório e substitui o antigo `DOCUMENTACAO_SISTEMA.md`. Para colaborar, leia também o [CONTRIBUTING.md](CONTRIBUTING.md), que define o fluxo obrigatório de branch, Pull Request, testes e banco de dados.

> **Atenção:** o repositório é privado, mas isso não autoriza registrar segredos ou dados hospitalares. Nunca faça commit de credenciais, arquivos `.env`, XML, PDF, planilhas ou extrações com dados de pacientes, guias, carteirinhas ou valores individuais.

---

## 1. Stack e arquitetura

| Camada | Tecnologia |
| --- | --- |
| Runtime e pacotes | Node.js 22.x e pnpm 10.4.x (versão fixada em `packageManager`) |
| Frontend | React 19, Vite 7, Tailwind CSS 4, shadcn/ui (Radix), Wouter e TanStack Query |
| API | Express 4 e tRPC 11 com SuperJSON |
| Banco principal | MySQL 8.0 (`utf8mb4_bin`) em container Docker dedicado (`easyvision-mysql`), com Drizzle ORM 0.44 |
| Bancos externos | PostgreSQL (Warleine, atendimentos e EASYLocal) e Oracle (Tasy), acessados para leitura |
| Armazenamento de arquivos | RustFS S3 API (`server/storage.ts` via `@aws-sdk/client-s3` + Presigned URLs SigV4), endpoint interno `http://rustfs:9000` e público `https://data.safatle.com.br` |
| IA | Google Gemini API direta (`gemini-2.5-flash` via `server/_core/llm.ts` e `server/contratosOcrIssue188Model.ts`), com fallback opcional OpenAI |
| Automação | Agendador interno (`node-cron` em UTC + tabela `internal_heartbeat_jobs` em `server/_core/heartbeat.ts`), `server/_core/jobScheduler.ts` e RPA com Playwright (`server/rpa/`) |
| Testes | Vitest e testes offline e de DOM em `tests/` |
| Build | Vite para o cliente e esbuild para o servidor (`dist/index.js`) |

Em produção (`https://app.easyvision.com.br`, stack Docker `/data/stacks/03-easyvision`), um único processo Node serve a API tRPC em `/api/trpc` e o frontend compilado atrás do Nginx Proxy Manager. Em desenvolvimento, o mesmo processo executa o Vite como middleware. A autenticação principal em produção é nativa por e-mail e senha (`passwordAuthRouter`), com sessão em cookie JWT (`COOKIE_NAME`) e alertas administrativos enviados via SMTP (`server/_core/notification.ts`). O suporte a OAuth permanece opcional caso `OAUTH_SERVER_URL` e `VITE_OAUTH_PORTAL_URL` sejam definidos em homologação. O acesso às telas é controlado por módulo, perfil e estabelecimento (`server/_core/permissionsConsolidated.ts`).

O sistema é **multiestabelecimento**. Quase todas as tabelas operacionais têm `estabelecimentoId`, e toda consulta nova precisa respeitar o isolamento por estabelecimento do usuário.

---

## 2. Estrutura de pastas

```
client/                   Frontend React
  src/pages/              Páginas (cerca de 120 telas), uma por rota
  src/components/         Componentes compartilhados, layout (DashboardLayout) e ui/ (shadcn)
  src/lib/                Utilitários do cliente, cliente tRPC e harnesses de teste de DOM
server/                   Backend
  _core/                  Infraestrutura: Express, tRPC, OAuth, env, LLM, logger e agendador
  routers/                Routers tRPC por domínio (cerca de 60)
  routers.ts              Router raiz (appRouter), que agrega todos os routers
  db.ts                   Conexão Drizzle e consultas compartilhadas
  services/               Serviços de domínio
  tiss/                   Geração e validação de XML TISS (os XSD são copiados no build)
  parsers/                Parsers de XML, Excel e PDF de faturamento e retorno
  connectors/             Conectores externos (Oracle/Tasy e PostgreSQL)
  rpa/                    Robôs de envio de XML aos portais dos convênios
  fixtures/, testing/     Dados sintéticos e utilitários de teste
shared/                   Tipos, constantes e regras compartilhadas entre cliente e servidor
drizzle/                  Schema (schema*.ts), migrações SQL, snapshots e journal (meta/)
scripts/                  Scripts operacionais mantidos (veja scripts/README.md)
  migrations/             Executores restritos de migração (01xx-*.mjs) e seus testes
  qa/                     Scripts de QA e homologação
tests/                    Testes offline, de DOM e de scripts
deploy/                   Infraestrutura Docker de produção
  03-easyvision/          docker-compose.yml e .env.example da stack no srv-cloud-01
docs/                     Documentação técnica e operacional (veja a seção 7)
references/               Referências legadas da antiga plataforma Manus (não usada em produção)
patches/                  Patches de dependências aplicados pelo pnpm
glosas_tiss_completa.tsv  Tabela TISS de motivos de glosa, lida por server/seedMotivosGlosa.ts
```

---

## 3. Módulos funcionais

A navegação principal fica em `client/src/components/DashboardLayout.tsx`, e o menu de configurações fica em `client/src/components/SettingsMenu.tsx`. As rotas estão registradas em `client/src/App.tsx`.

| Módulo | Rotas principais | Routers principais | Finalidade |
| --- | --- | --- | --- |
| Esteira Hospitalar (Fábrica de Faturamento) | `/fabrica-faturamento`, com abas por setor: recepção, faturamento, auditoria interna e externa, limpeza e envio de XML, recursos, relatórios e metas | `fabricaFaturamentoRouter`, `fabricaPainelTvPublicoRouter`, `prontuarioPdfRouter`, `contaContextoMedicoRouter` | Produção das contas de internação, setor a setor, com painel de TV e metas |
| Esteira Ambulatorial e PS | `/esteira-ambulatorial` | `fabricaFaturamentoRouter` | Fluxo das contas ambulatoriais e de pronto-socorro |
| Gerenciamento | `/dashboard`, `/dashboard-consolidado`, `/dashboard-ia`, `/produtividade`, `/tendencias`, `/relatorios`, `/dashboard-auditoria`, `/conferencia-correcao` | `dashboardHomeRouter`, `dashboardBiRouter`, `conferenciaRouter`, `auditoriaRouter` | Indicadores, produtividade e conferência pós-correção |
| Upload de Contas | `/upload`, `/arquivos`, `/conta-convenio` | `contasConvenioRouter` e os procedimentos de arquivos e XML em `routers.ts` | Upload e processamento dos XML TISS enviados, importação em lote e gestão de contas por convênio |
| Regras de Contas | `/comparacoes`, `/motor-regras`, `/regras-negocio`, `/padroes-cobranca`, `/tabelas-porte` | `comparacoesRouter`, `motorRegrasRouter`, `padroesCobrancaRouter`, `padroesProcedimentosRouter`, `cbhpmRouter` | Comparações, motor de regras, gabaritos, padrões de cobrança e tabelas CBHPM e de porte |
| Recebimentos | `/recebimentos-xml`, `/recebimentos-excel`, `/demonstrativo`, `/recebimentos-pdf-saude-caixa`, `/repasse` | procedimentos de recebimento em `routers.ts` e `financeiroRouter` | Importação dos retornos (XML, Excel e PDF) e demonstrativos de pagamento |
| Recurso de Glosa | `/esteira-recurso-glosa`, `/conciliacao-cruzada`, `/recurso-glosa-demonstrativo`, `/recurso-glosa-conciliacao`, `/envio-recursos-lote`, `/acompanhamento-recursos`, `/retornos-recursos`, `/recursos`, `/aceite-automatico-glosa`, `/vinculacao-inteligente`, `/vinculacoes-padrao`, `/analise-glosa` | `glosaRouter`, `retornosRecursosRouter`, `aceiteAutomaticoRouter`, `hupConciliacaoPilotoRouter` | Conciliação cruzada, triagem, lotes XML e Excel de recurso, envio, retornos e aceite automático |
| Relatórios BI | `/bi-executivo-xml`, `/bi-executivo-banco`, `/faturado-recebido-unificado`, `/faturado-recebido-warleine`, `/relatorio-*`, `/relatorios-glosas-bi`, `/relatorios-glosas-warleine`, `/bi-atendimentos`, `/comparativo-mes-a-mes`, `/previsao-pagamentos-imec` | `faturadoRecebidoUnificadoRouter`, `relatorio*Router`, `relatoriosGlosasBiRouter`, `relatoriosInteligentesRouter`, `painelBiPersonalizadoRouter`, `atendimentosBiRouter`, `comparativoMesAMesRouter`, `previsaoPagamentosImecRouter`, `fonteRelatoriosRouter` | Relatórios de faturamento, glosas, recepção, custos e UTI, e painéis personalizados |
| Atendimentos | `/atendimentos-unificados`, `/atendimentos`, `/atendimentos-faturar`, `/atendimentos-com-protocolo` | `atendimentosHopDiarioRouter`, `relatorioAtendimentosRouter`, `tasyRouter`, `tasyImportacaoRouter` | Visão unificada dos atendimentos, atendimentos parados e atendimentos a faturar |
| Faturamento | `/faturamento`, `/faturamento/remessas-fechadas`, `/faturamento/digitacao`, `/faturamento-externo`, `/nfse` | `faturamentoRouter`, `faturamentoDigitacaoRouter`, `faturamentoExternoRouter`, `faturamentoUnificadoRouter`, `warleineFaturamentoRouter`, `nfseRouter` | Remessas (lotes), digitação avulsa, faturamento externo e NFS-e |
| Gestão Safatle | `/painel-executivo`, `/financeiro`, `/contratos`, `/contratos-convenios`, `/propostas`, `/rh/*` | `financeiroRouter`, `contratosRouter`, `contratosConveniosRouter`, `propostasRouter`, `rhRouter` | Módulos internos da Safatle (financeiro, contratos, propostas e RH), restritos ao estabelecimento Safatle |
| Administração e Configurações | `/permissoes-safatle`, `/auditoria-sistema`, `/rpa-manager` e o menu de Configurações | `auditSystemRouter`, `rpaRouter`, `easyLocalRouter`, `easyLocalIntegradorRouter`, `easyLocalAgendamentoRouter`, `integradorDadosRouter`, `catalogoMatMedRouter`, `medComparaRouter` | Permissões, logs, robôs RPA, estabelecimentos, convênios, tabelas de preço, integradores, dicionário de glosas, avisos e backup |

---

## 4. Banco de dados

O schema TypeScript em `drizzle/` é a fonte de verdade e está dividido por domínio:

| Arquivo | Domínio |
| --- | --- |
| `schema.ts` | Núcleo: usuários, permissões, estabelecimentos, convênios, arquivos, faturamento TISS, recebimentos, demonstrativos, glosas, regras, padrões, atendimentos, contratos, RH e financeiro |
| `schema-fabrica-faturamento.ts` | Esteiras hospitalar e ambulatorial: contas, setores, movimentações e metas |
| `schema-xml-importacao-lote.ts` | Importação de XML em lote: lotes, arquivos e jobs |
| `schema-retornos-recursos.ts` | Retornos de recursos de glosa |
| `schema-rpa-envio-xml.ts` | Fila e execuções do RPA de envio de XML |
| `schema-catalogo-tiss.ts`, `schema-catalogo-upload.ts` | Catálogos TISS e de materiais e medicamentos |
| `schema-conta-contexto-medico.ts`, `schema-prontuario-pdf.ts` | Contexto médico da conta e prontuários em PDF |
| `schema-atendimentos-hop-diario.ts` | Publicação diária dos atendimentos (HOP) |
| `schema-integracao.ts`, `schema-easylocal-agendamento.ts` | Conexões externas e agendamentos do integrador EASYLocal |
| `schema-relatorios-inteligentes.ts`, `schema-bi-personalizado.ts` | Relatórios inteligentes e painéis de BI personalizados |
| `schema-banco.ts` | Conciliação bancária e XML (migração 0135, pendente e ainda não aplicada em produção) |

Algumas tabelas operacionais e legadas são acessadas somente por SQL bruto e não aparecem no schema Drizzle. Entre elas estão `internal_heartbeat_jobs` (agendador interno `node-cron`), `process_logs`, `xml_recursos_gerados`, `warleine_faturamento_itens_ativos` (view), `recursos_glosa_*`, `vinculacoes_padrao`, `integ_faturado_x_recebido`, `justificativas_recurso` e `samaritano_custo_staging`. Elas estão em uso e não devem ser removidas sem uma análise de uso.

**Migrações.** As migrações SQL ficam em `drizzle/*.sql`, e os snapshots e o journal ficam em `drizzle/meta/`. O histórico Drizzle de produção (`__drizzle_migrations`) diverge do journal. Por isso **é proibido executar `pnpm db:push` ou `pnpm db:migrate` contra produção**. Cada migração é aplicada por um executor restrito em `scripts/migrations/01xx-*.mjs`, com hash fixado, preflight, aplicação e pós-validação. O processo está descrito no [CONTRIBUTING.md](CONTRIBUTING.md) e em `docs/migrations/processo-migracoes-banco-equipe.md`.

---

## 5. Configuração e execução

```bash
pnpm install        # instala as dependências (pnpm 10.4.x)
pnpm dev            # servidor de desenvolvimento em http://localhost:3000
pnpm check          # verificação de tipos (tsc --noEmit)
pnpm test           # testes Vitest
pnpm build          # build de produção (cliente, servidor e schemas TISS)
pnpm start          # executa o build (dist/index.js)
pnpm db:generate    # gera migração a partir do schema (somente com reserva na Issue #34)
pnpm db:check       # valida a consistência das migrações
```

As variáveis de ambiente ficam num arquivo `.env` local, ignorado pelo Git (use `deploy/03-easyvision/.env.example` como referência em produção). Os valores devem ser pedidos ao Sergio e nunca podem ser registrados no repositório.

| Grupo | Variáveis |
| --- | --- |
| Essenciais | `DATABASE_URL`, `JWT_SECRET`, `PUBLIC_APP_URL` (`https://app.easyvision.com.br`), `VITE_APP_ID`, `VITE_APP_TITLE`, `VITE_APP_LOGO`, `OWNER_OPEN_ID`, `OWNER_NAME` |
| Armazenamento S3 (RustFS) | `S3_ENDPOINT` (`http://rustfs:9000`), `S3_PUBLIC_ENDPOINT` (`https://data.safatle.com.br`), `S3_REGION`, `S3_BUCKET` (`easyvision-files`), `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PRESIGN_TTL_SECONDS` |
| IA | `GEMINI_API_KEY`, `GEMINI_MODEL` (`gemini-2.5-flash`), `OPENAI_API_KEY` (opcional) |
| Bancos externos (opcionais) | `EASYLOCAL_PG_HOST/PORT/DATABASE/USER/PASSWORD/CA_CERT`, `PG_ATENDIMENTOS_HOST/PORT/DATABASE/USER/PASSWORD`, `WARLEINE_DB_HOST/PORT/NAME/USER/PASSWORD` |
| Chaves de cifragem | `BANCO_INTER_ENCRYPTION_KEY`, `EASYLOCAL_CONNECTION_ENCRYPTION_KEY`, `INTERNAL_PROCESSING_SECRET_KEY`, `RETORNOS_RECURSOS_FILE_KEY`, `RPA_COFRE_SECRET_KEY`, `XML_IMPORTACAO_FILE_KEY`, `PRONTUARIO_PDF_FILE_KEY`, `WARLEINE_FILE_ENCRYPTION_KEY`, `WARLEINE_FILE_ENCRYPTION_PREVIOUS_KEYS`, `RETORNOS_RECURSOS_CONFIRMATION_SECRET` |
| E-mail e alertas | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `ADMIN_NOTIFICATION_EMAIL` |
| Flags operacionais | `ENABLE_MODULO_*`, `RELATORIOS_INTELIGENTES_CRON_ENABLED`, `XML_IMPORTACAO_HTTP_DISPATCH_ENABLED`, `ATENDIMENTOS_PARADOS_PUBLICACAO_HABILITADA`, `RPA_HEADLESS`, `RPA_LOCAL_STORAGE`, `REDIS_URL` |
| Legado (desativado em produção) | `OAUTH_SERVER_URL`, `VITE_OAUTH_PORTAL_URL`, `BUILT_IN_FORGE_API_URL`, `BUILT_IN_FORGE_API_KEY` |

> **Atenção sobre `APP_DATABASE_URL`:** em `server/db.ts`, `APP_DATABASE_URL` tem precedência sobre `DATABASE_URL`. Em produção Docker, **nunca** defina `APP_DATABASE_URL` apontando para banco externo. Em desenvolvimento, **nunca aponte `DATABASE_URL` para o banco de produção** para testar mutações, importações ou migrações — use um container MySQL 8.0 local isolado (`utf8mb4_bin`). Desenvolvedores que tiverem permissão podem obter uma cópia do último backup do banco no bucket privado **`easyvision-dump`** (`https://data.safatle.com.br`), solicitando acesso ao **Administrador**, para restaurar exclusivamente no ambiente local de desenvolvimento (nunca commitar o dump nem compartilhar dados hospitalares).

---

## 6. Testes

Os testes unitários e de integração ficam ao lado do código (`server/**/*.test.ts` e `client/**/*.test.ts`). Os testes offline, de DOM e de scripts ficam em `tests/` e em `scripts/migrations/*.test.mjs`. Parte da suíte depende de banco ou de rede e falha em ambientes sem essas dependências. Por isso, toda PR deve comparar o resultado com o baseline da `main`, executado no mesmo ambiente, e não pode introduzir falhas novas. O procedimento está no [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 7. Documentação técnica (`docs/`)

| Pasta | Conteúdo |
| --- | --- |
| `docs/arquitetura/` | Fluxo de dados completo, faturamento Warleine, atendimentos Tasy multiestabelecimento, VPN com hospitais, dicionário de dados Warleine, perfis canônicos da fábrica de XML e análises do padrão TISS (XSD e recurso de glosa) |
| `docs/operacao/` | Guias de operação: infraestrutura Docker em `srv-cloud-01` (`infraestrutura-docker-srv-cloud-01.md`), atendimentos HOP diário, BI de atendimentos, contexto médico, contratos em PDF, dashboard de IA, conexão e integrador EASYLocal, importação do integrador, login OAuth, elegibilidade e envio de recursos, chave de processamento interno e homologação isolada de autenticação |
| `docs/migrations/` | Processo de migrações da equipe, procedimentos dos executores restritos (0137 em diante), plano de reconciliação do histórico Drizzle e SQL de reparos excepcionais (`sql/`) |
| `docs/releases/` | Procedimentos de release referenciados pelos executores, como o da 0152 |

Os scripts operacionais mantidos estão descritos em `scripts/README.md`. Para criar ou alterar um executor de migração, siga o modelo dos executores existentes e os documentos de `docs/migrations/`.
