import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { interpretarGlosaAcatadaOrientacao as parse, ORIENTACAO_WRAPPER, sqlGlosaAcatadaOrientacaoJoin } from "./glosaAcatadaOrientacao";
import { camposGlosaAcatada, resumoGlosaAcatada, SQL_GLOSA_ACATADA_AGRUPADA, SQL_GLOSA_ACATADA_RESUMO, sqlGlosaAcatadaDemonstrativo } from "./glosaAcatadaDemonstrativo";
import { normalizarRecorteRecursoGlosaDemonstrativo, type RecursoGlosaDemonstrativoRecorteNormalizado } from "../shared/recursoGlosaDemonstrativoFiltros";

// Executor copiado/adaptado, sem importar módulos de testes com side-effects.
// SQLite :memory: é diferencial de lógica, NÃO homologação de MySQL/TiDB.
// CAST BINARY/UNSIGNED e funções são adaptados; DECIMAL é quantizado para duas
// casas no CAST. SQLite continua usando REAL nas operações: não prova tipos,
// precisão interna, collations nem plano do motor TiDB.
const executor = String.raw`
import sys,json,sqlite3,re,datetime,calendar
from decimal import Decimal,ROUND_HALF_UP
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
 d=date(s)
 return d.strftime(f) if d else None
def last(s):
 d=date(s); return datetime.date(d.year,d.month,calendar.monthrange(d.year,d.month)[1]).isoformat() if d else None
def regexp(pattern,text):
 if text is None:return None
 pattern=pattern.replace('[[:cntrl:]]',r'[\x00-\x1f\x7f]')
 return int(re.search(pattern,str(text)) is not None)
def decimal_cast(value,precision,scale):
 if value is None:return None
 try:return float(Decimal(str(value)).quantize(Decimal(10) ** -int(scale),rounding=ROUND_HALF_UP))
 except:return 0
# Localizar CASTs reais respeitando parênteses aninhados e literais SQL (regex
# tem parênteses). A SQL original, não um CASE reimplementado, é o input.
def adapt_casts(sql):
 out=''; i=0
 while i<len(sql):
  if sql[i]=="'":
   j=i+1
   while j<len(sql):
    if sql[j]=="'":
     if j+1<len(sql) and sql[j+1]=="'":j+=2;continue
     j+=1;break
    j+=1
   out+=sql[i:j];i=j;continue
  if sql[i:i+5].upper()=='CAST(':
   depth=1;j=i+5;quoted=False
   while j<len(sql) and depth:
    if sql[j]=="'":
     if quoted and j+1<len(sql) and sql[j+1]=="'":j+=2;continue
     quoted=not quoted
    elif not quoted:
     if sql[j]=='(':depth+=1
     elif sql[j]==')':depth-=1
    j+=1
   inside=sql[i+5:j-1]
   m=re.search(r' AS DECIMAL\(([0-9]+),([0-9]+)\)$',inside,re.I)
   if m:out+='DECIMAL_CAST('+adapt_casts(inside[:m.start()])+','+m[1]+','+m[2]+')'
   else:out+='CAST('+adapt_casts(inside)+')'
   i=j;continue
  out+=sql[i];i+=1
 return out
for name,n,f in [('REGEXP',2,regexp),('DECIMAL_CAST',3,decimal_cast),('CONCAT',-1,nullsafe(lambda *a:''.join(map(str,a)))),('CHAR',1,nullsafe(lambda n:chr(int(n)))),('CHAR_LENGTH',1,nullsafe(lambda s:len(str(s)))),('LOCATE',2,nullsafe(lambda a,b:str(b).find(str(a))+1)),('SUBSTRING',-1,nullsafe(sub)),('SUBSTRING_INDEX',3,nullsafe(idx)),('MOD',2,nullsafe(lambda a,b:a%b)),('DATE_FORMAT',2,nullsafe(fmt)),('DATE',1,nullsafe(lambda s: date(s).isoformat() if date(s) else None)),('YEAR',1,nullsafe(lambda s:part(s,'year'))),('MONTH',1,nullsafe(lambda s:part(s,'month'))),('DAY',1,nullsafe(lambda s:part(s,'day'))),('LAST_DAY',1,nullsafe(last))]:db.create_function(name,n,f)
db.create_collation('utf8mb4_bin',lambda a,b:(a>b)-(a<b))
for table,rows in p['tables'].items():
 cols=p['schema'][table]
 db.execute('CREATE TABLE '+table+' ('+', '.join(c+' '+t for c,t in cols.items())+')')
 for row in rows:db.execute('INSERT INTO '+table+' ('+','.join(row)+') VALUES ('+','.join('?' for x in row)+')',list(row.values()))
sql=adapt_casts(p['sql']).replace(' AS BINARY',' AS BLOB').replace(' AS UNSIGNED',' AS INTEGER')
print(json.dumps([dict(r) for r in db.execute(sql)]))
`;
const p3 = (recuperado = "80,00", saldo = "20,00", data = "03/02/2026", ref = "000001") => `LIMPEZA – Recurso ACATADO pela Amil (portal Amil – recurso ${ref} – pago em ${data}): R$ ${recuperado} recuperado. Saldo R$ ${saldo} sem direito contratual (recomendado já atingido). Glosa resolvida – baixar do pendente.`;
const cauda = (valor = "80,00") => `Recurso acatado – R$ ${valor} recuperado. Situação no portal: Julgado: Acatado Total (100%).`;
const p2 = (valor = "80,00") => `Recurso acatado – R$ ${valor} recuperado.`;
const p1 = (valor = "80,00", nome = "Bradesco", ref = "Orizon 000001") => `LIMPEZA – Recurso ACATADO TOTAL pelo ${nome} (prot. ${ref}) em 03/02/2026: R$ ${valor} recuperado. Glosa resolvida – baixar do pendente.`;
const composta = (head = p3(), tail = cauda()) => `${head}${ORIENTACAO_WRAPPER}${tail}`;
// Todas as identidades/valores são fictícios; sem nomes de hospital/paciente.
const demo = { id: 1, estabelecimentoId: 7, convenio_id: 8, numero_guia: "FICT-GUIA", codigo_item: "FICT-ITEM", sequencial_item: 1, data_execucao: "2026-02-03", data_pagamento: "2026-02-03", protocolo: "FICT-LOTE", valor_glosa: "100.00", recurso_id: null as number | null, classificacao_motivo: p3() };
const convenio = { id: 8, nome: "Amil", estabelecimentoId: 7 as number | null };
const recurso = { id: 10, estabelecimentoId: 7, convenioId: 8, guiaNumero: "FICT-GUIA", codigoProcedimento: "FICT-ITEM", status: "deferido", valorRecebido: null as string | null, dataPagamento: null as string | null, dataAceite: "2026-02-03" };
const schema = {
  demonstrativo: { id: "INTEGER", estabelecimentoId: "INTEGER", convenio_id: "INTEGER", numero_guia: "TEXT", codigo_item: "TEXT", sequencial_item: "INTEGER", data_execucao: "TEXT", data_pagamento: "TEXT", protocolo: "TEXT", valor_glosa: "NUMERIC", recurso_id: "INTEGER", classificacao_motivo: "TEXT" },
  recursosGlosa: { id: "INTEGER", estabelecimentoId: "INTEGER", convenioId: "INTEGER", guiaNumero: "TEXT", codigoProcedimento: "TEXT", status: "TEXT", valorRecebido: "TEXT", dataPagamento: "TEXT", dataAceite: "TEXT" },
  convenios: { id: "INTEGER", nome: "TEXT", estabelecimentoId: "INTEGER" },
};
function consultar(sql: string, rows: Record<string, unknown>[], resources: Record<string, unknown>[] = [], catalogo: Record<string, unknown>[] = [convenio]): Record<string, unknown>[] {
  return JSON.parse(execFileSync("python3", ["-c", executor], { input: JSON.stringify({ sql, schema, tables: { demonstrativo: rows, recursosGlosa: resources, convenios: catalogo } }), encoding: "utf8" }));
}
function executar(rows: Record<string, unknown>[], resources: Record<string, unknown>[] = [], catalogo: Record<string, unknown>[] = [convenio], recorte?: RecursoGlosaDemonstrativoRecorteNormalizado) {
  const { colunas, join } = sqlGlosaAcatadaDemonstrativo(recorte);
  return consultar(`SELECT d.id, ${colunas} FROM demonstrativo d ${join} ORDER BY d.id`, rows, resources, catalogo).map(r => ({ id: r.id, ...camposGlosaAcatada(r) }));
}
const zero = (situacao: string) => ({ glosaAcatadaSituacao: situacao, glosaAcatadaValor: "0.00", glosaAcatadaFonte: null, glosaAcatadaDataTextual: null });
function diferencial(texto: string, glosa = "100.00", nome = "Amil") {
  const oracle = parse(texto, nome, glosa);
  const actual = executar([{ ...demo, classificacao_motivo: texto, valor_glosa: glosa }], [], [{ ...convenio, nome }])[0];
  expect(actual).toMatchObject(oracle.estado === "valida" ? { glosaAcatadaSituacao: "paga", glosaAcatadaValor: oracle.valor, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: oracle.dataTextual }
    : zero(oracle.estado === "conflito" ? "conflito" : oracle.estado === "invalida" ? "registro_invalido" : "sem_comprovacao"));
  return actual;
}

