import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { basesMatMed, contratoRegrasAuditoria, contratosConvenios, convenios } from "../drizzle/schema";
import { regrasContrato220Schema, type RegrasContrato220Input } from "../shared/contratoRegras220";
import {
  hidratarFormRegras220,
  normalizarPayloadRegras220,
} from "../client/src/lib/regrasPrecoContrato220Ui";
import {
  obterRegrasAuditoriaContrato,
  salvarRegrasAuditoriaContrato,
} from "./contratoRegrasAuditoriaService";

// Double sintético com queries Drizzle reais e filtro estrito por predicado.
// Não comprova locks/isolation física, não importa router nem conecta a um DB.
function criarDbScoped(regra: Record<string, unknown>, origemConfiguracao = "manual") {
  const state = {
    contratos: [
      { id: 10, estabelecimentoId: 1, convenioId: 2 },
      { id: 11, estabelecimentoId: 1, convenioId: 2 },
      { id: 20, estabelecimentoId: 2, convenioId: 3 },
    ],
    convenios: [
      { id: 2, estabelecimentoId: 1, tipoTabelaMatMed: "hibrida" },
      { id: 3, estabelecimentoId: 2, tipoTabelaMatMed: "hibrida" },
    ],
    bases: [
      // #1 era PF; passou legitimamente a PMC. #2 é PF inativa.
      { id: 1, fonte: "brasindice", basePreco: "pmc", ativo: "sim", percentualPadrao: "99.00" },
      { id: 2, fonte: "brasindice", basePreco: "pf", ativo: "nao", percentualPadrao: "88.00" },
      { id: 3, fonte: "simpro", basePreco: "pf", ativo: "nao", percentualPadrao: "77.00" },
    ],
    regras: [
      { ...regra, id: 101, contratoId: 10, estabelecimentoId: 1, convenioId: 2, origemConfiguracao },
      { ...regra, id: 102, contratoId: 11, estabelecimentoId: 1, convenioId: 2, origemConfiguracao: "manual" },
      { ...regra, id: 201, contratoId: 20, estabelecimentoId: 2, convenioId: 3, origemConfiguracao: "manual" },
    ] as Array<Record<string, unknown>>,
  };
  const queries: Array<{ table: unknown; sql: string; params: unknown[]; ids: unknown[] }> = [];
  const writes: Array<{ table: unknown; ids: unknown[]; patch: unknown }> = [];
  const dialect = new MySqlDialect();
  const rowsFor = (table: unknown): Array<Record<string, unknown>> => {
    if (table === basesMatMed) return state.bases;
    if (table === contratosConvenios) return state.contratos;
    if (table === convenios) return state.convenios;
    if (table === contratoRegrasAuditoria) return state.regras;
    throw new Error("Tabela inesperada no double scoped");
  };
  const filtrar = (table: unknown, cond: any) => {
    if (!cond) throw new Error("Consulta sem scope no double");
    const { sql, params } = dialect.sqlToQuery(cond);
    if (/\bor\b/i.test(sql)) throw new Error("OR não suportado no double scoped");
    let indice = 0;
    const predicates: Array<(row: Record<string, unknown>) => boolean> = [];
    const regex = /`([a-zA-Z0-9_]+)`\s*(=|in)\s*(\((?:\?(?:,\s*\?)*)\)|\?)/gi;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(sql)) !== null) {
      const coluna = match[1].replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase());
      if (match[2].toLowerCase() === "=") {
        const expected = params[indice++];
        predicates.push((row) => row[coluna] === expected);
      } else {
        const count = (match[3].match(/\?/g) ?? []).length;
        const expected = params.slice(indice, indice + count);
        indice += count;
        predicates.push((row) => expected.includes(row[coluna]));
      }
    }
    if (predicates.length === 0 || indice !== params.length) throw new Error("Predicado não avaliado no double");
    const rows = rowsFor(table).filter((row) => predicates.every((fn) => fn(row)));
    queries.push({ table, sql, params, ids: rows.map((r) => r.id) });
    return rows;
  };
  const chainFor = (table: unknown, cond?: any, limit?: number): any => {
    const resolve = () => filtrar(table, cond).slice(0, limit);
    return {
      where: (next: any) => chainFor(table, next, limit),
      limit: (next: number) => chainFor(table, cond, next),
      then: (res: any, rej: any) => Promise.resolve().then(resolve).then(res, rej),
    };
  };
  const db: any = {
    state, queries, writes,
    select: () => ({ from: (table: unknown) => chainFor(table) }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: async (cond: any) => {
          const rows = filtrar(table, cond);
          writes.push({ table, ids: rows.map((r) => r.id), patch: { ...patch } });
          rows.forEach((row) => Object.assign(row, patch));
          return [{ affectedRows: rows.length }];
        },
      }),
    }),
    insert: () => ({ values: async () => { throw new Error("Insert não esperado para regra existente"); } }),
  };
  return db;
}

