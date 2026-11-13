import { TRPCError } from "@trpc/server";
import { decisaoAnaliseDemonstrativoSchema, type DecisaoAnaliseDemonstrativo } from "../shared/recursoGlosaDemonstrativoDecisao";
import { exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";

type EscopoLeitura = {
  estabelecimentoId: number;
  convenioId?: number;
  decisaoAnalise?: DecisaoAnaliseDemonstrativo;
};

/** A extensão é somente leitura e não muda o caminho legado sem decisão. */
export async function lerDemonstrativoComDecisao<T>(
  userId: number,
  input: EscopoLeitura,
  leitura: () => Promise<T>,
): Promise<T> {
  if (input.decisaoAnalise === undefined) return leitura();
  if (!decisaoAnaliseDemonstrativoSchema.safeParse(input.decisaoAnalise).success) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Decisão de análise inválida" });
  }

  try {
    if (input.convenioId !== undefined) {
      await exigirConvenioDoEstabelecimento(userId, input.convenioId, input.estabelecimentoId, "visualizar");
    } else {
      await exigirAcessoEstabelecimento(userId, input.estabelecimentoId, "visualizar");
    }
  } catch (error) {
    // Nunca transportar mensagem/cause de driver, SQL ou dados de uma falha.
    if (error instanceof TRPCError && error.code === "FORBIDDEN") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Sem acesso ao escopo de leitura informado" });
    }
    if (error instanceof TRPCError && error.code === "NOT_FOUND") {
      throw new TRPCError({ code: "NOT_FOUND", message: "Convênio não encontrado no escopo de leitura" });
    }
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível validar o escopo de leitura" });
  }

  try {
    return await leitura();
  } catch {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível consultar as decisões registradas" });
  }
}
