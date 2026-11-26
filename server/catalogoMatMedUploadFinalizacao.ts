import type { ResultadoImportacaoCatalogo } from "./catalogoBrasindiceSimproService";

export interface CatalogoFinalizacaoErro {
  error: string;
  code?: string;
  retryable?: boolean;
  reconciliationRequired?: boolean;
}

export interface CatalogoFinalizacaoResposta {
  status: number;
  body: ResultadoImportacaoCatalogo | CatalogoFinalizacaoErro;
}

/** Identidade imutável: NÃO aceitar escopo/hash/token vindos do cliente. */
export interface CatalogoFinalizacaoClaim {
  sessionId: string;
  userId: number;
  estabelecimentoId: number | null;
  manifestHash: string;
  executionId: string;
  expiresAt: number;
  now: number;
  /** JSON imutável gerado pela rota, nunca recebido pronto do cliente. */
  metadataJson?: string;
  /** Manifesto validado/ordenado pela rota, sem bytes do arquivo. */
  partsJson?: string;
}

export type CatalogoFinalizacaoDecisao =
  | { estado: "adquirido" }
  | { estado: "replay"; resposta: CatalogoFinalizacaoResposta }
  | { estado: "ocupado" | "incerto" | "conflito" | "expirado" };

/**
 * Contrato, NÃO implementação de lock. Um adapter só pode ser composto após
 * comprovar coordenação durável/atômica multi-instância e recuperação física.
 * put/get, Map, mutex, arquivo local e marker de capacidade não cumprem isto.
 *
 * adquirir: operação linearizável, chave única sessionId, vincula ator/escopo e
 * manifesto para sempre; confirma duravelmente executionId antes de retornar
 * adquirido. Sessão expirada não recebe claim novo; replay terminal é permitido.
 * Claimed em crash/timeout fica ocupado/incerto, NUNCA automaticamente adquirível
 * por TTL/lease. Hash/escopo diferente retorna conflito, inclusive em replay.
 *
 * concluirEmTransacao: CAS pelo executionId E identidade; grava HTTP 200, JSON
 * integral/hash e terminal na MESMA tx de preços/readback/audit, antes do COMMIT.
 * concluir: para HTTP 200 só confirma ACK/readback do terminal já gravado nessa
 * tx; jamais converte processing em sucesso fora dela. Falhas anteriores ao
 * importador podem ser persistidas por CAS. Terminal é idempotente e imutável.
 * marcarIncerta: CAS de claim não terminal; NÃO reabre nem altera terminal.
 * Se qualquer ACK se perder, manter o claim não adquirível para reconciliação.
 *
 * Reconciliação é operação administrativa separada: verificar commit/rollback
 * e evidência da execução, persistir resultado ou provar ausência de efeitos
 * antes de qualquer nova tentativa. A rota HTTP nunca assume rollback nem
 * libera claim depois de iniciar o importador. Retenção não deve apagar estado
 * incerto, resultado ou identidade enquanto houver possibilidade de replay.
 */
export interface CatalogoFinalizacaoStore {
  assertAvailable(): Promise<void>;
  adquirir(claim: CatalogoFinalizacaoClaim): Promise<CatalogoFinalizacaoDecisao>;
  concluir(claim: CatalogoFinalizacaoClaim, resposta: CatalogoFinalizacaoResposta): Promise<void>;
  marcarIncerta(claim: CatalogoFinalizacaoClaim): Promise<void>;
  /** Opcionais apenas para DI/fakes legados; o adapter real deve incluir ambos. */
  obterMetadadosPersistidos?(sessionId: string, userId: number): Promise<string | null>;
  concluirEmTransacao?(tx: any, claim: CatalogoFinalizacaoClaim, resposta: CatalogoFinalizacaoResposta): Promise<void>;
}

export function erroFinalizacaoIndisponivel(): Error & { status: number; code: string } {
  return Object.assign(
    new Error("Envio em blocos indisponível: falta coordenação persistente e atômica da finalização. Nenhuma importação será iniciada."),
    { status: 503, code: "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL" },
  );
}

/** Fail-closed explícito: não existe primitiva compatível no storage/schema atual. */
export const finalizacaoCatalogoIndisponivel: CatalogoFinalizacaoStore = {
  async assertAvailable() { throw erroFinalizacaoIndisponivel(); },
  async adquirir() { throw erroFinalizacaoIndisponivel(); },
  async concluir() { throw erroFinalizacaoIndisponivel(); },
  async marcarIncerta() { throw erroFinalizacaoIndisponivel(); },
};

export function respostaFinalizacaoIncerta(): CatalogoFinalizacaoResposta {
  return {
    status: 409,
    body: {
      error: "Finalização com estado incerto. Não repita a importação nem crie outra sessão para o mesmo arquivo antes da reconciliação administrativa.",
      code: "CATALOGO_FINALIZACAO_INCERTA",
      retryable: false,
      reconciliationRequired: true,
    },
  };
}
