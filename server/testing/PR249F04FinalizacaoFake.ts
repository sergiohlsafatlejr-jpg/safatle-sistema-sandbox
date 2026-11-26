import type {
  CatalogoFinalizacaoClaim,
  CatalogoFinalizacaoResposta,
  CatalogoFinalizacaoStore,
} from "../catalogoMatMedUploadFinalizacao";

type Registro = {
  identidade: Pick<CatalogoFinalizacaoClaim, "userId" | "estabelecimentoId" | "manifestHash">;
  executionId: string;
  estado: "ocupado" | "incerto" | "replay";
  resposta?: CatalogoFinalizacaoResposta;
};

/**
 * SOMENTE TESTES: simula operações linearizáveis e registros compartilhados.
 * NÃO prova persistência física, CAS de banco ou segurança multi-instância.
 * Jamais compor este Map no router default ou no bootstrap da aplicação.
 */
export function criarFinalizacaoFakePR249F04() {
  const registros = new Map<string, Registro>();
  const fault = {
    claimAckPerdido: false,
    concluirAntesPersistir: false,
    concluirAckPerdido: false,
    marcarIncertaFalha: false,
  };
  const copia = <T>(valor: T): T => JSON.parse(JSON.stringify(valor));
  const mesmaIdentidade = (r: Registro, c: CatalogoFinalizacaoClaim) =>
    r.identidade.userId === c.userId &&
    r.identidade.estabelecimentoId === c.estabelecimentoId &&
    r.identidade.manifestHash === c.manifestHash;
  const posse = (c: CatalogoFinalizacaoClaim) => {
    const r = registros.get(c.sessionId);
    if (!r || !mesmaIdentidade(r, c) || r.executionId !== c.executionId) {
      throw new Error("CAS_REJEITADO_TESTE");
    }
    return r;
  };
  const store: CatalogoFinalizacaoStore = {
    async assertAvailable() {},
    async adquirir(c) {
      const r = registros.get(c.sessionId);
      if (r) {
        if (!mesmaIdentidade(r, c)) return { estado: "conflito" };
        if (r.estado === "replay") return { estado: "replay", resposta: copia(r.resposta!) };
        return { estado: r.estado };
      }
      if (c.now >= c.expiresAt) return { estado: "expirado" };
      registros.set(c.sessionId, {
        identidade: { userId: c.userId, estabelecimentoId: c.estabelecimentoId, manifestHash: c.manifestHash },
        executionId: c.executionId,
        estado: "ocupado",
      });
      if (fault.claimAckPerdido) throw new Error("CLAIM_ACK_PERDIDO_TESTE");
      return { estado: "adquirido" };
    },
    async concluir(c, resposta) {
      const r = posse(c);
      if (r.estado === "replay") {
        if (JSON.stringify(r.resposta) !== JSON.stringify(resposta)) throw new Error("TERMINAL_DIVERGENTE_TESTE");
        return;
      }
      if (fault.concluirAntesPersistir) throw new Error("CONCLUSAO_NAO_PERSISTIDA_TESTE");
      r.resposta = copia(resposta);
      r.estado = "replay";
      if (fault.concluirAckPerdido) throw new Error("CONCLUSAO_ACK_PERDIDO_TESTE");
    },
    async marcarIncerta(c) {
      if (fault.marcarIncertaFalha) throw new Error("STORE_INDISPONIVEL_TESTE");
      const r = posse(c);
      if (r.estado !== "replay") r.estado = "incerto";
    },
  };
  return { store, registros, fault };
}
