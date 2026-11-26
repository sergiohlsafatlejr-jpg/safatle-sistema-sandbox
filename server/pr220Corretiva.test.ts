import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const state = vi.hoisted(() => ({ db: null as any, permitted: true, getDbCalls: 0 }));
vi.mock("./db", () => ({ getDb: async () => { state.getDbCalls++; return state.db; }, getRawPool: () => null }));
vi.mock("./recursoGlosaPermissions", () => ({
  exigirAcessoEstabelecimento: async () => { if (!state.permitted) throw new Error("FORBIDDEN"); },
  exigirConvenioDoEstabelecimento: async () => { if (!state.permitted) throw new Error("FORBIDDEN"); },
}));
import { dentroToleranciaConciliacao, executarConciliacaoAutomatica, salvarJustificativaConciliacao, aplicarSugestaoContratualConciliacao, gerarJustificativasIA, replicarJustificativas, enviarGuiasConciliacaoParaLoteUnificado } from "./faturamentoUnificadoService";
import { buscarReferenciasMatMedPorItens, selecionarReferenciaMatMedAplicavel, normalizarUfCatalogo, importarCatalogoBrasindiceSimpro } from "./catalogoBrasindiceSimproService";
import { selecionarPrecosAplicaveis } from "./contratosPrecoAplicavel";
import { obterRegraAuditoriaPorConvenioHospital, construirRegraPadrao, avaliarItemXmlContraRegraContratual } from "./contratoRegrasAuditoriaService";
import { parseDataVigenciaPlanilha, parsePlanilhaTabelaPrecoConvenio } from "./tabelasPrecoImportService";
import { enriquecerGlosaContratualDemonstrativo } from "./glosaContratualDemonstrativo";
import { preflightJustificativasConciliacao } from "./justificativasConciliacaoCompat";
import { publicarTabelaPreco220, criarItemTabelaPreco220, atualizarItemTabelaPreco220, desativarItemTabelaPreco220 } from "./publicarTabelaPreco220";
import { regrasContrato220Schema } from "../shared/contratoRegras220";
import { gerarXmlRecurso } from "./xmlRecursoService";
const dialect = new MySqlDialect();
const compile = (q: any) => typeof q === "string" ? { sql: q, params: [] as any[] } : dialect.sqlToQuery(q);
function chain(rows: any[] | Error) {
  const c: any = { then: (resolve: any, reject: any) => (rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows)).then(resolve, reject) };
  for (const k of ["from", "where", "limit", "orderBy", "innerJoin"]) c[k] = () => c;
  return c;
}
const item = (extra: any = {}) => ({ id: 99, estabelecimentoId: 7, convenioId: 8, numeroGuia: "SYN", codigoItem: "SYN-1", codigoItemTuss: null,
  tipoItem: "taxas", dataExecucao: "2026-01-02", quantidade: "1", valorPago: "10.00", valorGlosa: "10.00", valorRecurso: null,
  statusConciliacao: "glosa_parcial", glosaAceita: 0, xmlRecursoGerado: 0, xmlRecursoLoteId: null, statusRecursoItem: null, ...extra });
const catalogo = (extra: any = {}) => ({ id: 1, estabelecimentoId: null, fonte: "brasindice", uf: "GO", aliquotaIcms: "19.00", codigo: "SYN-1", ativo: "sim", edicao: "SYN",
  vigenciaInicio: "2026-01-01", vigenciaFim: null, descricao: "Sintético", fatorFracionamento: "1", valorPf: "10", valorUnitarioPf: "10", ...extra });
const preco = (extra: any = {}) => ({ id: 1, convenioId: 8, estabelecimentoId: 7, codigo: "SYN-1", codigoAlternativo: null, nome: "Sintético", valor: "20.00",
  tipo: "taxas", porte: null, procedimentoFonte: null, numeroAuxiliares: null, tipoBeneficiario: null,
  valorPorteAnestesico: null, unidade: null, observacao: null, vigenciaInicio: "2026-01-01", ativo: "sim", ...extra });