function regraRaw(over: Partial<RegrasContrato220Input> = {}): RegrasContrato220Input {
  return {
    contratoId: 10, estabelecimentoId: 1,
    matMedBasePreco: "pf",
    brasindiceBaseMatMedId: 1, brasindiceBasePreco: null, brasindiceMargemDeflator: 15,
    brasindiceRestritoBaseMatMedId: null, brasindiceRestritoBasePreco: null,
    brasindiceRestritoMargemDeflator: null,
    simproBaseMatMedId: null, simproBasePreco: null, simproMargemDeflator: 7,
    tnummBaseMatMedId: null, tnummBasePreco: null, tnummMargemDeflator: -5,
    priorizarTabelaFixaSobreCatalogo: "sim",
    prazoEnvioDias: 60, alertaPreventivoPercentual: 80,
    permiteAcrescimoUrgencia: "nao", percentualAcrescimoUrgencia: 30,
    horaInicioNoturno: "22:00", horaFimNoturno: "07:00", horarioEspecialFds: "sim",
    aplicaAcrescimoEm: "honorarios_e_sadt", observacoesRegra: "Original",
    ...over,
  };
}

async function hidratarRespostaReal(db: any, contratoId = 10, estabelecimentoId = 1, convenioId = 2) {
  const resposta = await obterRegrasAuditoriaContrato(db, { contratoId, estabelecimentoId, convenioId });
  if (!resposta) throw new Error("Resposta ausente");
  const h = hidratarFormRegras220(resposta, contratoId, estabelecimentoId);
  if (!h.ok) throw new Error(h.erro);
  return h;
}

function salvarPayloadReal(db: any, payload: RegrasContrato220Input) {
  // Igual ao boundary UI/schema -> serviço: estabelecimentoId é validado no
  // router e o serviço o obtém do contrato, não recebe um extra de autorização.
  const { estabelecimentoId: _scopeValidado, ...input } = regrasContrato220Schema.parse(payload);
  return salvarRegrasAuditoriaContrato(db, { ...input, atualizadoPorId: 9, atualizadoPorNome: "QA sintético" });
}

const casosRaw: Array<{ nome: string; over: Partial<RegrasContrato220Input> }> = [
  { nome: "tipos raw null com preset PF alterado para PMC", over: {} },
  { nome: "Restrito PF explícito com margem null e base inativa", over: {
    brasindiceBasePreco: "pmc", brasindiceRestritoBaseMatMedId: 2,
    brasindiceRestritoBasePreco: "pf", brasindiceRestritoMargemDeflator: null,
  } },
  { nome: "Restrito null herdado com margem raw inoperante e base inativa", over: {
    brasindiceBasePreco: "pmc", brasindiceRestritoBaseMatMedId: 2,
    brasindiceRestritoBasePreco: null, brasindiceRestritoMargemDeflator: 27,
  } },
  { nome: "Restrito desabilitado conserva ID, tipo e margem raw", over: {
    brasindiceBaseMatMedId: null, brasindiceBasePreco: "pf", brasindiceRestritoBaseMatMedId: 2,
    brasindiceRestritoBasePreco: "pmvg", brasindiceRestritoMargemDeflator: 32,
  } },
];

