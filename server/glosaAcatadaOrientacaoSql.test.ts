import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { interpretarGlosaAcatadaOrientacao } from "./glosaAcatadaOrientacao";
import { camposGlosaAcatada, resumoGlosaAcatada, SQL_GLOSA_ACATADA_RESUMO, sqlGlosaAcatadaDemonstrativo } from "./glosaAcatadaDemonstrativo";

// SQLite :memory: é somente executor diferencial sintético, NÃO homologação
// MySQL/TiDB. Adapta CAST binário e registra apenas funções usadas na SQL real.
// A SQL emitida é o input, não uma reimplementação de seu CASE no test double.
const executor = String.raw`
import sys,json,sqlite3,re,datetime,calendar
p=json.load(sys.stdin); db=sqlite3.connect(':memory:'); db.row_factory=sqlite3.Row
nullsafe=lambda f:lambda *a:None if any(x is None for x in a) else f(*a)
def sub(s,start,n=None):
 i=int(start)-1 if int(start)>0 else len(str(s))+int(start)
 return str(s)[i:] if n is None else str(s)[i:i+int(n)]
def idx(s,d,n):
 parts=str(s).split(d); n=int(n)
 return d.join(parts[:n]) if n>0 else d.join(parts[n:])
def date(s):
 try: return datetime.date.fromisoformat(str(s)[:10])
 except: return None
def part(s,n):
 d=date(s); return getattr(d,n) if d else 0
def fmt(s,f):
 d=date(s); return d.isoformat() if d else None
def last(s):
 d=date(s); return datetime.date(d.year,d.month,calendar.monthrange(d.year,d.month)[1]).isoformat() if d else None
def regexp(pattern,text):
 if text is None:return None
 pattern=pattern.replace('[[:cntrl:]]',r'[\x00-\x1f\x7f]')
 return int(re.search(pattern,str(text)) is not None)
for name,n,f in [('REGEXP',2,regexp),('CONCAT',-1,nullsafe(lambda *a:''.join(map(str,a)))),('CHAR',1,nullsafe(lambda n:chr(int(n)))),('CHAR_LENGTH',1,nullsafe(lambda s:len(str(s)))),('LOCATE',2,nullsafe(lambda a,b:str(b).find(str(a))+1)),('SUBSTRING',-1,nullsafe(sub)),('SUBSTRING_INDEX',3,nullsafe(idx)),('MOD',2,nullsafe(lambda a,b:a%b)),('DATE_FORMAT',2,nullsafe(fmt)),('DATE',1,nullsafe(lambda s: date(s).isoformat() if date(s) else None)),('YEAR',1,nullsafe(lambda s:part(s,'year'))),('MONTH',1,nullsafe(lambda s:part(s,'month'))),('DAY',1,nullsafe(lambda s:part(s,'day'))),('LAST_DAY',1,nullsafe(last))]:db.create_function(name,n,f)
db.create_collation('utf8mb4_bin',lambda a,b:(a>b)-(a<b))
for table,rows in p['tables'].items():
 cols=p['schema'][table]
 db.execute('CREATE TABLE '+table+' ('+', '.join(c+' '+t for c,t in cols.items())+')')
 for row in rows:db.execute('INSERT INTO '+table+' ('+','.join(row)+') VALUES ('+','.join('?' for x in row)+')',list(row.values()))
sql=p['sql'].replace(' AS BINARY',' AS BLOB').replace(' AS UNSIGNED',' AS INTEGER')
print(json.dumps([dict(r) for r in db.execute(sql)]))
`;
const nome = "Convênio Sintético";
const p1 = (valor = "123,45", data = "03/02/2026", convenio = nome, referencia = "SYNTH-REF") => `LIMPEZA – Recurso ACATADO TOTAL pelo ${convenio} (prot. ${referencia}) em ${data}: R$ ${valor} recuperado. Glosa resolvida – baixar do pendente.`;
const p2 = (valor = "123,45") => `Recurso acatado – R$ ${valor} recuperado.`;
// Protocolo numérico fictício, exclusivamente em contexto sintético.
const referenciaOrizonSintetica = "Orizon 000001";
const p1OrizonSintetico = (referencia = referenciaOrizonSintetica) => p1("123,45", "03/02/2026", nome, referencia);
const demo = { id: 1, estabelecimentoId: 7, convenio_id: 8, numero_guia: "SYNTH-GUIA", codigo_item: "SYNTH-ITEM", sequencial_item: 1, data_execucao: "2026-02-03", valor_glosa: "123.45", recurso_id: null as number | null, classificacao_motivo: p2() };
const recurso = { id: 10, estabelecimentoId: 7, convenioId: 8, guiaNumero: "SYNTH-GUIA", codigoProcedimento: "SYNTH-ITEM", status: "deferido", valorRecebido: null as string | null, dataPagamento: null as string | null };
const convenio = { id: 8, nome, estabelecimentoId: 7 as number | null };
const schema = {
  demonstrativo: { id: "INTEGER", estabelecimentoId: "INTEGER", convenio_id: "INTEGER", numero_guia: "TEXT", codigo_item: "TEXT", sequencial_item: "INTEGER", data_execucao: "TEXT", valor_glosa: "NUMERIC", recurso_id: "INTEGER", classificacao_motivo: "TEXT" },
  recursosGlosa: { id: "INTEGER", estabelecimentoId: "INTEGER", convenioId: "INTEGER", guiaNumero: "TEXT", codigoProcedimento: "TEXT", status: "TEXT", valorRecebido: "TEXT", dataPagamento: "TEXT" },
  convenios: { id: "INTEGER", nome: "TEXT", estabelecimentoId: "INTEGER" },
};
function executarConsulta(sql: string, rows: Record<string, unknown>[], resources: Record<string, unknown>[] = [], convenios: Record<string, unknown>[] = [convenio]): Record<string, unknown>[] {
  const payload = { sql, schema, tables: { demonstrativo: rows, recursosGlosa: resources, convenios } };
  return JSON.parse(execFileSync("python3", ["-c", executor], { input: JSON.stringify(payload), encoding: "utf8" }));
}
function executar(rows: Record<string, unknown>[], resources: Record<string, unknown>[] = [], convenios: Record<string, unknown>[] = [convenio]) {
  const { colunas, join } = sqlGlosaAcatadaDemonstrativo();
  const result = executarConsulta(`SELECT d.id, ${colunas} FROM demonstrativo d ${join} ORDER BY d.id`, rows, resources, convenios);
  return result.map((r: Record<string, unknown>) => ({ id: r.id, ...camposGlosaAcatada(r) }));
}
const zero = (situacao: string) => ({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: situacao, glosaAcatadaFonte: null, glosaAcatadaDataTextual: null });