function adapter(options: any = {}) {
  const a: any = { items: [item()], official: [] as any[], legacy: [] as any[], tables: ["recursos_glosa_conciliacao_justificativas", "recursos_glosa_justificativas"],
    queries: [] as any[], commits: 0, rollbacks: 0, audit: [], ...options };
  a.execute = vi.fn(async (q: any) => {
    const c = compile(q); a.queries.push(c); const s = c.sql; const p: any[] = c.params;
    if (a.fail?.(s)) throw new Error("SYNTHETIC_FAILURE");
    if (s.includes("information_schema.TABLES")) return [a.tables.map((nome: string) => ({ nome }))];
    if (s.includes("LIMIT 0")) return [[]];
    if (s.includes("LEFT JOIN conciliados_automatico ca") || s.includes("AND NOT (BINARY")) return [[]];
    if (s.includes("SELECT ca.*")) return [a.items.filter((r: any) => r.estabelecimentoId === p[0] && r.id === p[1]).map((r: any) => ({ ...r }))];
    if (s.includes("SELECT conciliadoId FROM recursos_glosa_itens")) return [a.linked ? [{ conciliadoId: p[0] }] : []];
    if (s.includes("SELECT * FROM recursos_glosa_conciliacao_justificativas")) return [a.official.filter((r: any) => r.estabelecimentoId === p[0] && r.conciliacaoId === p[1]).map((r: any) => ({ ...r }))];
    if (s.includes("SELECT * FROM recursos_glosa_justificativas")) return [a.legacy.filter((r: any) => r.conciliadoId === p[0]).map((r: any) => ({ ...r }))];
    if (s.includes("SELECT cc.id")) return [[{ id: 11, dataInicio: "2026-01-01", dataFim: "2026-12-31", status: "ativo" }]];
    if (s.includes("FROM faturamento_unificado fu")) return [[{ ...item(), codigoItem: "SYN-1" }]];
    if (s.includes("FROM convenioEstabelecimentoPrestador") || s.includes("FROM recebimentos_excel") || s.includes("FROM demonstrativo d") || s.includes("FROM motivosGlosa")) return [[]];
    if (s.includes("FROM vinculacao_codigos")) return [a.manualAliases ?? []];
    if (s.includes("FROM vinculacoes_padrao")) return [[]];
    if (s.includes("FROM tabelasPreco")) return [a.aliases ?? [preco()]];
    if (s.includes("UPDATE conciliados_automatico")) {
      if (a.zeroUpdate) return [{ affectedRows: 0 }];
      const financial = s.includes("valorRecurso = ?");
      const r = a.items.find((r: any) => r.id === p[financial ? 3 : 2]);
      if (!r) return [{ affectedRows: 0 }];
      r.statusRecursoItem = p[0]; if (financial) r.valorRecurso = p[1];
      if (a.readbackDrift) r.glosaAceita = 1;
      return [{ affectedRows: 1 }];
    }
    if (s.includes("INSERT INTO recursos_glosa_conciliacao_justificativas")) {
      a.official.push({ estabelecimentoId: p[0], conciliacaoId: p[1], numeroGuia: p[2], codigoProcedimento: p[3], justificativa: p[4], valorRecurso: p[5], classificacaoGlosa: "recursar", origemSugestao: p[6], atualizadoPorId: p[7] });
      return [{ affectedRows: 1 }];
    }
    if (s.includes("UPDATE recursos_glosa_conciliacao_justificativas")) {
      const r = a.official.find((r: any) => r.conciliacaoId === p[5]);
      Object.assign(r, { justificativa: p[0], valorRecurso: p[1], classificacaoGlosa: "recursar", origemSugestao: p[2], atualizadoPorId: p[3] });
      return [{ affectedRows: 1 }];
    }
    if (s.includes("INSERT INTO recursos_glosa_justificativas")) { a.legacy.push({ conciliadoId: p[0], justificativa: p[1] }); return [{ affectedRows: 1 }]; }
    if (s.includes("UPDATE recursos_glosa_justificativas")) { a.legacy.find((r: any) => r.conciliadoId === p[1]).justificativa = p[0]; return [{ affectedRows: 1 }]; }
    if (s.includes("DELETE FROM recursos_glosa_conciliacao_justificativas")) { a.official = a.official.filter((r: any) => r.conciliacaoId !== p[1]); return [{ affectedRows: 1 }]; }
    if (s.includes("DELETE FROM recursos_glosa_justificativas")) { a.legacy = a.legacy.filter((r: any) => r.conciliadoId !== p[0]); return [{ affectedRows: 1 }]; }
    if (s.includes("INSERT INTO auditLog")) { a.audit.push(c); return [{ affectedRows: a.zeroAudit ? 0 : 1 }]; }
    if (s.includes("DELETE FROM conciliados_automatico")) throw Object.assign(new Error("DEADLOCK"), { code: "ER_LOCK_DEADLOCK" });
    throw new Error(`UNEXPECTED_SYNTHETIC_SQL: ${s.slice(0, 100)}`);
  });
  a.transaction = vi.fn(async (fn: any) => {
    const snapshot = structuredClone({ items: a.items, official: a.official, legacy: a.legacy, audit: a.audit });
    try { const result = await fn(a); if (a.failCommit) throw new Error("COMMIT_INDETERMINADO"); a.commits++; return result; }
    catch (e) { Object.assign(a, snapshot); a.rollbacks++; throw e; }
  });
  state.db = a; return a;
}
const mutations = (a: any) => a.queries.filter((q: any) => /^\s*(INSERT|UPDATE|DELETE)/.test(q.sql));
beforeEach(() => { state.permitted = true; state.db = null; state.getDbCalls = 0; });
describe("PR220 corretiva — pertencimento, transação, estado e auditoria", () => {
  it("R01 grava oficial e legado somente após lock do item autorizado, com autor real", async () => {
    const a = adapter(); const result = await salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "Sintética" });
    expect(result).toEqual({ success: true, statusRecursoItem: "iniciado" }); expect(a.commits).toBe(1);
    expect(a.official[0].atualizadoPorId).toBe(42); expect(a.legacy[0].justificativa).toBe("Sintética");
    expect(a.queries[0].sql).toContain("FOR UPDATE"); expect(a.audit[0].params).toContain(42);
    const update = mutations(a)[0].sql; expect(update).toContain("xmlRecursoLoteId IS NULL"); expect(update).toContain("valorGlosa = ?");
  });
  it.each(["gravar", "apagar"])("R01 item estrangeiro não permite %s nem retorna sucesso", async modo => {
    const a = adapter({ items: [item({ estabelecimentoId: 8 })] });
    await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: modo === "gravar" ? "X" : "" })).rejects.toThrow("Pertencimento");
    expect(mutations(a)).toEqual([]); expect(a.rollbacks).toBe(1);
  });
  it.each([{ glosaAceita: 1 }, { xmlRecursoGerado: 1 }, { xmlRecursoLoteId: 10 }, { statusRecursoItem: "enviado" }, { statusConciliacao: "conciliado" }, { glosaAceita: "desconhecido" }])("R01/R07 estado protegido %j fecha antes da escrita", async flags => {
    const a = adapter({ items: [item(flags)] }); await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "X" })).rejects.toThrow(); expect(mutations(a)).toHaveLength(0);
  });
  it("R07 vínculo já existente impede edição", async () => { const a = adapter({ linked: true }); await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "X" })).rejects.toThrow("vinculado"); expect(mutations(a)).toHaveLength(0); });
  it.each(["zeroUpdate", "zeroAudit", "readbackDrift"])("R07 %s não confirma sucesso e rollback conserva dados", async key => {
    const a = adapter({ [key]: true }); await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "X" })).rejects.toThrow();
    expect(a.items[0].statusRecursoItem).toBeNull(); expect(a.official).toHaveLength(0); expect(a.commits).toBe(0);
  });
  it("R07 falha da justificativa após UPDATE financeiro desfaz tx inteira", async () => {
    const a = adapter({ fail: (s: string) => s.includes("INSERT INTO recursos_glosa_conciliacao_justificativas") });
    await expect(aplicarSugestaoContratualConciliacao({ estabelecimentoId: 7, conciliadoIds: [99], userId: 42 })).rejects.toThrow("SYNTHETIC_FAILURE");
    expect(a.items[0].valorRecurso).toBeNull(); expect(a.rollbacks).toBe(1); expect(a.commits).toBe(0);
  });
  it("R07 sugestão própria confirmada soma Decimal e escreve justificativa no mesmo commit", async () => {
    const a = adapter(); const res = await aplicarSugestaoContratualConciliacao({ estabelecimentoId: 7, conciliadoIds: [99], userId: 42 });
    expect(res.aplicados).toBe(1); expect(res.valorTotalSugerido).toBe(10); expect(a.items[0].valorRecurso).toBe("10.00");
    expect(a.official[0].origemSugestao).toBe("contrato"); expect(a.audit).toHaveLength(1);
    expect(a.queries.filter((q: any) => q.sql.includes("FROM tabelasPreco"))[0].sql).toContain("FOR UPDATE");
  });
  it("R07 seleção incompleta bloqueia lote todo sem aplicar primeiro", async () => {
    const a = adapter(); await expect(aplicarSugestaoContratualConciliacao({ estabelecimentoId: 7, conciliadoIds: [99, 100], userId: 42 })).rejects.toThrow("Pertencimento"); expect(mutations(a)).toHaveLength(0);
  });
  it("R07 COMMIT incerto propaga uma vez sem retry", async () => {
    const a = adapter({ failCommit: true }); await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "X" })).rejects.toThrow("COMMIT_INDETERMINADO"); expect(a.transaction).toHaveBeenCalledTimes(1);
  });
  it("R01/R07 sem autor, permissão ou transação não toca os dados", async () => {
    const a = adapter(); await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 0, justificativa: "X" })).rejects.toThrow("Identidade");
    state.permitted = false; await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "X" })).rejects.toThrow("FORBIDDEN"); expect(mutations(a)).toHaveLength(0);
    state.db = { execute: vi.fn() }; await expect(aplicarSugestaoContratualConciliacao({ estabelecimentoId: 7, conciliadoIds: [99], userId: 42 })).rejects.toThrow("Transação");
  });
});
describe("PR220 justificativas0149 sem perda do legado", () => {
  it("R11 leitura legado-only preserva fonte e escrita exige oficial", async () => {
    const a = adapter({ tables: ["recursos_glosa_justificativas"] }); const compat = await preflightJustificativasConciliacao(a, 7);
    expect(compile(compat.join).sql).toContain("recursos_glosa_justificativas"); expect(compat.legado).toBe(true);
    await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "X" })).rejects.toThrow("0149"); expect(mutations(a)).toHaveLength(0);
  });
  it("R11 leitura oficial+legado é union sem ocultar linhas antigas", async () => {
    const a = adapter(); const q = compile((await preflightJustificativasConciliacao(a, 7)).join).sql;
    expect(q).toContain("UNION ALL"); expect(q).toContain("NOT EXISTS"); expect(q).toContain("rj.estabelecimentoId = ca.estabelecimentoId");
  });
  it("R11 conflitos bloqueiam sem sobrescrever nenhuma fonte", async () => {
    const a = adapter({ official: [{ estabelecimentoId: 7, conciliacaoId: 99, numeroGuia: "SYN", codigoProcedimento: "SYN-1", justificativa: "A" }], legacy: [{ conciliadoId: 99, justificativa: "B" }] });
    await expect(salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "X" })).rejects.toThrow("conflitante"); expect(mutations(a)).toHaveLength(0);
  });
  it("R11 apagar fontes compatíveis exige item bloqueado e auditado", async () => {
    const a = adapter({ official: [{ estabelecimentoId: 7, conciliacaoId: 99, numeroGuia: "SYN", codigoProcedimento: "SYN-1", justificativa: "A" }], legacy: [{ conciliadoId: 99, justificativa: "A" }] });
    await salvarJustificativaConciliacao({ estabelecimentoId: 7, conciliadoId: 99, userId: 42, justificativa: "" });
    expect(a.official).toHaveLength(0); expect(a.legacy).toHaveLength(0); expect(a.audit).toHaveLength(1);
  });
  it("R03 DELETE com DEADLOCK não repete sem proteção", async () => {
    const a = adapter(); await expect(executarConciliacaoAutomatica({ estabelecimentoId: 7 })).rejects.toThrow("DEADLOCK");
    const deletes = a.queries.filter((q: any) => q.sql.includes("DELETE FROM conciliados_automatico")); expect(deletes).toHaveLength(1);
    expect(deletes[0].sql).toContain("recursos_glosa_justificativas"); expect(deletes[0].sql).toContain("recursos_glosa_conciliacao_justificativas");
  });
  it.each(["falha_lookup", "alias_colisivo", "manual_colisivo", "manual_contratual"])("R09/R13 %s aborta antes de DELETE ou outra mutação", async caso => {
    const a = adapter({
      fail: caso === "falha_lookup" ? (s: string) => s.includes("FROM tabelasPreco") : undefined,
      aliases: caso === "alias_colisivo" ? [preco({ codigo: "A", codigoAlternativo: "SYN-1" }), preco({ id: 2, codigo: "B", codigoAlternativo: "SYN-1" })] :
        caso === "manual_contratual" ? [preco({ codigo: "A", codigoAlternativo: "SYN-1" })] : [],
      manualAliases: caso === "manual_colisivo" ? [{ convenioId: 8, codigoHospital: "SYN-1", codigoConvenio: "A" }, { convenioId: null, codigoHospital: "SYN-1", codigoConvenio: "B" }] :
        caso === "manual_contratual" ? [{ convenioId: 8, codigoHospital: "SYN-1", codigoConvenio: "B" }] : [],
    });
    await expect(executarConciliacaoAutomatica({ estabelecimentoId: 7 })).rejects.toThrow();
    expect(mutations(a)).toEqual([]);
  });
});
describe("PR220 precisão e contexto de preços", () => {
  it("R03 teto estrito de 0.05, nunca arredonda 0.054 nem permite override maior", () => {
    expect(dentroToleranciaConciliacao({ valorFaturado: 100, valorPago: 99.5, toleranciaReais: 1 })).toBe(false);
    expect(dentroToleranciaConciliacao({ valorFaturado: 100, valorPago: 99.946 })).toBe(false);
    expect(dentroToleranciaConciliacao({ valorFaturado: 100, valorPago: 99.95 })).toBe(true);
    expect(dentroToleranciaConciliacao({ valorFaturado: 100, valorPago: 100, valorGlosaExplicita: 0.054 })).toBe(false);
    expect(dentroToleranciaConciliacao({ valorFaturado: NaN, valorPago: 0 })).toBe(false);
  });
  it.each(["31/02/2026", "2026-02-30", "01/01/2026 lixo", "2026-13-01", "", "45200.8"])("R10 data %s é rejeitada, não normalizada", val => expect(() => parseDataVigenciaPlanilha(val)).toThrow());
  it("R10 data calendário válida e fallback explícito continuam permitidos", () => {
    expect(parseDataVigenciaPlanilha("29/02/2024").toISOString().slice(0, 10)).toBe("2024-02-29");
    expect(parseDataVigenciaPlanilha(undefined, new Date("2026-01-01")).toISOString().slice(0, 10)).toBe("2026-01-01");
    expect(() => parseDataVigenciaPlanilha("31/02/2026", new Date("2026-01-01"))).toThrow();
  });
  it("R10 parser inteiro rejeita linha impossível antes de publicar", async () => {
    await expect(parsePlanilhaTabelaPrecoConvenio({ buffer: Buffer.from("codigo;descricao;valor;vigencia\nSYN;Sintético;10;31/02/2026\n"), formatoArquivo: "csv", tipoSelecionado: "taxas" })).rejects.toThrow("calendário");
  });
  it("R10 ausência de categoria/modalidade IPASGO é bloqueada", async () => {
    await expect(parsePlanilhaTabelaPrecoConvenio({ buffer: Buffer.from("codigo_tuss;descricao;categoria_a;categoria_b\nSYN;Sintético;10;20\n"), formatoArquivo: "csv", tipoSelecionado: "taxas" })).rejects.toThrow("categoria");
    await expect(parsePlanilhaTabelaPrecoConvenio({ buffer: Buffer.from("cod_procedimento;descricao;valor_total_procedimento_ambulatorial;valor_total_procedimento_internacao\nSYN;Sintético;10;20\n"), formatoArquivo: "csv", tipoSelecionado: "procedimentos", modalidadeProcedimentoIpasgo: "auto_hospitalar" })).rejects.toThrow("modalidade");
  });
  it("R10 quantidade zero não vira uma unidade", () => {
    expect(() => avaliarItemXmlContraRegraContratual({ codigoItem: "SYN", descricaoItem: "SYN", quantidade: 0, valorUnitarioXml: 10, valorTotalXml: 10, regra: construirRegraPadrao({ contratoId: 11, estabelecimentoId: 7, convenioId: 8 }) })).toThrow("Quantidade");
  });
  it("R13 alias colisivo e empate não escolhem maior ID", () => {
    const params = { estabelecimentoId: 7, convenioId: 8, codigos: ["X"], dataReferencia: "2026-01-02" };
    expect(() => selecionarPrecosAplicaveis([preco({ codigo: "A", codigoAlternativo: "X" }), preco({ id: 2, codigo: "B", codigoAlternativo: "X" })] as any, params)).toThrow("ambíguo");
    expect(() => selecionarPrecosAplicaveis([preco({ codigo: "X" }), preco({ id: 2, codigo: "X" })] as any, params)).toThrow("ambíguo");
  });
  it.each(["2026-01-01", "2026-02-30", undefined])("R04 sem cobertura/data %s não usa contrato futuro", async data => {
    const db: any = { select: vi.fn(() => chain([{ id: 222, estabelecimentoId: 7, convenioId: 8, dataInicio: "2026-09-01", dataFim: "2026-12-31", status: "ativo" }])) };
    expect(await obterRegraAuditoriaPorConvenioHospital(db, { estabelecimentoId: 7, convenioId: 8, dataReferencia: data })).toBeNull();
  });
  it("R04 empate de contratos bloqueia", async () => {
    const c = { estabelecimentoId: 7, convenioId: 8, dataInicio: "2026-01-01", dataFim: "2026-12-31", status: "ativo" };
    const db: any = { select: vi.fn(() => chain([{ ...c, id: 1 }, { ...c, id: 2 }])) };
    expect(await obterRegraAuditoriaPorConvenioHospital(db, { estabelecimentoId: 7, convenioId: 8, dataReferencia: "2026-02-01" })).toBeNull();
  });
  it("R06 UF ausente/inválida não inventa GO", () => { expect(() => normalizarUfCatalogo(undefined, "brasindice")).toThrow(); expect(() => normalizarUfCatalogo("XX", "brasindice")).toThrow(); });
  it("R06 erro lendo UF impede consulta do catálogo", async () => {
    const db: any = { select: vi.fn(() => chain(new Error("SYN_UF_ERROR"))) };
    await expect(buscarReferenciasMatMedPorItens(db, { estabelecimentoId: 7, itens: [{ codigoItem: "SYN-1", dataExecucao: "2026-01-02" }] })).rejects.toThrow("SYN_UF_ERROR"); expect(db.select).toHaveBeenCalledTimes(1);
  });
  it("R06 SP local não pode precificar hospital GO e UF desconhecida bloqueia", () => {
    expect(selecionarReferenciaMatMedAplicavel([catalogo({ estabelecimentoId: 7, uf: "SP" })] as any, { estabelecimentoId: 7, ufHospital: "GO", codigoItem: "SYN-1", dataExecucao: "2026-01-02" })).toBeNull();
    expect(selecionarReferenciaMatMedAplicavel([catalogo()] as any, { estabelecimentoId: 7, codigoItem: "SYN-1", dataExecucao: "2026-01-02" })).toBeNull();
  });
  it("R02 nome externo não determina destino DBF e não escapa TMPDIR", async () => {
    const dest = path.join(process.env.TMPDIR || os.tmpdir(), "escape-sintetico.dbf"); await fs.rm(dest, { force: true });
    await expect(importarCatalogoBrasindiceSimpro({} as any, { estabelecimentoId: null, fonte: "simpro", uf: "BR", edicao: "SYN", vigenciaInicio: "2026-01-01", nomeArquivo: "../escape-sintetico.dbf", conteudoBuffer: Buffer.from("synthetic-not-dbf") })).rejects.toThrow();
    await expect(fs.stat(dest)).rejects.toThrow();
  });
  it("R08 XML valida identidade e guias antes de qualquer DB/storage/flags", async () => {
    const a = adapter();
    await expect(gerarXmlRecurso({ estabelecimentoId: 0, guias: ["SYN"], convenioId: 8, userId: 42 })).rejects.toThrow("estabelecimento");
    await expect(gerarXmlRecurso({ estabelecimentoId: 7, guias: [""], convenioId: 8, userId: 42 })).rejects.toThrow("guia");
    expect(a.execute).not.toHaveBeenCalled();
  });
  it.each(["IA", "replicacao", "envio"])("R11 escritor %s valida escopo/autor antes de DB/IA", async modo => {
    const a = adapter();
    const chamada = modo === "IA" ? gerarJustificativasIA({ estabelecimentoId: 0, itens: [{ id: 99, codigoItem: "SYN-1", descricaoItem: "SYN" }] }) :
      modo === "replicacao" ? replicarJustificativas({ estabelecimentoId: 0, guiaOrigem: "SYN", justificativasPorItem: { "SYN-1": "Sintética" }, justificativasPorMotivo: {} }) :
      enviarGuiasConciliacaoParaLoteUnificado({ estabelecimentoId: 7, userId: 42 });
    await expect(chamada).rejects.toThrow();
    expect(a.execute).not.toHaveBeenCalled();
    expect(state.getDbCalls).toBe(0);
  });
  it("R07 MatMed exige regra manual confirmada sob lock e não grava quando ausente", async () => {
    const a = adapter({
      items: [item({ tipoItem: "medicamento" })],
    });
    const origExec = a.execute;
    a.execute = vi.fn(async (q: any) => {
      const c = compile(q);
      if (c.sql.includes("FROM contrato_regras_auditoria")) { a.queries.push(c); return [[]]; }
      return origExec(q);
    });
    const out = await aplicarSugestaoContratualConciliacao({ estabelecimentoId: 7, conciliadoIds: [99], userId: 42 });
    expect(out.aplicados).toBe(0);
    expect(mutations(a)).toEqual([]);
    expect(a.queries.some((q: any) => q.sql.includes("FROM contrato_regras_auditoria") && q.sql.includes("FOR UPDATE"))).toBe(true);
  });
  it("R07 MatMed aplica sugestão contratual em 1 clique quando regra manual e catálogo estão sob FOR UPDATE", async () => {
    const a = adapter({ items: [item({ tipoItem: "medicamento" })] });
    const origExec = a.execute;
    a.execute = vi.fn(async (q: any) => {
      const c = compile(q);
      if (c.sql.includes("FROM contrato_regras_auditoria")) { a.queries.push(c); return [[{ id: 55 }]]; }
      if (c.sql.includes("FROM catalogo_brasindice_simpro")) { a.queries.push(c); return [[{ id: 1 }]]; }
      return origExec(q);
    });
    a.select = vi.fn((fields: any) => {
      if (fields?.tipoTabelaMatMed) return { from: () => chain([{ id: 8, tipoTabelaMatMed: "somente_brasindice" }]) };
      if (fields?.uf) return { from: () => chain([{ uf: "GO" }]) };
      return {
        from: (table: any) => {
          const name = (table as any)[Symbol.for("drizzle:Name")];
          if (name === "contratos_convenios") return chain([{ id: 11, estabelecimentoId: 7, convenioId: 8, dataInicio: "2026-01-01", dataFim: "2026-12-31", status: "ativo" }]);
          if (name === "contrato_regras_auditoria") return chain([{ ...construirRegraPadrao({ contratoId: 11, estabelecimentoId: 7, convenioId: 8 }), salvaNoBanco: true, origemConfiguracao: "manual", brasindiceMargemDeflator: "100" }]);
          if (name === "catalogo_brasindice_simpro") return chain([catalogo()]);
          throw new Error("UNEXPECTED_SELECT:" + name);
        },
      };
    });
    const out = await aplicarSugestaoContratualConciliacao({ estabelecimentoId: 7, conciliadoIds: [99], userId: 42 });
    expect(out.aplicados).toBe(1);
    expect(out.valorTotalSugerido).toBe(10);
    expect(a.items[0].valorRecurso).toBe("10.00");
    expect(a.official[0].origemSugestao).toBe("contrato");
    expect(a.queries.some((q: any) => q.sql.includes("FROM contrato_regras_auditoria") && q.sql.includes("FOR UPDATE"))).toBe(true);
    expect(a.queries.some((q: any) => q.sql.includes("FROM catalogo_brasindice_simpro") && q.sql.includes("FOR UPDATE"))).toBe(true);
  });
  it("R12 schema não aceita margem infinita, horário impossível, tipo inventado ou scope ausente", () => {
    const base = { ...construirRegraPadrao({ contratoId: 11, estabelecimentoId: 7, convenioId: 8 }) };
    const { convenioId, tipoTabelaMatMed, origemConfiguracao, salvaNoBanco, ...input } = base;
    expect(regrasContrato220Schema.safeParse(input).success).toBe(true);
    for (const override of [{ brasindiceMargemDeflator: Infinity }, { horaInicioNoturno: "25:00" }, { aplicaAcrescimoEm: "mat_med" }, { estabelecimentoId: undefined }]) expect(regrasContrato220Schema.safeParse({ ...input, ...override }).success).toBe(false);
  });
  it("R14 staging inválido/alias duplicado não inicia desativação", async () => {
    const a = adapter(); await expect(publicarTabelaPreco220(a, { convenioId: 8, estabelecimentoId: 7, userId: 42, substituir: true,
      itens: [preco({ vigenciaInicio: new Date("2026-01-01") }), preco({ id: 2, codigo: "B", codigoAlternativo: "SYN-1", vigenciaInicio: new Date("2026-01-01") })] as any })).rejects.toThrow("duplicado"); expect(mutations(a)).toHaveLength(0);
  });
});

