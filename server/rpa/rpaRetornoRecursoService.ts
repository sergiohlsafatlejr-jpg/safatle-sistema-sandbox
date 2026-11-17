import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  convenios,
  credenciaisPortais,
  demonstrativo,
  lotesRecurso,
} from "../../drizzle/schema";
import type { RetornoOrigem } from "../../shared/retornosRecursos";
import { logger } from "../_core/logger";
import { getDb } from "../db";
import { retornosImportar, retornosPrever } from "../retornosRecursosService";
import { obterSenhaParaRobo, validarUrlPortalConvenio } from "./cofreCredenciais";
import {
  criarDiretorioTemporarioPythonRpa,
  executarWorkerPythonRpa,
  limparDiretorioJobPythonRpa,
  sanitizarTextoErroWorkerRpa,
} from "./pythonBridge";

const URL_PADRAO_PORTAL = {
  BRADESCO:
    "https://wwws.bradescosaude.com.br/PCBS-GerenciadorPortal/td/loginReferenciado.do",
  CASSI:
    "https://servicosonline.cassi.com.br/Autenticacao/Login?perfil=Prestador",
} as const;

export type PortalRetornoSuportado = keyof typeof URL_PADRAO_PORTAL;

export interface ExecutarBuscaRetornoRecursoInput {
  estabelecimentoId: number;
  convenioId: number;
  credencialId?: number;
  url?: string;
  login?: string;
  senha?: string;
  cpf?: string;
  competencia?: string;
  dataInicial?: string;
  dataFinal?: string;
  protocolos?: string[];
  operadoraFiltro?: string;
  limite?: number;
  origemRecurso?: RetornoOrigem;
  lotePortalId?: number;
}

export interface ResultadoArquivoRetornoRpa {
  arquivo: string;
  status: "importado" | "ja_importado" | "config_pendente" | "erro";
  importacaoId?: number | null;
  protocoloRecurso?: string | null;
  numeroLote?: string | null;
  totalItens?: number;
  erro?: string;
}

export interface ResultadoBuscaRetornoRecursoRpa {
  correlationId?: string;
  status:
    | "sucesso"
    | "ja_importado"
    | "sem_dados"
    | "config_pendente"
    | "login_falhou"
    | "captcha"
    | "erro";
  portal: PortalRetornoSuportado;
  mensagem: string;
  protocolosConsultados: number;
  arquivosBaixados: number;
  importados: number;
  jaImportados: number;
  errosImportacao: number;
  configuracaoPendente: boolean;
  resultadosArquivo: ResultadoArquivoRetornoRpa[];
  itensPortal: Array<Record<string, unknown>>;
  screenshotBase64?: string;
}

export interface DependenciasRetornoRecursoRpa {
  getDb: typeof getDb;
  executarWorkerPythonRpa: typeof executarWorkerPythonRpa;
  criarDiretorioTemporarioPythonRpa: typeof criarDiretorioTemporarioPythonRpa;
  limparDiretorioJobPythonRpa: typeof limparDiretorioJobPythonRpa;
  retornosPrever: typeof retornosPrever;
  retornosImportar: typeof retornosImportar;
  obterSenhaParaRobo: typeof obterSenhaParaRobo;
}

const DEPENDENCIAS_PADRAO: DependenciasRetornoRecursoRpa = {
  getDb,
  executarWorkerPythonRpa,
  criarDiretorioTemporarioPythonRpa,
  limparDiretorioJobPythonRpa,
  retornosPrever,
  retornosImportar,
  obterSenhaParaRobo,
};

function resolverModoHeadlessRetorno(): boolean {
  const envFlag = String(process.env.RPA_HEADLESS ?? "").trim().toLowerCase();
  if (envFlag === "true") return true;
  if (envFlag === "false") return false;
  return String(process.env.NODE_ENV ?? "").trim().toLowerCase() === "production";
}

/**
 * Identifica o portal de retorno suportado (CASSI ou BRADESCO) pelo nome/código do convênio.
 */
export function identificarPortalRetornoPorConvenio(convenio: {
  nome?: string | null;
  codigo?: string | null;
}): PortalRetornoSuportado {
  const identidade = `${convenio.nome ?? ""} ${convenio.codigo ?? ""}`
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  if (identidade.includes("BRADESCO")) return "BRADESCO";
  if (identidade.includes("CASSI")) return "CASSI";
  throw new TRPCError({
    code: "BAD_REQUEST",
    message:
      "A busca automática de retornos de recursos está disponível apenas para CASSI e Bradesco.",
  });
}