describe("SQL emitida — referência P1 Orizon numérica sintética", () => {
  it.each([referenciaOrizonSintetica, "Orizon 0", `Orizon ${"0".repeat(30)}`])("P1 numérico %s equivale ao oráculo TS", referencia => {
    const texto = p1OrizonSintetico(referencia);
    const oracle = interpretarGlosaAcatadaOrientacao(texto, nome, "123.45");
    expect(oracle).toEqual({ estado: "valida", valor: "123.45", dataTextual: "2026-02-03" });
    expect(executar([{ ...demo, classificacao_motivo: texto }])[0]).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaValor: oracle.valor, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: oracle.dataTextual });
  });
  it.each([p1OrizonSintetico(), `${p1OrizonSintetico()}\nOrientação: ${p2()}`])("P1 isolado ou com wrapper P2 de mesmo valor soma 123,45 e conta 1 na SQL: %s", texto => {
    expect(interpretarGlosaAcatadaOrientacao(texto, nome, "123.45")).toEqual({ estado: "valida", valor: "123.45", dataTextual: "2026-02-03" });
    expect(executar([{ ...demo, classificacao_motivo: texto }])).toEqual([{ id: 1, glosaAcatadaSituacao: "paga", glosaAcatadaValor: "123.45", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2026-02-03", glosaAcatadaManualValor: "0.00" }]);
    const { colunas, join } = sqlGlosaAcatadaDemonstrativo();
    const sql = `SELECT COUNT(*) as totalItens, ${SQL_GLOSA_ACATADA_RESUMO} FROM (SELECT ${colunas} FROM demonstrativo d ${join}) u`;
    const resumo = executarConsulta(sql, [{ ...demo, classificacao_motivo: texto }]);
    expect(resumo[0].totalItens).toBe(1);
    expect(resumoGlosaAcatada(resumo)).toEqual({ totalValorGlosaAcatada: "123.45", totalItensGlosaAcatada: 1, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 0 });
  });
  it.each(["Não Orizon 000001", "Estorno Orizon 000001", "Orizon Não 000001", "Orizon Estorno 000001"])("negação/estorno na referência é inválido no TS e na SQL: %s", referencia => {
    const texto = p1OrizonSintetico(referencia);
    expect(interpretarGlosaAcatadaOrientacao(texto, nome, "123.45")).toEqual({ estado: "invalida", valor: null, dataTextual: null });
    expect(executar([{ ...demo, classificacao_motivo: texto }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it.each([
    "Orizon ", `Orizon ${"0".repeat(31)}`, "Orizon  000001", " Orizon 000001", "Orizon 000001 ",
    "orizon 000001", "ORIZON 000001", "Orizon +000001", "Orizon -000001", "Orizon 000001A", "Orizon 000001/01",
    "Orizon\t000001", "Orizon\n000001", "Orizon\r\n000001", "Orizon\u00a0000001", "Orizon ０００００１",
  ])("referência Orizon malformada é inválida no TS e na SQL: %s", referencia => {
    const texto = p1OrizonSintetico(referencia);
    expect(interpretarGlosaAcatadaOrientacao(texto, nome, "123.45")).toEqual({ estado: "invalida", valor: null, dataTextual: null });
    expect(executar([{ ...demo, classificacao_motivo: texto }])[0]).toMatchObject(zero("registro_invalido"));
  });
});

describe("equivalência diferencial SQL emitida / parser TS e guardas (SQLite sintético)", () => {
  it.each([p1(), p2(), p2("45,60"), `${p1()}\nOrientação: ${p2()}`, p1("123,45", "29/02/2024"), p1("123,45", "29/02/2026"), p1("123,45", "31/04/2026"), p1("123,45", "29/02/2100"), p1("123,45", "29/02/2000"), p1("123,45", "03/02/0000"), p1("123,45", "03/02/0999"), p1("123,45", "03/02/2026", "convênio sintético"), p2("123,46"), p2("0,00"), p2("-45,60"), p2("45.60"), p2("045,60"), p2("45,600"), p2("1.23,45"), p2("999.999.999,99"), `${p2()}\n`, `Hipótese: ${p2()}`, `${p2()} Estorno.`, `${p1()}\nOrientação: ${p2("45,60")}`, `${p1()}\n${p2()}`, `${p1()}\nOrientação: ${p2()}\nOrientação: ${p2()}`, "Não", "deferido", ""])("parser e SQL têm mesmo resultado: %s", texto => {
    const oracle = interpretarGlosaAcatadaOrientacao(texto, nome, "123.45");
    const actual = executar([{ ...demo, classificacao_motivo: texto }])[0];
    const expected = oracle.estado === "valida" ? { glosaAcatadaValor: oracle.valor, glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: oracle.dataTextual }
      : zero(oracle.estado === "conflito" ? "conflito" : oracle.estado === "invalida" ? "registro_invalido" : "sem_comprovacao");
    expect(actual).toMatchObject(expected);
  });
  it.each([`${p1()}\nOrientação: ${p2("-45,60")}`, `${p1()}\nOrientação: ${p2("045,60")}`, `${p1("-45,60")}\nOrientação: ${p2()}`, `${p1()}\nOrientação: ${p2()} Estorno.`, `${p1()}\nOrientação: ${p2()}\n`])("composição conhecida inválida equivale ao parser: %s", texto => {
    expect(interpretarGlosaAcatadaOrientacao(texto, nome, "123.45").estado).toBe("invalida");
    expect(executar([{ ...demo, classificacao_motivo: texto }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it("decimal brasileiro com milhar equivale ao oráculo sem soma/truncamento", () => {
    const texto = p2("1.123,45");
    expect(interpretarGlosaAcatadaOrientacao(texto, nome, "123.45").estado).toBe("invalida");
    expect(executar([{ ...demo, classificacao_motivo: texto }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it.each([{ sequencial_item: null }, { sequencial_item: 0 }, { numero_guia: "" }, { codigo_item: "" }, { data_execucao: null }, { data_execucao: "2026-02-30" }])("identidade insuficiente %j é ambígua", extra => { expect(executar([{ ...demo, ...extra }])[0]).toMatchObject(zero("vinculo_ambiguo")); });
  it.each([{ nome: "Outro Sintético" }, { estabelecimentoId: 99 }])("catálogo P1 incompatível %j", extra => { expect(executar([{ ...demo, classificacao_motivo: p1() }], [], [{ ...convenio, ...extra }])[0]).toMatchObject(zero("registro_invalido")); });
  it("nome P1 repetido no escopo é ambíguo; homônimo de outro escopo não bloqueia", () => {
    expect(executar([{ ...demo, classificacao_motivo: p1() }], [], [convenio, { ...convenio, id: 9 }])[0]).toMatchObject(zero("vinculo_ambiguo"));
    expect(executar([{ ...demo, classificacao_motivo: p1() }], [], [convenio, { ...convenio, id: 9, estabelecimentoId: 99 }])[0].glosaAcatadaSituacao).toBe("paga");
  });
  it("catálogo global de convênio é permitido; inexistente não", () => {
    expect(executar([demo], [], [{ ...convenio, estabelecimentoId: null }])[0].glosaAcatadaSituacao).toBe("paga");
    expect(executar([demo], [], [])[0]).toMatchObject(zero("registro_invalido"));
  });
  it("mesmo item repetido/reimportado exclui ambas as PKs, mesmo fora do recorte e sem nota", () => {
    for (const text of [p2(), "", "Orientação genérica"]) {
      const rows = executar([demo, { ...demo, id: 2, classificacao_motivo: text }]);
      expect(rows[0]).toMatchObject(zero("vinculo_ambiguo"));
      if (text === p2()) expect(rows[1]).toMatchObject(zero("vinculo_ambiguo"));
    }
  });
  it("notas divergentes do mesmo item são conflito sem desempate", () => {
    const rows = executar([demo, { ...demo, id: 2, classificacao_motivo: p2("45,60") }]);
    rows.forEach(r => expect(r).toMatchObject(zero("conflito")));
  });
  it("mesma nota/valor em itens distintos preserva multiplicidade legítima", () => {
    const rows = executar([demo, { ...demo, id: 2, sequencial_item: 2 }]);
    rows.forEach(r => expect(r).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaValor: "123.45" }));
  });
  it("código/data alterados não driblam mesma guia+sequencial; sequencial ausente no outro bloqueia", () => {
    for (const extra of [{ codigo_item: "OTHER" }, { data_execucao: "2025-01-01" }, { sequencial_item: null }]) expect(executar([demo, { ...demo, id: 2, ...extra }])[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it.each([{ estabelecimentoId: 99 }, { convenioId: 99 }, { guiaNumero: "OTHER" }, { codigoProcedimento: "OTHER" }, { id: 99 }])("nota não contorna recurso incompatível %j", extra => { expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, ...extra }])[0]).toMatchObject(zero("registro_invalido")); });
  it("nota não contorna cancelamento, recurso compartilhado fora do escopo nem manual inválido", () => {
    expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, status: "cancelado" }])[0]).toMatchObject(zero("sem_comprovacao"));
    const rows = executar([{ ...demo, recurso_id: 10 }, { ...demo, id: 2, recurso_id: 10, estabelecimentoId: 99, classificacao_motivo: "" }], [recurso]);
    expect(rows[0]).toMatchObject(zero("vinculo_ambiguo"));
    expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, valorRecebido: "-45.60" }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it.each([{ valorRecebido: "123.45", dataPagamento: "2026-02-03" }, { valorRecebido: "45.60", dataPagamento: "2026-02-03" }, { valorRecebido: "123.45" }, { dataPagamento: "2026-02-03" }])("manual+nota nunca reconciliados só por valor/data %j", extra => {
    const row = executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, ...extra }])[0];
    expect(row).toMatchObject(zero("conflito"));
    if (extra.valorRecebido && extra.dataPagamento) expect(row.glosaAcatadaManualValor).toBe(extra.valorRecebido);
  });
  it("manual PR210 sem nota permanece elegível e não depende de identidade nova", () => {
    expect(executar([{ ...demo, recurso_id: 10, classificacao_motivo: "Não", sequencial_item: null }], [{ ...recurso, valorRecebido: "45.60", dataPagamento: "2026-02-03" }])[0]).toMatchObject({ glosaAcatadaValor: "45.60", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null });
  });
  it.each([p1(), p2("45,60")])("indeferimento vinculado exige conflito da nova nota sem regra de prevalência: %s", texto => {
    expect(executar([{ ...demo, recurso_id: 10, classificacao_motivo: texto }], [{ ...recurso, status: "indeferido" }])[0]).toMatchObject({
      ...zero("conflito"), glosaAcatadaManualValor: "0.00",
    });
  });
  it("indeferimento não restringe o recebimento manual PR210 sem nota", () => {
    expect(executar([{ ...demo, recurso_id: 10, classificacao_motivo: "Não", sequencial_item: null }], [{ ...recurso, status: "indeferido", valorRecebido: "45.60", dataPagamento: "2026-02-03" }])[0]).toMatchObject({
      glosaAcatadaValor: "45.60", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null,
    });
  });
});
