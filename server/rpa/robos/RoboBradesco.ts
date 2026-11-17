import { randomUUID } from "node:crypto";
import { RoboBase, type CredenciaisConvenio } from "../RoboBase";
import { validarUrlPortalConvenio } from "../cofreCredenciais";
import { processarArquivoRpa } from "../importador";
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
    }
  ) {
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
        timeoutMs: 10 * 60_000,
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

      if (!resultadoPython.ok) {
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

      for (const nomeArquivo of resultadoPython.arquivos) {
        const caminhoSeguro = this.resolverArquivoDownloadRpa(downloadPath, nomeArquivo);
        const importacao = await processarArquivoRpa(
          caminhoSeguro,
          nomeArquivo,
          scope,
          parametros?.competencia
        );
        if (importacao.success) {
          if ("skipped" in importacao && importacao.skipped) {
            ignorados++;
          } else {
            arquivosImportados++;
            registrosTotais += Number(importacao.registros || 0);
          }
        } else {
          logger.warn({
            message: `[${this.nome}] XML ${nomeArquivo} recusado na importação: ${importacao.error}`,
          });
        }
      }

      return {
        status: "sucesso",
        mensagem:
          resultadoPython.arquivos.length === 0
            ? resultadoPython.mensagem
            : `Bradesco: ${resultadoPython.arquivos.length} XML(s) baixado(s), ${arquivosImportados} importado(s) (${registrosTotais} registros), ${ignorados} já existente(s).`,
        arquivosBaixados: resultadoPython.arquivos.length,
        arquivosImportados,
        registrosImportados: registrosTotais,
        pastaDownload: downloadPath,
      };
    } finally {
      limparDiretorioJobPythonRpa(downloadPath);
    }
  }
}