/**
 * Higieniza e deduplica protocolos de pagamento informados manualmente ou descobertos na base.
 */
export function normalizarProtocolosConsulta(
  protocolos: readonly (string | null | undefined)[] | undefined,
  limiteMaximo = 100
): string[] {
  const unicos: string[] = [];
  for (const bruto of protocolos ?? []) {
    const limpo = String(bruto ?? "").replace(/\s+/g, "").trim();
    if (!limpo || !/^[A-Za-z0-9._-]+$/.test(limpo)) continue;
    if (!unicos.includes(limpo)) {
      unicos.push(limpo);
      if (unicos.length >= limiteMaximo) break;
    }
  }
  return unicos;
}

async function descobrirProtocolosCassiDoBanco(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  estabelecimentoId: number,
  convenioId: number,
  limite: number
): Promise<string[]> {
  const [linhasDemo, linhasLote] = await Promise.all([
    db
      .select({ protocolo: demonstrativo.protocolo })
      .from(demonstrativo)
      .where(
        and(
          eq(demonstrativo.estabelecimentoId, estabelecimentoId),
          eq(demonstrativo.convenioId, convenioId),
          isNotNull(demonstrativo.protocolo)
        )
      )
      .orderBy(desc(demonstrativo.id))
      .limit(limite * 4),
    db
      .select({ protocolo: lotesRecurso.protocoloEnvio })
      .from(lotesRecurso)
      .where(
        and(
          eq(lotesRecurso.estabelecimentoId, estabelecimentoId),
          eq(lotesRecurso.convenioId, convenioId),
          isNotNull(lotesRecurso.protocoloEnvio)
        )
      )
      .orderBy(desc(lotesRecurso.id))
      .limit(limite * 2),
  ]);

  return normalizarProtocolosConsulta(
    [
      ...linhasLote.map((item) => item.protocolo),
      ...linhasDemo.map((item) => item.protocolo),
    ],
    limite
  );
}

async function lerPrimeiraEvidenciaBase64(
  evidenciasCaminhos: readonly string[]
): Promise<string | undefined> {
  const primeiro = evidenciasCaminhos.find((arq) => /\.png$/i.test(arq));
  if (!primeiro) return undefined;
  try {
    const stat = await fs.promises.stat(primeiro);
    if (!stat.isFile() || stat.size > 1_500_000) return undefined;
    const bytes = await fs.promises.readFile(primeiro);
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch {
    return undefined;
  }
}

/**
 * Executa a busca automática de retornos de recursos nos portais CASSI ou Bradesco via
 * worker Python isolado e importa os XMLs baixados diretamente para `/retornos-recursos`.
 */
function normalizarTokenProtocoloArquivo(protocolo: string): string {
  return String(protocolo ?? "")
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._]+|[._]+$/g, "");
}