describe("P2-02 — UI raw -> schema -> serviço real scoped", () => {
  it.each(casosRaw)("roundtrip metadata conserva $nome sem extras no input", async ({ over }) => {
    const db = criarDbScoped(regraRaw(over));
    const outrosAntes = structuredClone(db.state.regras.slice(1));
    const h = await hidratarRespostaReal(db);
    expect(h.origem).not.toBeNull();
    const form = { ...h.data, observacoesRegra: "Só observação", prazoEnvioDias: 90 };
    const payload = normalizarPayloadRegras220(form, h.origem);
    expect(payload).toEqual(form);
    expect(Object.keys(payload)).toEqual(Object.keys(h.data));
    const retorno = await salvarPayloadReal(db, payload);
    const novamente = hidratarFormRegras220(retorno, 10, 1);
    if (!novamente.ok) throw new Error(novamente.erro);
    expect(novamente.data).toEqual(payload);
    expect(retorno).toMatchObject({ salvaNoBanco: true, origemConfiguracao: "manual" });
    expect(db.state.regras.slice(1)).toEqual(outrosAntes);
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].ids).toEqual([101]);
    const readsRegras = db.queries.filter((q: any) => q.table === contratoRegrasAuditoria);
    expect(readsRegras.every((q: any) => q.ids.length === 1 && q.ids[0] === 101)).toBe(true);
    expect(db.writes[0].patch.brasindiceMargemDeflator).toBe("15.00");
    expect(db.writes[0].patch.simproMargemDeflator).toBe("7.00");
  });

  it.each([
    { brasindiceMargemDeflator: 16 }, { simproMargemDeflator: 8 },
    { tnummMargemDeflator: -4 }, { priorizarTabelaFixaSobreCatalogo: "nao" as const },
    { matMedBasePreco: "pmvg" as const }, { brasindiceRestritoMargemDeflator: 0 },
    { brasindiceRestritoBasePreco: null }, { brasindiceRestritoBaseMatMedId: null },
  ])("finance edit não é restaurado e é recusado pelo guard real: %j", async (edit) => {
    // Um segundo vínculo inativo fica intacto inclusive ao retirar o ID Restrito:
    // remover um único vínculo não deve transformar o caso em edição normal válida.
    const db = criarDbScoped(regraRaw({ ...casosRaw[1].over,
      simproBaseMatMedId: 3, simproBasePreco: "pf" }));
    const antes = structuredClone(db.state);
    const h = await hidratarRespostaReal(db);
    const form = { ...h.data, ...edit, observacoesRegra: "Edit financeiro" };
    const payload = normalizarPayloadRegras220(form, h.origem);
    expect(payload).toEqual(normalizarPayloadRegras220(form));
    await expect(salvarPayloadReal(db, payload)).rejects.toThrow(/inativa/);
    expect(db.writes).toHaveLength(0);
    expect(db.state).toEqual(antes);
  });

  it("null -> PF efetivamente igual continua edit financeiro e não ganha exceção", async () => {
    const db = criarDbScoped(regraRaw());
    const antes = structuredClone(db.state);
    const h = await hidratarRespostaReal(db);
    const form = { ...h.data, brasindiceBasePreco: "pf" as const };
    const payload = normalizarPayloadRegras220(form, h.origem);
    expect(payload.brasindiceBasePreco).toBe("pf");
    await expect(salvarPayloadReal(db, payload)).rejects.toThrow(/diverge/);
    expect(db.writes).toHaveLength(0);
    expect(db.state).toEqual(antes);
  });

  it.each([
    { contratoId: 11, estabelecimentoId: 1, convenioId: 2 },
    { contratoId: 20, estabelecimentoId: 2, convenioId: 3 },
  ])("token stale de outro contrato/hospital não preserva $contratoId/$estabelecimentoId", async (scope) => {
    const db = criarDbScoped(regraRaw(casosRaw[1].over));
    const antes = structuredClone(db.state);
    const origem = await hidratarRespostaReal(db);
    const destino = await hidratarRespostaReal(db, scope.contratoId, scope.estabelecimentoId, scope.convenioId);
    const form = { ...destino.data, observacoesRegra: "Metadata destino" };
    const payload = normalizarPayloadRegras220(form, origem.origem);
    expect(payload).toEqual(normalizarPayloadRegras220(form));
    expect(payload.brasindiceRestritoMargemDeflator).toBe(0);
    await expect(salvarPayloadReal(db, payload)).rejects.toThrow(/inativa/);
    expect(db.writes).toHaveLength(0);
    expect(db.state).toEqual(antes);
  });

  it.each(["inferido_pdf", "padrao_sistema"])("resposta não manual %s não inventa autorização no servidor", async (origem) => {
    const db = criarDbScoped(regraRaw(casosRaw[1].over), origem);
    const antes = structuredClone(db.state);
    const h = await hidratarRespostaReal(db);
    expect(h.origem).toBeNull();
    const payload = normalizarPayloadRegras220({ ...h.data, observacoesRegra: "Metadata" }, h.origem);
    await expect(salvarPayloadReal(db, payload)).rejects.toThrow(/inativa/);
    expect(db.writes).toHaveLength(0);
    expect(db.state).toEqual(antes);
  });

  it("a origem UI não autoriza fingerprint persistido modificado após a resposta", async () => {
    const db = criarDbScoped(regraRaw(casosRaw[1].over));
    const h = await hidratarRespostaReal(db);
    db.state.regras[0].simproMargemDeflator = "9.00";
    const antes = structuredClone(db.state);
    const payload = normalizarPayloadRegras220({ ...h.data, observacoesRegra: "Metadata antiga" }, h.origem);
    expect(payload.simproMargemDeflator).toBe(7);
    await expect(salvarPayloadReal(db, payload)).rejects.toThrow(/inativa/);
    expect(db.writes).toHaveLength(0);
    expect(db.state).toEqual(antes);
  });
});
