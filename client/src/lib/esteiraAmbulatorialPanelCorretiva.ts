import { protocoloExternoValido } from "./esteiraAmbulatorialCorretiva";

export interface IdentidadeLotePanel {
  hospitalEstabelecimentoId: number;
  convenioId: number;
  numeroLote: string;
  competencia: string;
  arquivoXmlFinalId: number;
  tipoAtendimento: "ambulatorio_sadt" | "pronto_socorro";
}

export interface SnapshotGuiaPanel {
  contaId: number;
  arquivoXmlFinalId: number;
  contaConvenioResumoId: number;
  updatedAt: string;
}

export function identidadeLotePanelValida(lote: IdentidadeLotePanel) {
  return [lote.hospitalEstabelecimentoId, lote.convenioId, lote.arquivoXmlFinalId].every(n => Number.isSafeInteger(n) && n > 0)
    && typeof lote.numeroLote === "string" && lote.numeroLote.trim().length > 0
    && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(lote.competencia ?? "")
    && ["ambulatorio_sadt", "pronto_socorro"].includes(lote.tipoAtendimento);
}

export function dadosEnvioManualPanel(enviar: boolean, confirmado: boolean, protocolo: string) {
  if (!enviar) return { metodoEnvioConvenio: "manual" as const, protocoloEnvio: null, confirmacaoEnvioExterno: false };
  if (!confirmado || !protocoloExternoValido(protocolo)) return null;
  return { metodoEnvioConvenio: "manual" as const, protocoloEnvio: protocolo.trim(), confirmacaoEnvioExterno: true };
}

export const AVISO_ENVIO_PANEL = "Esta tela NÃO transmite XML, RPA ou TISS. Apenas registra a declaração manual de envio já realizado fora desta tela. Guias retidas, inclusive por auditoria externa IPASGO, não são liberadas por esta confirmação.";
