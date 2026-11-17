import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { CODIGO_GLOSA_DEMONSTRATIVO_SQL } from "./recursoGlosaDemonstrativoCodigoSql";
import type { PrecoAplicavel } from "./contratosPrecoAplicavel";
import { montarFiltroDecisaoDemonstrativoSql } from "../shared/recursoGlosaDemonstrativoFiltros";
const { acesso } = vi.hoisted(() => ({ acesso: vi.fn() }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirAcessoEstabelecimento: acesso }));
import { aplicarSugestaoContratualDemonstrativo, classificarGlosaContratual, enriquecerGlosaContratualDemonstrativo, selecionarPrecoHistoricoSeguro } from "./glosaContratualDemonstrativo";
const dialect = new MySqlDialect();
const preco = (over: any = {}): PrecoAplicavel => ({ id: 1, convenioId: 8, estabelecimentoId: 7, codigo: "X", nome: "Fictício", tipo: "taxas", valor: "100.00", vigenciaInicio: new Date("2025-01-01Z"), ativo: "sim", porte: null, ...over });
const item = (over: any = {}) => ({ id: 11, convenioId: 8, convenioCanonicoId: 8, convenioEstabelecimentoId: 7, codigo: "X", descricao: "Fictício", dataExecucao: "2025-06-01", qtde: "2.000", valorPago: "150.00", valorGlosa: "80.00", glosaAceita: 0, classificacaoGlosa: "pendente", recursoStatus: "sem_recurso", recursoId: null, justificativa: null, ...over });
function banco(rows = [item()], opts: { affected?: unknown; badReadback?: boolean; failUpdate?: number; precos?: any[]; contratos?: any[] } = {}) {
  const committed: any[] = []; const pending: any[] = []; const queries: any[] = []; let rollbacks = 0;
  const tx = { execute: vi.fn(async (q: any) => {
    const query = dialect.sqlToQuery(q); queries.push(query);
    if (/SELECT d.id/.test(query.sql)) return [rows];
    if (/FROM contratos_convenios/.test(query.sql)) return [opts.contratos ?? [{ id: 1, dataInicio: "2025-01-01", dataFim: "2025-12-31", status: "vencido" }]];
    if (/FROM tabelasPreco/.test(query.sql)) return [opts.precos ?? [preco(), preco({ id: 2, valor: "300.00", vigenciaInicio: new Date("2026-01-01Z") })]];
    if (/UPDATE demonstrativo/.test(query.sql)) {
      if (opts.failUpdate === pending.length + 1) throw new Error("synthetic failure");
      pending.push({ texto: query.params[0], valor: query.params[1], id: query.params[2] });
      return [{ affectedRows: opts.affected === undefined ? 1 : opts.affected }];
    }
    if (/SELECT valor_recurso/.test(query.sql)) {
      const last = pending.at(-1); const row = rows.find(r => r.id === last.id)!;
      return [[{ valorRecurso: opts.badReadback ? "0.00" : last.valor, justificativa: last.texto, recursoStatus: "recurso_criado", recursoId: null, glosaAceita: 0, classificacaoGlosa: row.classificacaoGlosa }]];
    }
    throw new Error("Unexpected synthetic SQL");
  }) };
  const db = { transaction: vi.fn(async (fn: any) => { try { const result = await fn(tx); committed.push(...pending); return result; } catch (err) { rollbacks++; pending.length = 0; throw err; } }), execute: tx.execute };
  return { db: db as any, tx, committed, queries, get rollbacks() { return rollbacks; } };
}
const input = { estabelecimentoId: 7, userId: 1, recebimentoIds: [11] };
beforeEach(() => { acesso.mockReset(); acesso.mockResolvedValue(undefined); });
describe("composição PR184 sobre PR194: contrato no filtro operacional", () => {
  it.each(["recursar", "aceita", "pendente"] as const)("%s restringe IDs pelo predicado canônico antes do preço e da escrita", async decisao => {
    // A leitura simulada representa ID que já saiu do filtro; não há fallback.
    const b = banco([]);
    const result = await aplicarSugestaoContratualDemonstrativo(b.db, { ...input, decisao });
    expect(b.queries[0].sql).toContain(montarFiltroDecisaoDemonstrativoSql(decisao).trim());
    expect(b.queries[0].sql).toContain("d.id IN (11)");
    expect(b.queries[0].sql).toContain("FOR UPDATE");
    expect(result).toMatchObject({ aplicados: 0, ignorados: { nao_encontrado: 1 } });
    expect(b.queries).toHaveLength(1);
    expect(b.committed).toHaveLength(0);
  });
  it("todos preserva aplicação contratual sem adicionar filtro de decisão", async () => {
    const b = banco();
    expect((await aplicarSugestaoContratualDemonstrativo(b.db, { ...input, decisao: "todos" })).aplicados).toBe(1);
    expect(b.queries[0].sql).not.toContain("CASE WHEN");
    expect(b.committed).toHaveLength(1);
  });
  it.each([{ decisao: "aceitar" }, { decisaoAnalise: "recursar" }, { decisao: "pendente' OR 1=1" }])("recusa entrada fora do contrato operacional %j sem banco", async over => {
    const b = banco();
    await expect(aplicarSugestaoContratualDemonstrativo(b.db, { ...input, ...over } as any)).rejects.toThrow();
    expect(b.db.transaction).not.toHaveBeenCalled();
    expect(b.committed).toHaveLength(0);
  });
});
describe("PR184 código de glosa canônico da main", () => {
  it("preserva exatamente TRIM/NULLIF e fallback regex numérico como CHAR", () => {
    expect(CODIGO_GLOSA_DEMONSTRATIVO_SQL()).toBe("COALESCE(NULLIF(TRIM(d.codigo_glosa), ''), CASE WHEN d.erro_tiss REGEXP '^[0-9]+' THEN CAST(REGEXP_SUBSTR(d.erro_tiss, '^[0-9]+') AS CHAR) ELSE NULL END)");
  });
  it("SEM_CODIGO usa IS NULL na expressão inteira, não igualdade ao marcador", async () => {
    const b = banco();
    const result = await aplicarSugestaoContratualDemonstrativo(b.db, { ...input, codigoGlosa: "SEM_CODIGO" });
    expect(b.queries[0].sql).toContain(`AND ${CODIGO_GLOSA_DEMONSTRATIVO_SQL()} IS NULL`);
    expect(b.queries[0].params).not.toContain("SEM_CODIGO");
    expect(b.queries[0].sql).not.toContain("AND (d.codigo_glosa =");
    expect(result.aplicados).toBe(1);
  });
  it.each(["100", "00100", "CODIGO-FICTICIO", "CODIGO'FICTICIO"])("%s compara código explícito aparado ou prefixo regex com parâmetro", async codigoGlosa => {
    const b = banco();
    await aplicarSugestaoContratualDemonstrativo(b.db, { ...input, codigoGlosa });
    expect(b.queries[0].sql).toContain(`AND ${CODIGO_GLOSA_DEMONSTRATIVO_SQL()} = ?`);
    expect(b.queries[0].params).toContain(codigoGlosa);
    expect(b.queries[0].sql).not.toContain("AND (d.codigo_glosa =");
    expect(b.committed).toHaveLength(1);
  });
  it("sem filtro de motivo não acrescenta predicado de código", async () => {
    const b = banco(); await aplicarSugestaoContratualDemonstrativo(b.db, input);
    expect(b.queries[0].sql).not.toContain(CODIGO_GLOSA_DEMONSTRATIVO_SQL());
  });
});
describe("PR184 cálculo decimal", () => {
  it("limita sugestão à glosa sem alterar o original", () => {
    const r = item(); expect(classificarGlosaContratual(r, preco())).toMatchObject({ classificacaoContrato: "glosa_indevida", valorContratadoTotal: 200, valorRecursoSugeridoContrato: 50 });
    expect(classificarGlosaContratual(item({ valorPago: "0.00", valorGlosa: "0.01" }), preco()).valorRecursoSugeridoContrato).toBe(0.01);
    expect(r.valorGlosa).toBe("80.00");
  });
  it.each([0, "0", null, undefined, "", -1, NaN, Infinity, "0.0001", "1000000000"])("não converte quantidade inválida %s em 1", qtde => {
    expect(classificarGlosaContratual(item({ qtde }), preco())).toMatchObject({ classificacaoContrato: "indeterminado", valorRecursoSugeridoContrato: 0 });
  });
  it.each([null, "", -1, NaN, Infinity, "0.001", "10000000000"])("fecha com valor pago inválido %s", valorPago => {
    expect(classificarGlosaContratual(item({ valorPago }), preco()).classificacaoContrato).toBe("indeterminado");
  });
  it("calcula centavos sem tolerância arbitrária nem float", () => {
    expect(classificarGlosaContratual(item({ qtde: "3", valorPago: "0.29", valorGlosa: "0.01" }), preco({ valor: "0.10" }))).toMatchObject({ valorContratadoTotal: 0.3, valorRecursoSugeridoContrato: 0.01 });
    expect(classificarGlosaContratual(item({ valorPago: "200.00" }), preco()).classificacaoContrato).toBe("glosa_contratual_legitima");
    expect(classificarGlosaContratual(item({ valorPago: "201.00" }), preco()).classificacaoContrato).toBe("conforme_contrato");
  });
  it("recusa overflow de total contratado", () => expect(classificarGlosaContratual(item({ qtde: "999999999.999" }), preco()).classificacaoContrato).toBe("indeterminado"));
});
describe("PR184 preço histórico fail-closed", () => {
  it("seleciona preço histórico e hospital específico sem usar preço futuro", () => {
    const antigo = preco(); expect(selecionarPrecoHistoricoSeguro([antigo, preco({ id: 2, vigenciaInicio: new Date("2026-01-01Z") }), preco({ id: 3, estabelecimentoId: null, valor: "90.00" })], 7, 8, "X", "2025-06-01")).toBe(antigo);
  });
  it("recusa empate inclusive valores iguais e versão inativa mais recente", () => {
    expect(selecionarPrecoHistoricoSeguro([preco(), preco({ id: 2 })], 7, 8, "X", "2025-06-01")).toBeUndefined();
    expect(selecionarPrecoHistoricoSeguro([preco(), preco({ id: 2, ativo: "nao", vigenciaInicio: new Date("2025-03-01Z") })], 7, 8, "X", "2025-06-01")).toBeUndefined();
  });
  it("não utiliza preço de porte nem outro hospital/convênio", () => {
    expect(selecionarPrecoHistoricoSeguro([preco({ estabelecimentoId: 9 }), preco({ convenioId: 10 }), preco({ procedimentoFonte: "preco_portes" })], 7, 8, "X", "2025-06-01")).toBeUndefined();
  });
  it("distingue ausência, contrato ambíguo e falha de consulta", async () => {
    const empty = banco([item()], { precos: [] });
    expect((await enriquecerGlosaContratualDemonstrativo(empty.db, 7, [item()]))[0].classificacaoContrato).toBe("sem_preco_tabela");
    const ambiguous = banco([item()], { contratos: [{ dataInicio: "2025-01-01", dataFim: "2025-12-31" }, { dataInicio: "2025-01-01", dataFim: "2025-12-31" }] });
    expect((await enriquecerGlosaContratualDemonstrativo(ambiguous.db, 7, [item()]))[0].classificacaoContrato).toBe("indeterminado");
    expect((await enriquecerGlosaContratualDemonstrativo({ execute: async () => { throw new Error("secret SQL"); } } as any, 7, [item()]))[0]).toMatchObject({ classificacaoContrato: "auditoria_indisponivel", valorRecursoSugeridoContrato: 0 });
  });
  it("cache não mistura quantidade e valores de itens no mesmo preço", async () => {
    const b = banco(); const r = await enriquecerGlosaContratualDemonstrativo(b.db, 7, [item(), item({ qtde: "1", valorPago: "90.00" })]);
    expect(r.map(x => x.valorRecursoSugeridoContrato)).toEqual([50, 10]);
  });
});
describe("PR184 transação/autorização/readback", () => {
  it("recalcula no servidor com locks, recorte e readback; não muda decisão nem cria recurso", async () => {
    const b = banco(); const r = await aplicarSugestaoContratualDemonstrativo(b.db, { ...input, convenioId: 8, guia: "G", competencias: ["2025-06"] });
    expect(r).toMatchObject({ aplicados: 1, valorTotalSugerido: 50 }); expect(b.committed).toHaveLength(1);
    expect(acesso).toHaveBeenCalledWith(1, 7, "editar", b.tx);
    expect(b.queries[0].sql).toContain("FOR UPDATE"); expect(b.queries[0].sql).toContain("data_pagamento");
    const writes = b.queries.filter(q => /UPDATE demonstrativo/.test(q.sql)); expect(writes).toHaveLength(1);
    expect(writes[0].sql).not.toContain("classificacao_glosa ="); expect(b.queries.some(q => /INSERT/.test(q.sql))).toBe(false);
  });
  it.each([0, 2, "1", NaN])("reverte quando affectedRows é %s", async affected => {
    const b = banco([item()], { affected }); await expect(aplicarSugestaoContratualDemonstrativo(b.db, input)).rejects.toThrow("não confirmada"); expect(b.committed).toHaveLength(0); expect(b.rollbacks).toBe(1);
  });
  it("reverte readback divergente e falha no segundo update", async () => {
    const b = banco([item()], { badReadback: true }); await expect(aplicarSugestaoContratualDemonstrativo(b.db, input)).rejects.toThrow("não confirmada"); expect(b.committed).toHaveLength(0);
    const c = banco([item(), item({ id: 12 })], { failUpdate: 2 }); await expect(aplicarSugestaoContratualDemonstrativo(c.db, { ...input, recebimentoIds: [11, 12] })).rejects.toThrow(); expect(c.committed).toHaveLength(0); expect(c.rollbacks).toBe(1);
  });
  it("preserva aceitas com zero, decisões e recursos vinculados/enviados", async () => {
    const b = banco([item({ classificacaoGlosa: "aceitar", valorRecurso: "0.00" }), item({ id: 12, glosaAceita: 1 }), item({ id: 13, recursoId: 6 }), item({ id: 14, recursoStatus: "recurso_enviado" })]);
    expect(await aplicarSugestaoContratualDemonstrativo(b.db, { ...input, recebimentoIds: [11,12,13,14] })).toMatchObject({ aplicados: 0, ignorados: { glosa_aceita: 2, recurso_ja_enviado: 2 } }); expect(b.committed).toHaveLength(0);
  });
  it("preserva justificativa manual e permite troca apenas explícita de um item", async () => {
    const b = banco([item({ justificativa: "MANUAL" })]); expect((await aplicarSugestaoContratualDemonstrativo(b.db, input)).ignorados.ja_possui_justificativa).toBe(1);
    expect((await aplicarSugestaoContratualDemonstrativo(b.db, { ...input, sobrescreverJustificativa: true })).aplicados).toBe(1);
    await expect(aplicarSugestaoContratualDemonstrativo(b.db, { ...input, recebimentoIds: [11,12], sobrescreverJustificativa: true })).rejects.toThrow();
  });
  it.each([{ convenioCanonicoId: null }, { convenioEstabelecimentoId: 9 }, { convenioId: 9 }, { id: 12 }])("recusa identidade inválida %j antes de escrever", async over => {
    const b = banco([item(over)]); await expect(aplicarSugestaoContratualDemonstrativo(b.db, { ...input, convenioId: 8 })).rejects.toThrow("Identidade"); expect(b.committed).toHaveLength(0);
  });
  it("falha de permissão dentro da transação não consulta nem escreve", async () => {
    acesso.mockRejectedValue(new Error("DENIED")); const b = banco(); await expect(aplicarSugestaoContratualDemonstrativo(b.db, input)).rejects.toThrow("DENIED"); expect(b.tx.execute).not.toHaveBeenCalled();
  });
  it("zero itens no recorte não amplia seleção", async () => {
    const b = banco([]); expect(await aplicarSugestaoContratualDemonstrativo(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { nao_encontrado: 1 } }); expect(b.committed).toHaveLength(0);
  });
});

