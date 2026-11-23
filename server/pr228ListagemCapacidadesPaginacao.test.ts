import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableColumns, getTableName } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), permission: vi.fn(), convenio: vi.fn(), scope: {
  exigirAcessoFabrica: vi.fn(), exigirHospitalProprietario: vi.fn(), resolverHospitaisAutorizados: vi.fn(), autorizarLoteHospitalar: vi.fn(),
} }));
vi.mock("./db", async original => ({ ...(await original<any>()), getDb: mocks.getDb, verificarPermissaoEstabelecimento: mocks.permission, getConvenioById: mocks.convenio }));
vi.mock("./hospitalScope", () => ({ ...mocks.scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { fabricaContas, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, convenios, credenciaisPortais } from "../drizzle/schema";
import { evidenciaAprovacaoExterna, ACAO_APROVACAO_EXTERNA, protocoloExternoReal, revisaoDocumentalExterna, versaoContaExterna } from "./fabricaAuditoriaExternaAmbulatorial";

const dialect = new MySqlDialect();
const operator = { id: 71, role: "admin", name: "Gestor sintético" };
const caller = (id = 71) => fabricaFaturamentoRouter.createCaller({ user: { ...operator, id }, req: {}, res: {} } as any);
function conta(id: number, extra: any = {}) {
  return { id, hospitalEstabelecimentoId: 3, convenioId: 55, tipoAtendimento: "ambulatorio_sadt", numeroGuia: `SYN-G${id}`, numeroLote: "SYN-L1", arquivoXmlFinalId: 777,
    contaConvenioResumoId: 1000 + id, dataEntrada: "2026-11-05", dataAlta: "2026-11-10", dataRecebimentoSafatle: "2026-11-12 08:00:00", setorAtual: "faturamento", statusSetor: "concluido",
    statusAuditoriaRegras: "conforme", totalDivergenciasRegras: 0, valorFaturadoFinal: "900.00", valorFaturadoInicial: "900.00", auditorExternoNome: "Maria Auditora Individual",
    updatedAt: new Date("2026-11-12T08:00:00Z"), ...extra };
}
const raw = (c: any) => Object.fromEntries(Object.entries(getTableColumns(fabricaContas)).map(([key, col]) => [col.name, c[key] ?? null]));
const snapshot = (c: any) => ({ id: c.contaConvenioResumoId, estabelecimentoId: c.hospitalEstabelecimentoId, convenioId: c.convenioId, numeroConta: c.numeroGuia,
  numeroLote: c.numeroLote, arquivoHospitalId: c.arquivoXmlFinalId, origem: "XML", competencia: "2026/11", valorTotal: c.valorFaturadoFinal });
function fixture(contas: any[], options: { failSnapshotId?: number } = {}) {
  const snapshots = contas.map(snapshot), itens: any[] = [], historico: any[] = [];
  const consultas: { tabela: string; params: any[] }[] = [];
  let ativas = 0, pico = 0;
  const db: any = {
    execute: vi.fn(async (q: any) => dialect.sqlToQuery(q).sql.includes("fc.*") ? [contas.map(raw), []] : [[], []]),
    select: () => ({ from: (table: any) => {
      let cond: any;
      const q: any = { where: (c: any) => { cond = c; return q; }, orderBy: () => q, limit: () => q,
        then: (ok: any, no: any) => Promise.resolve().then(async () => {
          const query = dialect.sqlToQuery(cond); consultas.push({ tabela: getTableName(table), params: query.params });
          ativas++; pico = Math.max(pico, ativas);
          try {
            await new Promise<void>(resolve => queueMicrotask(resolve));
            if (table === contasConvenioResumo && query.params[0] === options.failSnapshotId) throw new Error("SYNTHETIC_DOC_READ_FAILED");
            if (table === convenios) return [{ id: 55, estabelecimentoId: 3, registroAns: "417548", modoFechamento: "regra_fixa", diaFechamento1: 20 }];
            if (table === contasConvenioResumo) return snapshots.filter(s => s.id === query.params[0]);
            if (table === contasConvenioItens) return itens.filter(i => i.numeroConta === query.params[3]);
            if (table === fabricaHistoricoFluxo) return historico.filter(h => h.fabricaContaId === query.params[0] && h.hospitalEstabelecimentoId === query.params[1] && h.acao === query.params[2]);
            return [];
          } finally { ativas--; }
        }).then(ok, no) };
      return q;
    } }),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, consultas, snapshots, historico, pico: () => pico, docIds: () => consultas.filter(q => q.tabela === getTableName(contasConvenioResumo)).map(q => q.params[0]),
    ansCalls: () => consultas.filter(q => q.tabela === getTableName(credenciaisPortais)).length };
}
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
  mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
  mocks.permission.mockResolvedValue(true);
  mocks.convenio.mockImplementation(async (id: number) => ({ id, estabelecimentoId: 3, registroAns: "417548" }));
});
afterEach(() => vi.useRealTimers());

describe("PR228 — capacidades somente na página depois da competência ativa", () => {
  it("5.000 linhas não geram N+1 fora da página; mantém total, IDs e token individual", async () => {
    const contas = Array.from({ length: 5000 }, (_, i) => conta(i + 1));
    const f = fixture(contas);
    const out = await caller().listarContas({ page: 3, pageSize: 2, competenciaFaturamento: "2026-12" });
    expect(out).toMatchObject({ total: 5000, totalPages: 2500, page: 3, pageSize: 2 });
    expect(out.contas.map(c => c.id)).toEqual([5, 6]);
    expect(f.docIds()).toEqual([1005, 1006]); expect(f.ansCalls()).toBe(2); expect(f.pico()).toBe(1);
    expect(mocks.permission).toHaveBeenCalledTimes(2);
    for (const c of out.contas) {
      expect(c).toMatchObject({ exigeAuditoriaExterna: true, podeLiberarAuditoriaExterna: false, podeRegistrarEnvio: false, valorRegraAuditoria: "900.00" });
      const original = contas.find(x => x.id === c.id)!;
      const local: any = { select: () => ({ from: (t: any) => { const q: any = { where: () => q, then: (ok: any, no: any) => Promise.resolve(t === contasConvenioResumo ? [snapshot(original)] : []).then(ok, no) }; return q; } }) };
      expect(c.expectedVersion).toBe(versaoContaExterna(original, await revisaoDocumentalExterna(local, original, false)));
    }
  });
  it("competência filtrada antes do total/página e página vazia não enriquece nada", async () => {
    const f = fixture([conta(1), conta(2), conta(3, { setorAtual: "enviado_convenio", dataEnvioConvenio: "2026-11-15 08:00:00" })]);
    const nov = await caller().listarContas({ competenciaFaturamento: "2026-11", page: 1, pageSize: 1 });
    expect(nov.total).toBe(1); expect(nov.contas.map(c => c.id)).toEqual([3]); expect(f.docIds()).toEqual([1003]);
    f.consultas.splice(0); mocks.permission.mockClear();
    const dez = await caller().listarContas({ competenciaFaturamento: "2026-12", page: 2, pageSize: 1 });
    expect(dez.total).toBe(2); expect(dez.totalPages).toBe(2); expect(dez.contas.map(c => c.id)).toEqual([2]); expect(f.docIds()).toEqual([1002]);
    f.consultas.splice(0); mocks.permission.mockClear();
    const empty = await caller().listarContas({ competenciaFaturamento: "2026-12", page: 3, pageSize: 1 });
    expect(empty.total).toBe(2); expect(empty.contas).toEqual([]); expect(f.docIds()).toEqual([]); expect(f.ansCalls()).toBe(0); expect(mocks.permission).not.toHaveBeenCalled();
  });
  it("aprovação e versão continuam por linha; não reutiliza documento da outra guia", async () => {
    const contas = [conta(1), conta(2)], f = fixture(contas);
    const doc = await revisaoDocumentalExterna(f.db, contas[0], false);
    f.historico.push({ fabricaContaId: 1, hospitalEstabelecimentoId: 3, acao: ACAO_APROVACAO_EXTERNA, setorOrigem: "auditoria_externa", setorDestino: "auditoria_externa", usuarioId: 71,
      usuarioNome: operator.name, dataSaidaSetor: "2026-11-18 08:00:00", observacao: evidenciaAprovacaoExterna(contas[0], doc, 71, operator.name, contas[0].auditorExternoNome) });
    f.consultas.splice(0);
    const out = await caller().listarContas({ pageSize: 2 });
    expect(f.docIds()).toEqual([1001, 1002]); expect(out.contas[0].podeRegistrarEnvio).toBe(true); expect(out.contas[1].podeRegistrarEnvio).toBe(false);
    expect(out.contas[0].expectedVersion).not.toBe(out.contas[1].expectedVersion);
    const prior = out.contas[0].expectedVersion; f.snapshots[0].valorTotal = "901.00";
    const changed = await caller().listarContas({ pageSize: 1 });
    expect(changed.contas[0].expectedVersion).not.toBe(prior); expect(changed.contas[0].podeRegistrarEnvio).toBe(false);
  });
  it("nova requisição/usuário revalida autorização; falha na última linha rejeita resposta inteira", async () => {
    const f = fixture([conta(1), conta(2)]);
    await caller().listarContas({ pageSize: 2 });
    mocks.permission.mockImplementation(async (id: number) => id !== 72);
    await expect(caller(72).listarContas({ pageSize: 2 })).rejects.toBeInstanceOf(TRPCError);
    expect(mocks.permission.mock.calls.some(([id]) => id === 72)).toBe(true);
    mocks.permission.mockResolvedValue(true); fixture([conta(1), conta(2)], { failSnapshotId: 1002 });
    await expect(caller().listarContas({ pageSize: 2 })).rejects.toThrow("SYNTHETIC_DOC_READ_FAILED");
    expect(f.ansCalls()).toBe(2);
  });
  it.each(["PROT-ENV-3-INVENTADO", "prot-env-123", "PROT-ENV"])("protocolo fictício %s é rejeitado pelo helper comum", p => {
    expect(() => protocoloExternoReal(p)).toThrow(/protocolo externo real/);
  });
});