describe("P3 Amil: SQL emitida diferencial e recuperação única", () => {
  it.each([p3(), composta()])("glosa 100 recupera/soma só 80 uma vez, nunca saldo ou 100%%: %s", texto => {
    expect(diferencial(texto)).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaValor: "80.00", glosaAcatadaManualValor: "0.00" });
    const { colunas, join } = sqlGlosaAcatadaDemonstrativo();
    const input = [{ ...demo, classificacao_motivo: texto }];
    const resumo = consultar(`SELECT COUNT(*) as totalItens, ${SQL_GLOSA_ACATADA_RESUMO} FROM (SELECT ${colunas} FROM demonstrativo d ${join}) u`, input);
    expect(resumo[0].totalItens).toBe(1);
    expect(resumoGlosaAcatada(resumo)).toEqual({ totalValorGlosaAcatada: "80.00", totalItensGlosaAcatada: 1, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 0 });
    const grouped = consultar(`SELECT ${SQL_GLOSA_ACATADA_AGRUPADA} FROM (SELECT ${colunas} FROM demonstrativo d ${join}) u`, input)[0];
    expect(Number(grouped.glosaAcatadaValor)).toBe(80); expect(grouped.qtdGlosasAcatadas).toBe(1);
  });
  it.each([
    ["100,00", "0,00", "100.00"], ["0,01", "0,00", "0.01"], ["0,10", "0,20", "0.30"],
    ["0,01", "0,29", "0.30"], ["1.080,00", "20,00", "1100.00"],
    ["1.234,56", "2.345,67", "3580.23"], ["12.345.678,90", "0,01", "12345678.91"],
    ["99.999.999,99", "0,00", "99999999.99"], ["99.999.999,98", "0,01", "99999999.99"],
    ["99999999,99", "99999999,99", "199999999.98"],
  ])("residual zero/milhar/limite decimal %s + %s = %s", (recuperado, saldo, glosa) => {
    expect(diferencial(p3(recuperado, saldo), glosa).glosaAcatadaSituacao).toBe("paga");
    expect(diferencial(composta(p3(recuperado, saldo), cauda(recuperado)), glosa).glosaAcatadaSituacao).toBe("paga");
  });
  it.each([
    ["80,00", "19,99", "100.00"], ["80,00", "20,01", "100.00"], ["0,00", "100,00", "100.00"],
    ["100,01", "0,00", "100.00"], ["80,00", "20,00", "0"], ["80,00", "20,00", "-100.00"],
    ["100000000,00", "0,00", "100000000.00"], ["80,00", "100000000,00", "100000080.00"],
  ])("soma/range incompatível bloqueia %s + %s para %s", (recuperado, saldo, glosa) => {
    expect(diferencial(p3(recuperado, saldo), glosa)).toMatchObject(zero("registro_invalido"));
  });
  it.each(["100.001", "100,00", "NaN", ""])("glosa malformada não é arredondada para uma soma válida: %s", glosa => {
    expect(diferencial(p3(), glosa)).toMatchObject(zero("registro_invalido"));
    expect(diferencial(composta(), glosa)).toMatchObject(zero("registro_invalido"));
  });
  it.each(["", "-20,00", "+20,00", "020,00", "20.00", "20,000", "1,234.56", "1.23,45", "1e2,00", "NaN", "∞", "２０,００", "999.999.999,99"])("moeda inválida em recuperado ou saldo: %s", valor => {
    expect(diferencial(p3(valor))).toMatchObject(zero("registro_invalido"));
    expect(diferencial(p3("80,00", valor))).toMatchObject(zero("registro_invalido"));
  });
  it("divergência válida do wrapper é conflito sem valor", () => {
    expect(diferencial(composta(p3(), cauda("70,00")))).toMatchObject(zero("conflito"));
  });
  it.each([cauda("0,00"), cauda("100,01"), cauda("-80,00"), cauda("080,00"), p2(), `${cauda()} Estorno.`])("wrapper inválido mantém equivalência: %s", tail => {
    expect(diferencial(composta(p3(), tail))).toMatchObject(zero("registro_invalido"));
  });
  it.each([
    cauda().replace("100%", "80%"), cauda().replace("Acatado Total", "Acatado Parcial"),
    cauda().replace("Situação", "Situacao"), cauda().replace("recuperado.", "recuperado. Não."),
    cauda().replace("recuperado.", "recuperado.\n"), `${cauda()}\n`, `${cauda()}\x00`,
  ])("somente cauda Julgado exata fica permitida: %s", tail => {
    expect(diferencial(composta(p3(), tail))).toMatchObject(zero("registro_invalido"));
  });
  it.each(["29/02/2024", "29/02/2000", "01/01/1000", "31/12/9999"])("datas civis válidas: %s", data => {
    expect(diferencial(p3("80,00", "20,00", data)).glosaAcatadaSituacao).toBe("paga");
  });
  it.each(["29/02/2026", "31/04/2026", "29/02/2100", "00/02/2026", "03/00/2026", "03/13/2026", "03/02/0000", "03/02/0999", "3/02/2026", "03/2/2026", "03/02/26", "03/02/02026", "2026-02-03", "03/02/２０２６"])("datas inválidas: %s", data => {
    expect(diferencial(p3("80,00", "20,00", data))).toMatchObject(zero("registro_invalido"));
  });
  it.each(["0", "000001", "0".repeat(30), "", "0".repeat(31), "000001A", "+000001", "-000001", "000001/01", " 000001", "000001 ", "０００００１", "Orizon 000001", "Não 000001", "Estorno 000001", "000\t001", "000\n001"])("referência ASCII fechada equivale ao TS: %s", ref => {
    diferencial(p3("80,00", "20,00", "03/02/2026", ref));
  });
  it.each([
    (s: string) => `Não: ${s}`, (s: string) => `Hipótese: ${s}`, (s: string) => `Será pago: ${s}`,
    (s: string) => `“${s}”`, (s: string) => `'${s}'`, (s: string) => `${s} Estorno.`,
    (s: string) => `${s} Aguardando pagamento.`, (s: string) => `${s} texto extra`,
    (s: string) => ` ${s}`, (s: string) => `${s} `, (s: string) => `${s}\n`, (s: string) => `${s}\r\n`,
    (s: string) => `${s}\t`, (s: string) => `${s}\x00`, (s: string) => `${s}\x7f`,
    (s: string) => s.replace(" pago em ", " será pago em "), (s: string) => s.replace(" pago em ", " não pago em "),
    (s: string) => s.replace("(recomendado já atingido)", "(recomendação já atingido)"),
    (s: string) => s.replace("portal Amil", "portal amil"), (s: string) => s.replace("pela Amil", "pela AMIL"),
    (s: string) => s.replaceAll("–", "-"), (s: string) => s.replace("80,00 recuperado", "80,00 estornado"),
    (s: string) => s.replace("R$ 80,00", "USD 80,00"),
  ])("negativa/futuro/citação/controle/texto extra jamais paga", modificar => {
    expect(diferencial(modificar(p3())).glosaAcatadaSituacao).not.toBe("paga");
    expect(diferencial(modificar(composta())).glosaAcatadaSituacao).not.toBe("paga");
  });
  it.each([
    `${p3()}\n${cauda()}`, `${cauda()}${ORIENTACAO_WRAPPER}${p3()}`,
    `${composta()}${ORIENTACAO_WRAPPER}${cauda()}`, `${p3()}${ORIENTACAO_WRAPPER}${p3()}`,
    `${p3()}\r\nOrientação: ${cauda()}`, `${p3()}\nOrientacao: ${cauda()}`, `${p3()}\nOrientação:  ${cauda()}`,
  ])("múltiplas caudas e delimitadores não normalizados equivalem ao TS: %s", texto => {
    expect(diferencial(texto).glosaAcatadaSituacao).not.toBe("paga");
  });
  it.each(["Amil", "Bradesco", "Convênio Fictício"])("Julgado/enriquecida isolada não paga %s", nome => {
    expect(diferencial(cauda(), "100.00", nome)).toMatchObject(zero("registro_invalido"));
    expect(diferencial("Situação no portal: Julgado: Acatado Total (100%).", "100.00", nome)).toMatchObject(zero("sem_comprovacao"));
  });
  it("dataAceite não prova pagamento nem substitui a data explícita P3", () => {
    expect(executar([{ ...demo, recurso_id: 10, classificacao_motivo: "Julgado: Acatado Total (100%)." }], [recurso])[0]).toMatchObject(zero("sem_comprovacao"));
    expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, dataAceite: "2025-01-01" }])[0]).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaDataTextual: "2026-02-03" });
    expect(executar([{ ...demo, recurso_id: 10, classificacao_motivo: p3("80,00", "20,00", "31/04/2026") }], [recurso])[0]).toMatchObject(zero("registro_invalido"));
  });
});