export async function executarBuscaRetornoRecursoRpa(
  input: ExecutarBuscaRetornoRecursoInput,
  userId: number,
  deps: DependenciasRetornoRecursoRpa = DEPENDENCIAS_PADRAO,
  signal?: AbortSignal
): Promise<ResultadoBuscaRetornoRecursoRpa> {
  if (
    !Number.isSafeInteger(input.estabelecimentoId) ||
    input.estabelecimentoId <= 0 ||
    !Number.isSafeInteger(input.convenioId) ||
    input.convenioId <= 0
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Estabelecimento e convênio válidos são obrigatórios.",
    });
  }

  const origemRecurso: RetornoOrigem = input.origemRecurso ?? "externo";
  if (origemRecurso === "portal" && !input.lotePortalId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Informe o lote preparado no Portal para vincular a origem Portal.",
    });
  }

  const db = await deps.getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Banco de dados indisponível.",
    });
  }

  const [convenio] = await db
    .select({
      id: convenios.id,
      nome: convenios.nome,
      codigo: convenios.codigo,
      registroAns: convenios.registroAns,
      estabelecimentoId: convenios.estabelecimentoId,
      ativo: convenios.ativo,
    })
    .from(convenios)
    .where(eq(convenios.id, input.convenioId))
    .limit(1);

  if (!convenio) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Convênio não encontrado.",
    });
  }
  if (
    convenio.estabelecimentoId != null &&
    convenio.estabelecimentoId !== input.estabelecimentoId
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Convênio não pertence ao estabelecimento selecionado.",
    });
  }
  if (convenio.ativo !== "sim") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "O convênio selecionado está inativo.",
    });
  }

  const portal = identificarPortalRetornoPorConvenio(convenio);

  let credencialRow: {
    id: number;
    convenioId: number;
    estabelecimentoId: number | null;
    codigoPrestadorOperadora: string | null;
    registroAns: string | null;
    login: string;
    senha: string;
    urlLogin: string | null;
    parametrosExtras: unknown;
  } | null = null;

  if (input.credencialId) {
    const [encontrada] = await db
      .select()
      .from(credenciaisPortais)
      .where(
        and(
          eq(credenciaisPortais.id, input.credencialId),
          eq(credenciaisPortais.estabelecimentoId, input.estabelecimentoId),
          eq(credenciaisPortais.ativo, "sim")
        )
      )
      .limit(1);
    if (!encontrada) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message:
          "Credencial do portal não encontrada ou não pertence ao hospital selecionado.",
      });
    }
    if (encontrada.convenioId !== input.convenioId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A credencial selecionada está vinculada a outro convênio.",
      });
    }
    credencialRow = encontrada;
  } else if (!input.login?.trim() || !input.senha?.trim()) {
    const [automatica] = await db
      .select()
      .from(credenciaisPortais)
      .where(
        and(
          eq(credenciaisPortais.estabelecimentoId, input.estabelecimentoId),
          eq(credenciaisPortais.convenioId, input.convenioId),
          eq(credenciaisPortais.ativo, "sim")
        )
      )
      .orderBy(desc(credenciaisPortais.id))
      .limit(1);
    credencialRow = automatica ?? null;
  }

  const extrasRaw =
    credencialRow?.parametrosExtras &&
    typeof credencialRow.parametrosExtras === "object" &&
    !Array.isArray(credencialRow.parametrosExtras)
      ? (credencialRow.parametrosExtras as Record<string, unknown>)
      : {};

  const loginEfetivo = String(input.login ?? credencialRow?.login ?? "").trim();
  let senhaEfetiva = String(input.senha ?? "").trim();
  if (!senhaEfetiva && credencialRow?.senha) {
    senhaEfetiva = deps.obterSenhaParaRobo(credencialRow.senha);
  }

  if (!loginEfetivo || !senhaEfetiva) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Nenhuma credencial ativa (login e senha) encontrada no cofre para este estabelecimento e convênio.",
    });
  }

  const extrasEfetivos: Record<string, unknown> = {
    ...extrasRaw,
    ...(input.cpf?.trim() ? { cpf: input.cpf.trim() } : {}),
  };

  if (
    portal === "BRADESCO" &&
    !String(extrasEfetivos.cpf ?? "").replace(/\D/g, "")
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Bradesco exige o CPF do responsável cadastrado nos parâmetros extras da credencial.",
    });
  }

  if (portal === "BRADESCO" && !credencialRow?.codigoPrestadorOperadora?.trim()) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Bradesco exige o código do prestador (referenciado) configurado na credencial.",
    });
  }

  const urlValidada = validarUrlPortalConvenio(
    input.url?.trim() || credencialRow?.urlLogin || URL_PADRAO_PORTAL[portal],
    portal,
    credencialRow?.registroAns || convenio.registroAns
  );

  const limite = Math.min(Math.max(input.limite ?? 50, 1), 100);
  let protocolosConsulta: string[] = [];
  if (portal === "CASSI") {
    const manuais = normalizarProtocolosConsulta(input.protocolos, limite);
    protocolosConsulta =
      manuais.length > 0
        ? manuais
        : await descobrirProtocolosCassiDoBanco(
            db,
            input.estabelecimentoId,
            input.convenioId,
            limite
          );
    if (protocolosConsulta.length === 0) {
      return {
        status: "sem_dados",
        portal,
        mensagem:
          "Nenhum protocolo encontrado para este hospital/CASSI. Informe ao menos um protocolo de pagamento ou importe um demonstrativo primeiro.",
        protocolosConsultados: 0,
        arquivosBaixados: 0,
        importados: 0,
        jaImportados: 0,
        errosImportacao: 0,
        configuracaoPendente: false,
        resultadosArquivo: [],
        itensPortal: [],
      };
    }
  }

  const outputDir = deps.criarDiretorioTemporarioPythonRpa(
    `rpa_ret_${input.estabelecimentoId}`
  );
  const outputDirReal = path.resolve(outputDir);
  const scriptName =
    portal === "BRADESCO" ? "bradesco_recurso.py" : "cassi_recurso.py";
  const correlationId = randomUUID();
  const segredosCredencial = [
    senhaEfetiva,
    loginEfetivo,
    typeof extrasEfetivos.cpf === "string" ? extrasEfetivos.cpf : undefined,
    typeof extrasEfetivos.cnpj === "string" ? extrasEfetivos.cnpj : undefined,
  ];

  try {
    const resultadoPython = await deps.executarWorkerPythonRpa({
      scriptName,
      timeoutMs: 8 * 60_000,
      ...(signal ? { signal } : {}),
      payload: {
        correlationId,
        operacao: "RETORNO_RECURSO",
        outputDir: outputDirReal,
        headless: resolverModoHeadlessRetorno(),
        credenciais: {
          url: urlValidada,
          login: loginEfetivo,
          senha: senhaEfetiva,
          codigoPrestadorOperadora:
            credencialRow?.codigoPrestadorOperadora ?? null,
          registroAns:
            credencialRow?.registroAns ?? convenio.registroAns ?? null,
          estabelecimentoId: input.estabelecimentoId,
          convenioId: input.convenioId,
          parametrosExtras: extrasEfetivos,
        },
        parametros:
          portal === "CASSI"
            ? {
                protocolos: protocolosConsulta,
                limite,
              }
            : {
                competencia: input.competencia ?? "",
                ...(input.dataInicial ? { dataInicial: input.dataInicial } : {}),
                ...(input.dataFinal ? { dataFinal: input.dataFinal } : {}),
                ...(input.operadoraFiltro
                  ? { operadoraFiltro: input.operadoraFiltro }
                  : {}),
                ...(input.limite ? { limite } : {}),
              },
      },
    });

    const screenshotBase64 = await lerPrimeiraEvidenciaBase64(
      resultadoPython.evidenciasCaminhos
    );

    const mensagemPythonSegura = resultadoPython.ok
      ? resultadoPython.mensagem
      : sanitizarTextoErroWorkerRpa(resultadoPython.mensagem, segredosCredencial);

    if (credencialRow) {
      await db
        .update(credenciaisPortais)
        .set({
          ultimoAcesso: new Date(),
          statusAcesso: resultadoPython.ok ? "sucesso" : "erro",
          mensagemErro: resultadoPython.ok
            ? null
            : (mensagemPythonSegura || `Falha no portal ${portal}.`).slice(0, 1000),
        })
        .where(
          and(
            eq(credenciaisPortais.id, credencialRow.id),
            eq(credenciaisPortais.estabelecimentoId, input.estabelecimentoId)
          )
        );
    }

    if (!resultadoPython.ok) {
      return {
        correlationId,
        status: resultadoPython.status,
        portal,
        mensagem:
          mensagemPythonSegura ||
          `Execução do portal ${portal} não concluída.`,
        protocolosConsultados: protocolosConsulta.length,
        arquivosBaixados: 0,
        importados: 0,
        jaImportados: 0,
        errosImportacao: 0,
        configuracaoPendente: false,
        resultadosArquivo: [],
        itensPortal: resultadoPython.itens,
        ...(screenshotBase64 ? { screenshotBase64 } : {}),
      };
    }

    const resultadosArquivo: ResultadoArquivoRetornoRpa[] = [];
    let importados = 0;
    let jaImportados = 0;
    let errosImportacao = 0;
    let configuracaoPendente = false;

    for (const caminhoBruto of resultadoPython.arquivosCaminhos) {
      const caminhoSeguro = path.resolve(caminhoBruto);
      const relativo = path.relative(outputDirReal, caminhoSeguro);
      if (
        relativo.startsWith("..") ||
        path.isAbsolute(relativo) ||
        !/\.xml$/i.test(caminhoSeguro)
      ) {
        continue;
      }

      const nomeArquivo = path.basename(caminhoSeguro);
      if (portal === "CASSI") {
        const tokensEsperados = protocolosConsulta
          .map((p) => normalizarTokenProtocoloArquivo(p))
          .filter(Boolean);
        const correspondeProtocolo = tokensEsperados.some(
          (tok) => nomeArquivo.startsWith(`${tok}__`) || nomeArquivo === `${tok}.xml`
        );
        if (!correspondeProtocolo) {
          errosImportacao++;
          resultadosArquivo.push({
            arquivo: nomeArquivo,
            status: "erro",
            erro: "Arquivo XML devolvido fora da correlação dos protocolos consultados na CASSI.",
          });
          continue;
        }
      }
      try {
        const buffer = await fs.promises.readFile(caminhoSeguro);
        const conteudoBase64 = buffer.toString("base64");

        const previa = await deps.retornosPrever(
          {
            estabelecimentoId: input.estabelecimentoId,
            convenioId: input.convenioId,
            conteudoBase64,
          },
          userId
        );

        if (previa.jaImportado) {
          jaImportados++;
          resultadosArquivo.push({
            arquivo: nomeArquivo,
            status: "ja_importado",
            importacaoId: previa.importacaoId ?? null,
            protocoloRecurso: previa.documento.protocoloRecurso,
            numeroLote: previa.documento.numeroLote,
            totalItens: previa.totalItens,
          });
          continue;
        }

        if (!previa.armazenamentoPronto) {
          configuracaoPendente = true;
          resultadosArquivo.push({
            arquivo: nomeArquivo,
            status: "config_pendente",
            protocoloRecurso: previa.documento.protocoloRecurso,
            numeroLote: previa.documento.numeroLote,
            totalItens: previa.totalItens,
            erro: "Armazenamento de /retornos-recursos ainda não configurado no ambiente.",
          });
          continue;
        }

        const importado = await deps.retornosImportar(
          {
            estabelecimentoId: input.estabelecimentoId,
            convenioId: input.convenioId,
            conteudoBase64,
            nomeArquivo,
            origemRecurso,
            ...(origemRecurso === "portal"
              ? { lotePortalId: input.lotePortalId }
              : {}),
            tokenPrevia: previa.tokenPrevia,
            confirmar: true,
          },
          userId
        );

        importados++;
        resultadosArquivo.push({
          arquivo: nomeArquivo,
          status: "importado",
          importacaoId: importado.importacaoId,
          protocoloRecurso: previa.documento.protocoloRecurso,
          numeroLote: previa.documento.numeroLote,
          totalItens: previa.totalItens,
        });
      } catch (errArq: unknown) {
        errosImportacao++;
        const msgBruta =
          errArq instanceof Error ? errArq.message : "Erro ao importar XML.";
        const msg =
          sanitizarTextoErroWorkerRpa(msgBruta, segredosCredencial) ||
          "Erro ao importar XML.";
        logger.warn({
          message: `[RetornoRecursoRpa] Falha ao importar ${nomeArquivo}: ${msg}`,
        });
        resultadosArquivo.push({
          arquivo: nomeArquivo,
          status: "erro",
          erro: msg,
        });
      }
    }

    const arquivosBaixados = resultadoPython.arquivosCaminhos.length;
    const statusFinal: ResultadoBuscaRetornoRecursoRpa["status"] =
      importados > 0
        ? "sucesso"
        : jaImportados > 0
          ? "ja_importado"
          : arquivosBaixados === 0
            ? "sem_dados"
            : configuracaoPendente
              ? "config_pendente"
              : "erro";

    const mensagemFinal =
      arquivosBaixados === 0
        ? resultadoPython.mensagem
        : `${portal}: ${arquivosBaixados} XML(s) baixado(s), ${importados} importado(s) para /retornos-recursos, ${jaImportados} já existente(s)${errosImportacao > 0 ? `, ${errosImportacao} erro(s)` : ""}${configuracaoPendente ? " (armazenamento de retornos pendente)" : ""}.`;

    return {
      correlationId,
      status: statusFinal,
      portal,
      mensagem: mensagemFinal,
      protocolosConsultados: protocolosConsulta.length,
      arquivosBaixados,
      importados,
      jaImportados,
      errosImportacao,
      configuracaoPendente,
      resultadosArquivo,
      itensPortal: resultadoPython.itens,
      ...(screenshotBase64 ? { screenshotBase64 } : {}),
    };
  } finally {
    deps.limparDiretorioJobPythonRpa(outputDirReal);
  }
}