describe("PR220 preço MatMed por vigência e modo", () => {
  function bancoMatmed(mode: string, opts: any = {}) {
    const contratos = [
      { id: 11, estabelecimentoId: 7, convenioId: 8, dataInicio: "2026-01-01", dataFim: "2026-06-30", status: "ativo" },
      { id: 12, estabelecimentoId: 7, convenioId: 8, dataInicio: "2026-07-01", dataFim: "2026-12-31", status: "ativo" },
    ];
    const queries: any[] = [];
    const db: any = { execute: vi.fn(async (q: any) => {
      const c = compile(q); queries.push(c);
      const consultaContratos = c.sql.includes("FROM contratos_convenios");
      if (consultaContratos || c.sql.includes("FROM tabelasPreco")) {
        let offset = 0;
        const rows = c.sql.split(/\) UNION ALL \(/).flatMap(ramo => {
          const etiquetado = ramo.includes("AS contextoLeituraContratual");
          const etiqueta = etiquetado ? c.params[offset++] : undefined;
          const args = c.params.slice(offset, offset + 5); offset += 5;
          const selecionados = consultaContratos
            ? contratos.filter(row => row.estabelecimentoId === args[0] && row.convenioId === args[1] &&
              // O convênio sintético 8 é global (sem estabelecimentoId), como no select abaixo.
              args[1] === 8 && ["ativo", "vencendo", "renovado", "vencido"].includes(row.status) &&
              row.dataInicio <= String(args[3]) && row.dataFim >= String(args[4]))
            : [preco({ tipo: "mat_med" })].filter(row => row.convenioId === args[0] &&
              (row.estabelecimentoId == null || row.estabelecimentoId === args[1]) &&
              (row.codigo === args[2] || row.codigoAlternativo === args[3]) &&
              String(row.vigenciaInicio).slice(0, 10) <= String(args[4]));
          return selecionados.map(row => etiquetado ? { ...row, contextoLeituraContratual: etiqueta } : row);
        });
        if (offset !== c.params.length) throw new Error("SYN_SQL_BINDS_UNCONSUMED");
        return [rows];
      }
      throw new Error("SYN_SQL_UNKNOWN");
    }), select: vi.fn((fields: any) => {
      if (fields?.tipoTabelaMatMed) return { from: () => chain([{ id: 8, tipoTabelaMatMed: mode }]) };
      if (fields?.uf) return { from: () => chain([{ uf: "GO" }]) };
      return { from: (table: any) => {
        const name = (table as any)[Symbol.for("drizzle:Name")];
        if (name === "contratos_convenios") return chain(contratos);
        if (name === "contrato_regras_auditoria") {
          const c: any = chain([]);
          c.where = (where: any) => {
            const id = Number(compile(where).params.at(-1));
            return chain([{ ...construirRegraPadrao({ contratoId: id, estabelecimentoId: 7, convenioId: 8 }), origemConfiguracao: "manual", brasindiceMargemDeflator: id === 11 ? "10" : "20" }]);
          };
          return c;
        }
        if (name === "catalogo_brasindice_simpro") return chain(opts.failCatalog ? new Error("SYN_CATALOG_FAIL") : opts.emptyCatalog ? [] : [catalogo()]);
        throw new Error(`SYN_SELECT_UNKNOWN:${name}`);
      } };
    }) };
    return { db, queries };
  }
  const med = (dataExecucao: string) => ({ convenioId: 8, dataExecucao, codigo: "SYN-1", tipo: "medicamento", codigoTabela: "20", qtde: 1, valorPago: 10, valorGlosa: 10 });
  it("R04/R05 janeiro e julho consultam regras11/12 e não compartilham margem", async () => {
    const { db } = bancoMatmed("somente_brasindice");
    const out = await enriquecerGlosaContratualDemonstrativo(db, 7, [med("2026-01-02"), med("2026-07-02")]);
    expect(out.map(r => r.valorContratadoUnitario)).toEqual([11, 12]); expect(out.map(r => r.origemPrecoContratual)).toEqual(["catalogo_global", "catalogo_global"]);
  });
  it("R05 somente catálogo disponível prevalece mesmo com tabela própria existente", async () => {
    const { db, queries } = bancoMatmed("somente_brasindice");
    const out = await enriquecerGlosaContratualDemonstrativo(db, 7, [med("2026-01-02")]);
    expect(out[0].valorContratadoUnitario).toBe(11); expect(out[0].origemPrecoContratual).toBe("catalogo_global");
    expect(db.select).toHaveBeenCalled(); expect(queries.some(q => q.sql.includes("FROM tabelasPreco"))).toBe(true);
  });
  it("R05 somente catálogo ausente/falha nunca cai em preço próprio", async () => {
    for (const opts of [{ emptyCatalog: true }, { failCatalog: true }]) {
      const { db } = bancoMatmed("somente_brasindice", opts);
      const out = await enriquecerGlosaContratualDemonstrativo(db, 7, [med("2026-01-02")]);
      expect(out[0].valorContratadoUnitario).toBeNull(); expect(out[0].statusAuditoriaContrato).toBe("indisponivel");
    }
  });
  it("R05 modo desconhecido/falha não usa tabela própria em aberto", async () => {
    const { db } = bancoMatmed("inventado"); const out = await enriquecerGlosaContratualDemonstrativo(db, 7, [med("2026-01-02")]); expect(out[0].valorContratadoUnitario).toBeNull();
  });
});