describe("P3 Amil: guardas globais e catálogo, sem prevalência", () => {
  it.each(["amil", "AMIL", "Amil ", " Amil", "Amil Saúde", "Amil Assistência", "Amiĺ", "Bradesco", "Convênio Fictício"])("catálogo literal incompatível: %s", nome => {
    expect(diferencial(p3(), "100.00", nome)).toMatchObject(zero("registro_invalido"));
  });
  it("não faz busca global por Amil para contornar a PK local", () => {
    const outro = { ...convenio, id: 9 };
    expect(executar([demo], [], [{ ...convenio, nome: "Convênio Fictício" }, outro])[0]).toMatchObject(zero("registro_invalido"));
    expect(executar([demo], [], [outro])[0]).toMatchObject(zero("registro_invalido"));
  });
  it.each([{ estabelecimentoId: null }, { estabelecimentoId: 0 }, { convenio_id: null }, { convenio_id: 0 }, { convenio_id: 99 }])("identidade de hospital/convênio inválida: %j", extra => {
    expect(executar([{ ...demo, ...extra }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it("convênio fora do hospital é inválido; PK global explícita continua permitida", () => {
    expect(executar([demo], [], [{ ...convenio, estabelecimentoId: 99 }])[0]).toMatchObject(zero("registro_invalido"));
    expect(executar([demo], [], [{ ...convenio, estabelecimentoId: null }])[0].glosaAcatadaSituacao).toBe("paga");
    expect(executar([demo], [], [])[0]).toMatchObject(zero("registro_invalido"));
  });
  it.each([null, 7])("homônimo no mesmo escopo ou global é ambíguo: %s", escopo => {
    expect(executar([demo], [], [convenio, { ...convenio, id: 9, estabelecimentoId: escopo }])[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it("homônimo fora do escopo e caixa diferente não fazem lookup/normalização", () => {
    for (const outro of [{ ...convenio, id: 9, estabelecimentoId: 99 }, { ...convenio, id: 9, nome: "amil" }]) expect(executar([demo], [], [convenio, outro])[0].glosaAcatadaSituacao).toBe("paga");
  });
  it.each([{ sequencial_item: null }, { sequencial_item: 0 }, { sequencial_item: -1 }, { numero_guia: "" }, { numero_guia: " " }, { codigo_item: "" }, { data_execucao: null }, { data_execucao: "2026-02-30" }])("sem referência segura do item: %j", extra => {
    expect(executar([{ ...demo, ...extra }])[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it.each([p3(), "", "Orientação genérica"])("duplicação bloqueia integralmente, inclusive sem nota: %s", texto => {
    const rows = executar([demo, { ...demo, id: 2, classificacao_motivo: texto }]);
    expect(rows[0]).toMatchObject(zero("vinculo_ambiguo"));
    if (texto === p3()) expect(rows[1]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it.each([p3("70,00", "30,00"), p2(), composta(), `Não: ${p3()}`])("nota divergente testemunha conflito para P3: %s", texto => {
    expect(executar([demo, { ...demo, id: 2, classificacao_motivo: texto }])[0]).toMatchObject(zero("conflito"));
  });
  it("P3 testemunha conflito de candidato P2, não apenas o inverso", () => {
    const rows = executar([{ ...demo, classificacao_motivo: p2() }, { ...demo, id: 2 }]);
    rows.forEach(r => expect(r).toMatchObject(zero("conflito")));
  });
  it.each([{ codigo_item: "FICT-OUTRO" }, { data_execucao: "2025-01-01" }, { sequencial_item: null }, { sequencial_item: 0 }])("mudança de código/data/sem sequencial não dribla guia: %j", extra => {
    expect(executar([demo, { ...demo, id: 2, ...extra }])[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it("mesma nota em dois itens distintos preserva multiplicidade legítima", () => {
    const rows = executar([demo, { ...demo, id: 2, sequencial_item: 2 }]);
    expect(rows).toHaveLength(2); rows.forEach(r => expect(r).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaValor: "80.00" }));
  });
  it("igualdade binária de guia e identidade de hospital/convênio não misturam escopos", () => {
    for (const extra of [{ numero_guia: "fict-guia" }, { estabelecimentoId: 99 }, { convenio_id: 99 }]) expect(executar([demo, { ...demo, id: 2, ...extra }])[0].glosaAcatadaSituacao).toBe("paga");
  });
  it.each([{ estabelecimentoId: 99 }, { convenioId: 99 }, { guiaNumero: "FICT-OUTRO" }, { codigoProcedimento: "FICT-OUTRO" }, { id: 99 }, { status: "invalidado" }, { status: null }])("nota não contorna recurso incompatível: %j", extra => {
    expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, ...extra }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it("cancelado não paga, indeferido conflita, compartilhado global é ambíguo", () => {
    expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, status: "cancelado" }])[0]).toMatchObject(zero("sem_comprovacao"));
    expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, status: "indeferido" }])[0]).toMatchObject(zero("conflito"));
    expect(executar([{ ...demo, recurso_id: 10 }, { ...demo, id: 2, recurso_id: 10, estabelecimentoId: 99, valor_glosa: "0", classificacao_motivo: "" }], [recurso])[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it.each([{ valorRecebido: "-80.00" }, { valorRecebido: "80.001" }, { dataPagamento: "2026-02-30" }])("manual inválido mantém sua guarda: %j", extra => {
    expect(executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, ...extra }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it.each([{ valorRecebido: "80.00", dataPagamento: "2026-02-03" }, { valorRecebido: "70.00", dataPagamento: "2026-02-03" }, { valorRecebido: "80.00" }, { dataPagamento: "2026-02-03" }])("manual+nota conflitam até com mesmo valor/data: %j", extra => {
    const row = executar([{ ...demo, recurso_id: 10 }], [{ ...recurso, ...extra }])[0];
    expect(row).toMatchObject(zero("conflito"));
    expect(row.glosaAcatadaManualValor).toBe(extra.valorRecebido && extra.dataPagamento ? extra.valorRecebido : "0.00");
  });
  it("fallback manual sem nota permanece elegível, sem novos requisitos de identidade", () => {
    expect(executar([{ ...demo, recurso_id: 10, classificacao_motivo: "Sem afirmação financeira", sequencial_item: null }], [{ ...recurso, status: "indeferido", valorRecebido: "70.00", dataPagamento: "2026-02-03" }])[0]).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaValor: "70.00", glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null });
  });
  it("P1/P2 Bradesco e Orizon não mudam na SQL", () => {
    for (const texto of [p1(), p2(), `${p1()}${ORIENTACAO_WRAPPER}${p2()}`]) expect(diferencial(texto, "100.00", "Bradesco").glosaAcatadaValor).toBe("80.00");
    expect(diferencial(`${p1()}${ORIENTACAO_WRAPPER}${cauda()}`, "100.00", "Bradesco")).toMatchObject(zero("registro_invalido"));
  });
});

describe("P3 Amil: recorte #212 não recorta testemunhas globais", () => {
  const recorte = normalizarRecorteRecursoGlosaDemonstrativo({ estabelecimentoId: 7, convenioId: 8, competencias: ["2026-02"], recebimentoIds: [1] });
  it.each([p3(), "", "Orientação genérica", p3("70,00", "30,00"), `Não: ${p3()}`])("duplicação/conflito fora de competência/id e glosa zero: %s", texto => {
    const rows = executar([demo, { ...demo, id: 2, data_pagamento: "2025-01-01", valor_glosa: "0", classificacao_motivo: texto }], [], [convenio], recorte);
    expect(rows[0]).toMatchObject(zero(texto === p3() || texto === "" || texto === "Orientação genérica" ? "vinculo_ambiguo" : "conflito"));
  });
  it("P3 fora do recorte é testemunha conflitante para P2 candidato", () => {
    expect(executar([{ ...demo, classificacao_motivo: p2() }, { ...demo, id: 2, data_pagamento: "2025-01-01" }], [], [convenio], recorte)[0]).toMatchObject(zero("conflito"));
  });
  it("homônimo fora do recorte continua ambíguo", () => {
    expect(executar([demo], [], [convenio, { ...convenio, id: 9 }], recorte)[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it("vínculo de recurso duplicado em outro hospital/glosa zero continua bloqueando", () => {
    expect(executar([{ ...demo, recurso_id: 10 }, { ...demo, id: 2, recurso_id: 10, estabelecimentoId: 99, data_pagamento: "2025-01-01", valor_glosa: "0", classificacao_motivo: "" }], [recurso], [convenio], recorte)[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it("fonte mantém otimização somente em dn, não em o/c_outro", () => {
    const sql = sqlGlosaAcatadaOrientacaoJoin(recorte);
    expect(sql).toContain("WHERE dn.estabelecimentoId = 7 AND dn.convenio_id = 8");
    expect(sql).toContain("DATE_FORMAT(dn.data_pagamento, '%Y-%m') IN ('2026-02')");
    expect(sql).toContain("dn.id IN (1)");
    expect(sql).not.toMatch(/(?:o|c_outro)\.(?:data_pagamento|valor_glosa|id) IN/);
    expect(sql).not.toContain("?");
  });
});
