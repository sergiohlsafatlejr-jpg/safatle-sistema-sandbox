import { randomUUID } from "node:crypto";
import { RoboBase, type CredenciaisConvenio } from "../RoboBase";
import { validarUrlPortalConvenio } from "../cofreCredenciais";
import { processarArquivoRpa } from "../importador";
import { verificarCancelamentoRpa } from "../rpaCancelamento";
import {
  executarWorkerPythonRpa,
  limparDiretorioJobPythonRpa,
  sanitizarTextoErroWorkerRpa,
} from "../pythonBridge";
import { logger } from "../../_core/logger";

const URL_PADRAO_BRADESCO =
  "https://wwws.bradescosaude.com.br/PCBS-GerenciadorPortal/td/loginReferenciado.do";

export class RoboBradesco extends RoboBase {
  constructor() {
    super("Bradesco_Bot");
  }

  async executar(
    credenciais: CredenciaisConvenio,
    parametros?: {
      competencia?: string;
      dataInicial?: string;
      dataFinal?: string;
      signal?: AbortSignal;
      deadlineAt?: number;
    }
  ) {
    const contexto = { signal: parametros?.signal, deadlineAt: parametros?.deadlineAt ?? Date.now() + 10 * 60_000 };
    const verificarCancelamento = () => verificarCancelamentoRpa(contexto);
    verificarCancelamento();
    const scope = this.criarScopeImportacaoRpa(credenciais);
    const downloadPath = this.criarDiretorioDownloadRpa(scope);

    try {
      if (!credenciais.codigoPrestadorOperadora?.trim()) {
        throw new Error(
          "Credencial Bradesco exige código do prestador (referenciado) configurado."
        );
      }
      const urlValidada = validarUrlPortalConvenio(
        credenciais.url || URL_PADRAO_BRADESCO,
        "BRADESCO",
        credenciais.registroAns
      );
      const correlationId = randomUUID();

      const resultadoPython = await executarWorkerPythonRpa({
        scriptName: "bradesco_demonstrativos.py",
        timeoutMs: Math.max(1, contexto.deadlineAt - Date.now()),
        ...(parametros?.signal ? { signal: parametros.signal } : {}),
        payload: {
          correlationId,
          operacao: "DEMONSTRATIVOS",
          credenciais: {
            url: urlValidada,
            login: credenciais.login,
            senha: credenciais.senha,
            codigoPrestadorOperadora: credenciais.codigoPrestadorOperadora,
            registroAns: credenciais.registroAns,
            estabelecimentoId: credenciais.estabelecimentoId,
            convenioId: credenciais.convenioId,
            parametrosExtras: credenciais.parametrosExtras ?? undefined,
          },
          parametros: {
            competencia: parametros?.competencia ?? "",
            ...(parametros?.dataInicial ? { dataInicial: parametros.dataInicial } : {}),
            ...(parametros?.dataFinal ? { dataFinal: parametros.dataFinal } : {}),
          },
          outputDir: downloadPath,
          headless: this.resolverModoHeadless(),
        },
      });

      verificarCancelamento();
      if (resultadoPython.ok !== true ||
          !["sucesso", "sem_dados"].includes(resultadoPython.status) ||
          Number(resultadoPython.metricas.erros) > 0) {
        const msgSegura = sanitizarTextoErroWorkerRpa(resultadoPython.mensagem, [
          credenciais.senha,
          credenciais.login,
        ]);
        throw new Error(
          msgSegura || `Execução Bradesco falhou (${resultadoPython.status}).`
        );
      }

      let arquivosImportados = 0;
      let registrosTotais = 0;
      let ignorados = 0;
      let errosImportacao = 0;

      for (const nomeArquivo of resultadoPython.arquivos) {
        verificarCancelamento();
        const caminhoSeguro = this.resolverArquivoDownloadRpa(downloadPath, nomeArquivo);
        const importacao = await processarArquivoRpa(
          caminhoSeguro,
          nomeArquivo,
          scope,
          parametros?.competencia,
          contexto
        );
        verificarCancelamento();
        if (importacao.success) {
          if ("skipped" in importacao && importacao.skipped) {
            ignorados++;
          } else {
            arquivosImportados++;
            registrosTotais += Number(importacao.registros || 0);
          }
        } else {
          errosImportacao++;
          logger.warn({
            message: "[BradescoRpa] XML recusado na importação.",
          });
        }
      }

      verificarCancelamento();
      return {
        status: errosImportacao > 0 ? "erro" : resultadoPython.arquivos.length === 0 ? "sem_dados" : "sucesso",
        mensagem:
          resultadoPython.arquivos.length === 0
            ? "Nenhum arquivo disponível."
            : `Bradesco: ${resultadoPython.arquivos.length} XML(s) baixado(s), ${arquivosImportados} importado(s) (${registrosTotais} registros), ${ignorados} já existente(s).`,
        arquivosBaixados: resultadoPython.arquivos.length,
        arquivosImportados,
        registrosImportados: registrosTotais,
      };
    } finally {
      limparDiretorioJobPythonRpa(downloadPath);
    }
  }
}