describe("PR220 staging/publicação multi-tipo", () => {
  function publicationDb(opts: any = {}) {
    let next = 101;
    const rows: any[] = [preco({ id: 1, tipo: "diarias", codigo: "D", vigenciaInicio: "2026-01-01" }), preco({ id: 2, tipo: "taxas", codigo: "T", vigenciaInicio: "2026-01-01" }), preco({ id: 3, codigo: "HIST", vigenciaInicio: "2025-01-01" })];
    const initial = structuredClone(rows); const qlog: any[] = [];
    const a: any = { rows, commits: 0, rollbacks: 0, execute: vi.fn(async (q: any) => {
      const c = compile(q); qlog.push(c); const s = c.sql; const p: any[] = c.params;
      if (s.includes("SELECT id FROM convenios")) return [[{ id: 8 }]];
      if (s.includes("SELECT id, tipo")) return [rows.filter(r => r.ativo === "sim").map(r => ({ ...r }))];
      if (s.includes("SELECT * FROM tabelasPreco")) return [rows.filter(r => r.ativo === "nao").map(r => ({ ...r }))];
      if (s.includes("UPDATE tabelasPreco")) {
        const ids = p.slice(0, -2); let count = 0;
        for (const r of rows) if (ids.includes(r.id)) { r.ativo = s.includes("SET ativo = 'sim'") ? "sim" : "nao"; count++; }
        return [{ affectedRows: opts.zeroPublish && s.includes("SET ativo = 'sim'") ? 0 : count }];
      }
      if (s.includes("SELECT id FROM tabelasPreco")) return [rows.filter(r => p.includes(r.id) && r.id >= 101 && r.ativo === "sim").map(r => ({ id: r.id }))];
      if (s.includes("INSERT INTO auditLog")) { if (opts.failAudit) throw new Error("SYN_AUDIT"); return [{ affectedRows: 1 }]; }
      throw new Error("UNEXPECTED_PUBLICATION_SQL");
    }), insert: () => ({ values: async (item: any) => {
      if (opts.failSecondInsert && next === 102) throw new Error("SYN_INSERT");
      rows.push({ ...item, id: next, codigoAlternativo: item.codigoAlternativo ?? null }); return [{ affectedRows: 1, insertId: next++ }];
    } }), transaction: async (fn: any) => { try { const res = await fn(a); a.commits++; return res; } catch (err) { rows.splice(0, rows.length, ...structuredClone(initial)); a.rollbacks++; throw err; } }, qlog };
    return a;
  }
  const stage = () => [preco({ id: undefined, tipo: "diarias", codigo: "D", vigenciaInicio: new Date("2026-01-01") }), preco({ id: undefined, tipo: "taxas", codigo: "T", vigenciaInicio: new Date("2026-01-01") })] as any;
  it("R14 publica os dois tipos somente após staging validado e conserva histórico anterior", async () => {
    const db = publicationDb(); const result = await publicarTabelaPreco220(db, { convenioId: 8, estabelecimentoId: 7, userId: 42, substituir: true, itens: stage() });
    expect(result).toEqual({ inseridos: 2, erros: 0 }); expect(db.commits).toBe(1);
    expect(db.rows.filter((r: any) => r.id < 3).map((r: any) => r.ativo)).toEqual(["nao", "nao"]); expect(db.rows.find((r: any) => r.id === 3).ativo).toBe("sim");
    expect(db.rows.filter((r: any) => r.id >= 101).map((r: any) => r.ativo)).toEqual(["sim", "sim"]);
    const readStage = db.qlog.findIndex((q: any) => q.sql.includes("SELECT * FROM tabelasPreco")); const disable = db.qlog.findIndex((q: any) => q.sql.includes("UPDATE tabelasPreco")); expect(readStage).toBeLessThan(disable);
  });
  it.each(["failSecondInsert", "zeroPublish", "failAudit"])("R14 %s conserva integralmente conjunto anterior ativo e não confirma sucesso", async key => {
    const db = publicationDb({ [key]: true }); await expect(publicarTabelaPreco220(db, { convenioId: 8, estabelecimentoId: 7, userId: 42, substituir: true, itens: stage() })).rejects.toThrow();
    expect(db.commits).toBe(0); expect(db.rollbacks).toBe(1); expect(db.rows).toHaveLength(3); expect(db.rows.every((r: any) => r.ativo === "sim")).toBe(true);
  });
});