describe.each([
  ["contratos", /FROM contratos_convenios/],
  ["preços", /FROM tabelasPreco/],
  ["preflight", /SELECT d.id/],
  ["readback", /SELECT valor_recurso/],
] as const)("PR184 guard do driver: %s", (_fase, consulta) => {
  it.each([
    { nome: "ACK no lugar de linhas", valor: { affectedRows: 1 } },
    { nome: "null", valor: null },
    { nome: "undefined", valor: undefined },
    { nome: "escalar", valor: "inválido" },
    { nome: "linha null", valor: [null] },
    { nome: "linha undefined", valor: [undefined] },
    { nome: "linha escalar", valor: [1] },
    { nome: "linha array", valor: [[]] },
  ])("reverte transação inteira com $nome", async ({ valor }) => {
    const b = banco();
    const executar = b.tx.execute.getMockImplementation()!;
    b.tx.execute.mockImplementation(async q => consulta.test(dialect.sqlToQuery(q).sql) ? [valor] : executar(q));
    await expect(aplicarSugestaoContratualDemonstrativo(b.db, input)).rejects.toThrow("Linhas contratuais não confirmadas");
    expect(b.committed).toHaveLength(0);
    expect(b.rollbacks).toBe(1);
  });

  if (_fase === "contratos" || _fase === "preços") {
    it("output inválido não vira sem preço nem recuperação na leitura", async () => {
      const b = banco();
      const executar = b.tx.execute.getMockImplementation()!;
      b.tx.execute.mockImplementation(async q => consulta.test(dialect.sqlToQuery(q).sql) ? [{ affectedRows: 0 }] : executar(q));
      const result = await enriquecerGlosaContratualDemonstrativo(b.db, 7, [item()]);
      expect(result[0]).toMatchObject({ statusAuditoriaContrato: "indisponivel", classificacaoContrato: "auditoria_indisponivel", valorRecursoSugeridoContrato: 0 });
      expect(b.committed).toHaveLength(0);
    });
  }
});