describe("PR220 rodada final — probes de catálogo, preços coordenados, IA e replicação atômica", () => {
  it("Catálogo rejeita INSERT com affectedRows=0 sem contar inseridos nem commitar", async () => {
    let committed = false;
    const db: any = {
      transaction: async (fn: any) => {
        const res = await fn({
          select: () => ({
            from: (table: any) => {
              const name = (table as any)[Symbol.for("drizzle:Name")];
              const b: any = {
                where: () => b,
                orderBy: () => b,
                limit: () => b,
                for: async () => (name === "estabelecimentos" ? [{ id: 7 }] : []),
              };
              return b;
            },
          }),
          insert: () => ({ values: async () => [{ affectedRows: 0 }] }),
        });
        committed = true;
        return res;
      },
    };
    await expect(
      importarCatalogoBrasindiceSimpro(db, {
        estabelecimentoId: 7,
        fonte: "brasindice",
        uf: "GO",
        edicao: "2055",
        vigenciaInicio: "2026-01-01",
        itensManuais: [{ codigo: "C-ZERO", descricao: "Sintético", pf: "15.00" }],
        importadoPorId: 42,
      }),
    ).rejects.toThrow("INSERCAO_CATALOGO_NAO_CONFIRMADA");
    expect(committed).toBe(false);
  });

  it("Catálogo exige readback pós-INSERT e auditoria confirmada na mesma transação", async () => {
    const dbSemReadback: any = {
      transaction: async (fn: any) =>
        fn({
          select: () => ({
            from: (table: any) => {
              const name = (table as any)[Symbol.for("drizzle:Name")];
              const b: any = {
                where: () => b,
                orderBy: () => b,
                limit: () => b,
                for: async () => (name === "estabelecimentos" ? [{ id: 7 }] : []),
              };
              return b;
            },
          }),
          insert: () => ({ values: async () => [{ affectedRows: 1 }] }),
        }),
    };
    await expect(
      importarCatalogoBrasindiceSimpro(dbSemReadback, {
        estabelecimentoId: 7,
        fonte: "brasindice",
        uf: "GO",
        edicao: "2055",
        vigenciaInicio: "2026-01-01",
        itensManuais: [{ codigo: "C-NORB", descricao: "Sintético", pf: "15.00" }],
        importadoPorId: 42,
      }),
    ).rejects.toThrow("READBACK_CATALOGO_NAO_CONFIRMADO");
  });

  it("Writers manuais de tabelasPreco (create/update/delete) tomam lock FOR UPDATE em convenios e auditam", async () => {
    const rows: any[] = [];
    const qlog: string[] = [];
    let audits = 0;
    const db: any = {
      execute: vi.fn(async (q: any) => {
        const c = compile(q);
        qlog.push(c.sql);
        if (c.sql.includes("SELECT id FROM convenios")) return [[{ id: 8 }]];
        if (c.sql.includes("AND DATE(vigenciaInicio) =")) return [[]];
        if (c.sql.includes("SELECT id, codigo, valor FROM tabelasPreco")) return [[rows[0]]];
        if (c.sql.includes("SELECT * FROM tabelasPreco")) return [[rows[0]]];
        if (c.sql.includes("UPDATE tabelasPreco SET ativo = 'nao'")) {
          rows[0].ativo = "nao";
          return [{ affectedRows: 1 }];
        }
        if (c.sql.includes("SELECT ativo FROM tabelasPreco")) return [[{ ativo: rows[0].ativo }]];
        if (c.sql.includes("INSERT INTO auditLog")) {
          audits++;
          return [{ affectedRows: 1 }];
        }
        throw new Error("UNEXPECTED_PRICE_SQL:" + c.sql);
      }),
      insert: () => ({
        values: async (val: any) => {
          rows.push({ ...val, id: 501 });
          return [{ affectedRows: 1, insertId: 501 }];
        },
      }),
      update: () => ({
        set: (val: any) => ({
          where: async () => {
            Object.assign(rows[0], val);
            return [{ affectedRows: 1 }];
          },
        }),
      }),
      transaction: async (fn: any) => fn(db),
    };

    const createdId = await criarItemTabelaPreco220(db, {
      userId: 42,
      estabelecimentoId: 7,
      item: preco({ vigenciaInicio: new Date("2026-01-01") }) as any,
    });
    expect(createdId).toBe(501);
    await atualizarItemTabelaPreco220(db, { id: 501, userId: 42, updateData: { valor: "25.00" } });
    expect(rows[0].valor).toBe("25.00");
    await desativarItemTabelaPreco220(db, { id: 501, userId: 42 });
    expect(rows[0].ativo).toBe("nao");
    expect(audits).toBe(3);
    expect(qlog.filter((s) => s.includes("SELECT id FROM convenios") && s.includes("FOR UPDATE"))).toHaveLength(3);
  });

  it("IA valida autor, transação e seleção persistida integral ANTES de chamar invokeLLM", async () => {
    const llmMod = await import("./_core/llm");
    const spyLlm = vi.spyOn(llmMod, "invokeLLM");
    spyLlm.mockClear();

    // 1. Sem userId -> falha antes de getDb / LLM
    const a1 = adapter();
    await expect(
      gerarJustificativasIA({
        estabelecimentoId: 7,
        itens: [{ id: 99, codigoItem: "SYN-1", descricaoItem: "SYN" }],
      }),
    ).rejects.toThrow("Autor obrigatório");
    expect(spyLlm).not.toHaveBeenCalled();
    expect(a1.execute).not.toHaveBeenCalled();

    // 2. Item 100 inexistente na seleção -> falha no preflight sob lock ANTES de invokeLLM
    adapter({ items: [item({ id: 99 })] });
    await expect(
      gerarJustificativasIA({
        estabelecimentoId: 7,
        userId: 42,
        itens: [
          { id: 99, codigoItem: "SYN-1", descricaoItem: "SYN" },
          { id: 100, codigoItem: "SYN-2", descricaoItem: "SYN 2" },
        ],
      }),
    ).rejects.toThrow("Pertencimento");
    expect(spyLlm).not.toHaveBeenCalled();
    spyLlm.mockRestore();
  });

  it("Replicação é atômica no lote inteiro: falha no 2º item faz rollback integral do 1º item", async () => {
    let insertCount = 0;
    const a = adapter({
      items: [
        item({ id: 99, numeroGuia: "G-DEST-1", codigoItem: "SYN-1", codigoGlosa: "1010" }),
        item({ id: 100, numeroGuia: "G-DEST-2", codigoItem: "SYN-1", codigoGlosa: "1010" }),
      ],
    });
    const origExec = a.execute;
    a.execute = vi.fn(async (q: any) => {
      const c = compile(q);
      if (c.sql.includes("SELECT ca.id, ca.codigoItem, ca.codigoGlosa, ca.numeroGuia")) {
        a.queries.push(c);
        return [a.items.map((r: any) => ({ id: r.id, codigoItem: r.codigoItem, codigoGlosa: r.codigoGlosa, numeroGuia: r.numeroGuia }))];
      }
      if (c.sql.includes("INSERT INTO recursos_glosa_conciliacao_justificativas")) {
        insertCount++;
        if (insertCount === 2) throw new Error("FALHA_SEGUNDO_ITEM_REPLICACAO");
      }
      return origExec(q);
    });

    await expect(
      replicarJustificativas({
        estabelecimentoId: 7,
        userId: 42,
        guiaOrigem: "G-ORIGEM",
        justificativasPorMotivo: { "1010-SYN-1": "Justificativa técnica replicada" },
        justificativasPorItem: {},
      }),
    ).rejects.toThrow("FALHA_SEGUNDO_ITEM_REPLICACAO");

    expect(a.commits).toBe(0);
    expect(a.rollbacks).toBe(1);
    expect(a.official).toHaveLength(0);
    expect(a.legacy).toHaveLength(0);
    expect(a.items[0].statusRecursoItem).toBeNull();
    expect(a.items[1].statusRecursoItem).toBeNull();
  });
});
