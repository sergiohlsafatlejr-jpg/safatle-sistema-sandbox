import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  interpretarGlosaAcatadaOrientacao as parse, ORIENTACAO_WRAPPER,
  ORIENTACAO_P1_REGEX, ORIENTACAO_P2_REGEX, ORIENTACAO_P3_REGEX, ORIENTACAO_P4_REGEX,
  ORIENTACAO_P3_CAUDA_REGEX, ORIENTACAO_P3_CAUDA_PARCIAL_REGEX, sqlGlosaAcatadaOrientacaoJoin,
} from "./glosaAcatadaOrientacao";
import {
  camposGlosaAcatada, resumoGlosaAcatada, SQL_GLOSA_ACATADA_AGRUPADA,
  SQL_GLOSA_ACATADA_RESUMO, sqlGlosaAcatadaDemonstrativo,
} from "./glosaAcatadaDemonstrativo";
import {
  montarRecorteRecursoGlosaDemonstrativoSql, normalizarRecorteRecursoGlosaDemonstrativo,
  type RecursoGlosaDemonstrativoRecorteNormalizado,
} from "../shared/recursoGlosaDemonstrativoFiltros";

// SQL emitida é o input; não há CASE reimplementado como oráculo SQL.
// SQLite :memory: e funções adaptadas verificam lógica sintética, NÃO TiDB físico,
// collations, plano ou precisão interna. CAST DECIMAL quantiza duas casas, mas
// SQLite usa REAL na aritmética; exatidão monetária é testada também no parser TS.
// Nenhuma conexão, Excel, dado real ou write de aplicação; setup só em memória.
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
# Parser de CAST respeita literais SQL e parênteses aninhados do SQL original.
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
for name,n,f in [('REGEXP',2,regexp),('DECIMAL_CAST',3,decimal_cast),('CONCAT',-1,nullsafe(lambda *a:''.join(map(str,a)))),('CHAR_LENGTH',1,nullsafe(lambda s:len(str(s)))),('LOCATE',2,nullsafe(lambda a,b:str(b).find(str(a))+1)),('SUBSTRING',-1,nullsafe(sub)),('SUBSTRING_INDEX',3,nullsafe(idx)),('MOD',2,nullsafe(lambda a,b:a%b)),('DATE_FORMAT',2,nullsafe(fmt)),('DATE',1,nullsafe(lambda s: date(s).isoformat() if date(s) else None)),('YEAR',1,nullsafe(lambda s:part(s,'year'))),('MONTH',1,nullsafe(lambda s:part(s,'month'))),('DAY',1,nullsafe(lambda s:part(s,'day'))),('LAST_DAY',1,nullsafe(last))]:db.create_function(name,n,f)
db.create_collation('utf8mb4_bin',lambda a,b:(a>b)-(a<b))
for table,rows in p['tables'].items():
 cols=p['schema'][table]
 db.execute('CREATE TABLE '+table+' ('+', '.join(c+' '+t for c,t in cols.items())+')')
 for row in rows:db.execute('INSERT INTO '+table+' ('+','.join(row)+') VALUES ('+','.join('?' for x in row)+')',list(row.values()))
sql=adapt_casts(p['sql']).replace(' AS BINARY',' AS BLOB').replace(' AS UNSIGNED',' AS INTEGER')
print(json.dumps([dict(r) for r in db.execute(sql)]))
`;
const p4 = (valor = "120,00", data = "10/06/2026", ref = "123456") => `LIMPEZA – Recurso ACATADO pela Amil (portal Amil – recurso ${ref} – pago em ${data}): R$ ${valor} recuperado. Glosa resolvida – baixar do pendente.`;
const p3 = (valor = "90,00", saldo = "30,00") => p4(valor).replace(" Glosa resolvida", ` Saldo R$ ${saldo} sem direito contratual (recomendado já atingido). Glosa resolvida`);
const total = (valor = "120,00") => `Recurso acatado – R$ ${valor} recuperado. Situação no portal: Julgado: Acatado Total (100%).`;
const parcial = (valor = "90,00") => `Recurso acatado – R$ ${valor} recuperado. Situação no portal: Julgado: Acatado Parcial.`;
const p2 = (valor = "90,00") => `Recurso acatado – R$ ${valor} recuperado.`;
const p1 = () => "LIMPEZA – Recurso ACATADO TOTAL pelo Bradesco (prot. Orizon 000008) em 10/06/2026: R$ 90,00 recuperado. Glosa resolvida – baixar do pendente.";
const wrapper = (head = p4(), tail = total()) => `${head}${ORIENTACAO_WRAPPER}${tail}`;
// Identidades, guia, item, datas, referência e valores inteiramente inventados.
const demo = { id: 1, estabelecimentoId: 17, convenio_id: 18, numero_guia: "SYNTH-8A-GUIA", codigo_item: "SYNTH-8A-ITEM", sequencial_item: 1, data_execucao: "2026-06-10", data_pagamento: "2026-06-11", valor_glosa: "120.00", recurso_id: null as number | null, classificacao_motivo: p4() };
const convenio = { id: 18, nome: "Amil", estabelecimentoId: 17 as number | null };
const recurso = { id: 20, estabelecimentoId: 17, convenioId: 18, guiaNumero: "SYNTH-8A-GUIA", codigoProcedimento: "SYNTH-8A-ITEM", status: "deferido", valorRecebido: null as string | null, dataPagamento: null as string | null, dataAceite: "2025-01-01" };
const schema = {
  demonstrativo: { id: "INTEGER", estabelecimentoId: "INTEGER", convenio_id: "INTEGER", numero_guia: "TEXT", codigo_item: "TEXT", sequencial_item: "INTEGER", data_execucao: "TEXT", data_pagamento: "TEXT", valor_glosa: "NUMERIC", recurso_id: "INTEGER", classificacao_motivo: "TEXT" },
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
function diferencial(texto: string, glosa = "120.00", nome = "Amil") {
  const oracle = parse(texto, nome, glosa);
  const actual = executar([{ ...demo, classificacao_motivo: texto, valor_glosa: glosa }], [], [{ ...convenio, nome }])[0];
  expect(actual).toMatchObject(oracle.estado === "valida" ? { glosaAcatadaSituacao: "paga", glosaAcatadaValor: oracle.valor, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: oracle.dataTextual }
    : zero(oracle.estado === "conflito" ? "conflito" : oracle.estado === "invalida" ? "registro_invalido" : "sem_comprovacao"));
  return actual;
}

describe("Amil P4/P3 Parcial: SELECT emitido diferencial sintético", () => {
  it.each([[p4(), "120.00"], [wrapper(), "120.00"], [p3(), "90.00"], [wrapper(p3(), parcial()), "90.00"], [wrapper(p3(), total("90,00")), "90.00"]])("uma recuperação por item, sem saldo/cauda em duplicidade: %s", (texto, valor) => {
    expect(diferencial(texto)).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaValor: valor, glosaAcatadaManualValor: "0.00" });
    const { colunas, join } = sqlGlosaAcatadaDemonstrativo();
    const input = [{ ...demo, classificacao_motivo: texto }];
    const resumo = consultar(`SELECT COUNT(*) as totalItens, ${SQL_GLOSA_ACATADA_RESUMO} FROM (SELECT ${colunas} FROM demonstrativo d ${join}) u`, input);
    expect(resumo[0].totalItens).toBe(1);
    expect(resumoGlosaAcatada(resumo)).toEqual({ totalValorGlosaAcatada: valor, totalItensGlosaAcatada: 1, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 0 });
    const grouped = consultar(`SELECT ${SQL_GLOSA_ACATADA_AGRUPADA} FROM (SELECT ${colunas} FROM demonstrativo d ${join}) u`, input)[0];
    expect(Number(grouped.glosaAcatadaValor)).toBe(Number(valor)); expect(grouped.qtdGlosasAcatadas).toBe(1);
  });
  it.each([["0,01", "0.01"], ["0,30", "0.30"], ["120,00", "120"], ["1.234,56", "1234.56"], ["99.999.999,99", "99999999.99"]])("igualdade P4 decimal %s = %s", (valor, glosa) => {
    expect(diferencial(p4(valor), glosa).glosaAcatadaSituacao).toBe("paga");
    expect(diferencial(wrapper(p4(valor), total(valor)), glosa).glosaAcatadaSituacao).toBe("paga");
  });
  it.each([["0,10", "0,20", "0.30"], ["0,01", "0,29", "0.30"], ["1.234,56", "2.345,67", "3580.23"], ["99.999.999,98", "0,01", "99999999.99"]])("P3 Parcial decimal %s + %s = %s", (valor, saldo, glosa) => {
    expect(diferencial(wrapper(p3(valor, saldo), parcial(valor)), glosa).glosaAcatadaSituacao).toBe("paga");
  });
  it.each([["90,00", "120.00"], ["119,99", "120.00"], ["120,01", "120.00"], ["0,00", "120.00"], ["0,00", "0.00"], ["120,00", "120.001"], ["120,00", "-120.00"], ["120,00", "NaN"], ["100000000,00", "100000000.00"]])("P4 sem Saldo não aceita parcial/zero/range/glosa inválida %s / %s", (valor, glosa) => {
    expect(diferencial(p4(valor), glosa)).toMatchObject(zero("registro_invalido"));
    expect(diferencial(wrapper(p4(valor), total(valor)), glosa)).toMatchObject(zero("registro_invalido"));
  });
  it.each([["90,00", "29,99"], ["90,00", "30,01"], ["0,00", "120,00"], ["90,00", "-30,00"]])("P3 Parcial não dispensa saldo consistente: %s + %s", (valor, saldo) => {
    expect(diferencial(wrapper(p3(valor, saldo), parcial(valor)))).toMatchObject(zero("registro_invalido"));
  });
  it.each(["-120,00", "+120,00", "0120,00", "120.00", "120,000", "1.23,45", "１２０,００", "999.999.999,99"]) ("moeda sem normalização: %s", valor => {
    expect(diferencial(p4(valor))).toMatchObject(zero("registro_invalido"));
    expect(diferencial(wrapper(p4(), total(valor)))).toMatchObject(zero("registro_invalido"));
  });
  it.each([[wrapper(p4(), total("90,00")), "conflito"], [wrapper(p3(), parcial("30,00")), "conflito"], [wrapper(p4(), parcial("120,00")), "registro_invalido"], [wrapper(p4(), p2("120,00")), "registro_invalido"], [wrapper(p3(), p2()), "registro_invalido"], [wrapper(p3(), `${parcial()} Estorno.`), "registro_invalido"]])("cauda fechada e igualdade do recuperado: %s", (texto, situacao) => {
    expect(diferencial(texto)).toMatchObject(zero(situacao));
  });
  it.each(["29/02/2024", "29/02/2000", "01/01/1000", "31/12/9999", "29/02/2026", "31/04/2026", "29/02/2100", "10/06/0999", "", "2026-06-10"]) ("data explícita civil no TS/SQL: %s", data => {
    diferencial(p4("120,00", data)); diferencial(wrapper(p4("120,00", data)));
  });
  it.each(["0", "000008", "0".repeat(30), "", "0".repeat(31), "123456A", "+123456", "123456/01", "１２３４５６", "Não 123456", "123\n456", "123456' OR 1=1 --"]) ("referência numérica ASCII fechada: %s", ref => {
    diferencial(p4("120,00", "10/06/2026", ref));
  });
  it.each([
    (s: string) => `Não: ${s}`, (s: string) => `Hipótese: ${s}`, (s: string) => `“${s}”`,
    (s: string) => `${s} Estorno.`, (s: string) => `${s} Aguardando pagamento.`,
    (s: string) => ` ${s}`, (s: string) => `${s} `, (s: string) => `${s}\n`, (s: string) => `${s}\r\n`,
    (s: string) => `${s}\t`, (s: string) => `${s}\x00`, (s: string) => `${s}\x7f`,
    (s: string) => s.replace(" pago em ", " não pago em "), (s: string) => s.replace(" pago em ", " será pago em "),
    (s: string) => s.replace(" – pago em 10/06/2026", ""), (s: string) => s.replaceAll("–", "-"),
    (s: string) => s.replace("pela Amil", "pela Bradesco"), (s: string) => s.replace("portal Amil", "portal amil"),
    (s: string) => s.replace("recuperado.", "estornado."), (s: string) => s.replace("pendente.", "pendente"),
  ])("negação, controle, referência/data/pontuação não relaxados", alterar => {
    for (const texto of [p4(), wrapper(), wrapper(p3(), parcial())]) expect(diferencial(alterar(texto)).glosaAcatadaSituacao).not.toBe("paga");
  });
  it.each([total(), parcial(), "Situação no portal: Julgado: Acatado Total (100%).", "Situação no portal: Julgado: Acatado Parcial.", "Não", "Saldo R$ 120,00", `${p4()}\n${total()}`, `${wrapper()}${ORIENTACAO_WRAPPER}${total()}`, `${p4()}\r\nOrientação: ${total()}`, `${p4()}\nOrientacao: ${total()}`, `${p4()}\nOrientação:  ${total()}`])("status/cauda isolada/Não/saldo/wrapper extra nunca paga: %s", texto => {
    expect(diferencial(texto).glosaAcatadaSituacao).not.toBe("paga");
  });
});

describe("P4/P3 Parcial: preservação de guards de identidade, duplicação e manual", () => {
  it.each([p4(), wrapper(p3(), parcial())])("guarda global aplicada também à nova forma: %s", texto => {
    const row = { ...demo, classificacao_motivo: texto };
    for (const extra of [{ estabelecimentoId: null }, { estabelecimentoId: 0 }, { convenio_id: null }, { convenio_id: 0 }, { convenio_id: 99 }]) expect(executar([{ ...row, ...extra }])[0]).toMatchObject(zero("registro_invalido"));
    expect(executar([row], [], [])[0]).toMatchObject(zero("registro_invalido"));
    expect(executar([row], [], [{ ...convenio, estabelecimentoId: 99 }])[0]).toMatchObject(zero("registro_invalido"));
    expect(executar([row], [], [{ ...convenio, estabelecimentoId: null }])[0].glosaAcatadaSituacao).toBe("paga");
    for (const scope of [null, 17]) expect(executar([row], [], [convenio, { ...convenio, id: 19, estabelecimentoId: scope }])[0]).toMatchObject(zero("vinculo_ambiguo"));
    expect(executar([row], [], [convenio, { ...convenio, id: 19, estabelecimentoId: 99 }])[0].glosaAcatadaSituacao).toBe("paga");
    for (const extra of [{ numero_guia: "" }, { codigo_item: " " }, { sequencial_item: null }, { sequencial_item: 0 }, { data_execucao: null }, { data_execucao: "2026-06-31" }]) expect(executar([{ ...row, ...extra }])[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it.each(["amil", "AMIL", "Amil ", " Amil", "Amil Saúde", "Amiĺ", "Bradesco", "Amil' OR 1=1 --"]) ("PK do catálogo não é alias nem busca global: %s", nome => {
    expect(diferencial(p4(), "120.00", nome)).toMatchObject(zero("registro_invalido"));
    expect(diferencial(wrapper(p3(), parcial()), "120.00", nome)).toMatchObject(zero("registro_invalido"));
  });
  it("não busca Amil em outra PK para contornar o convênio local", () => {
    expect(executar([demo], [], [{ ...convenio, nome: "Outro Sintético" }, { ...convenio, id: 19 }])[0]).toMatchObject(zero("registro_invalido"));
  });
  it.each([p4(), wrapper(p3(), parcial())])("duplicações são excluídas integralmente, sem escolher PK: %s", texto => {
    const row = { ...demo, classificacao_motivo: texto };
    for (const outroTexto of [texto, "", "Orientação genérica"]) {
      const rows = executar([row, { ...row, id: 2, classificacao_motivo: outroTexto }]);
      expect(rows[0]).toMatchObject(zero("vinculo_ambiguo"));
      if (outroTexto === texto) expect(rows[1]).toMatchObject(zero("vinculo_ambiguo"));
    }
    for (const extra of [{ codigo_item: "SYNTH-OUTRO" }, { data_execucao: "2025-01-01" }, { sequencial_item: null }, { sequencial_item: 0 }]) expect(executar([row, { ...row, id: 2, ...extra }])[0]).toMatchObject(zero("vinculo_ambiguo"));
    const distintos = executar([row, { ...row, id: 2, sequencial_item: 2 }]);
    expect(distintos).toHaveLength(2); distintos.forEach(r => expect(r.glosaAcatadaSituacao).toBe("paga"));
    for (const extra of [{ numero_guia: "synth-8a-guia" }, { estabelecimentoId: 99 }, { convenio_id: 99 }]) expect(executar([row, { ...row, id: 2, ...extra }])[0].glosaAcatadaSituacao).toBe("paga");
  });
  it.each([p3(), p2(), wrapper(), `Não: ${p4()}`])("nota divergente é testemunha de conflito: %s", texto => {
    expect(executar([demo, { ...demo, id: 2, classificacao_motivo: texto }])[0]).toMatchObject(zero("conflito"));
    if (texto === p2()) expect(executar([{ ...demo, classificacao_motivo: p2() }, { ...demo, id: 2 }])[0]).toMatchObject(zero("conflito"));
  });
  it.each([p4(), wrapper(p3(), parcial())])("nota não contorna guards manual/recurso: %s", texto => {
    const row = { ...demo, classificacao_motivo: texto, recurso_id: 20 };
    for (const extra of [{ estabelecimentoId: 99 }, { convenioId: 99 }, { guiaNumero: "SYNTH-OUTRO" }, { codigoProcedimento: "SYNTH-OUTRO" }, { id: 99 }, { status: "invalidado" }, { status: null }, { valorRecebido: "-90.00" }, { valorRecebido: "90.001" }, { dataPagamento: "2026-06-31" }]) expect(executar([row], [{ ...recurso, ...extra }])[0]).toMatchObject(zero("registro_invalido"));
    expect(executar([row], [{ ...recurso, status: "cancelado" }])[0]).toMatchObject(zero("sem_comprovacao"));
    expect(executar([row], [{ ...recurso, status: "indeferido" }])[0]).toMatchObject(zero("conflito"));
    expect(executar([row, { ...demo, id: 2, recurso_id: 20, estabelecimentoId: 99, valor_glosa: "0", classificacao_motivo: "" }], [recurso])[0]).toMatchObject(zero("vinculo_ambiguo"));
    const valor = texto === p4() ? "120.00" : "90.00";
    for (const extra of [{ valorRecebido: valor, dataPagamento: "2026-06-10" }, { valorRecebido: "80.00", dataPagamento: "2026-06-10" }, { valorRecebido: valor }, { dataPagamento: "2026-06-10" }]) {
      const actual = executar([row], [{ ...recurso, ...extra }])[0];
      expect(actual).toMatchObject(zero("conflito"));
      expect(actual.glosaAcatadaManualValor).toBe(extra.valorRecebido && extra.dataPagamento ? extra.valorRecebido : "0.00");
    }
  });
  it("dataAceite não substitui pago em; fallback manual sem nota preservado", () => {
    expect(executar([{ ...demo, recurso_id: 20 }], [recurso])[0]).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaDataTextual: "2026-06-10" });
    expect(executar([{ ...demo, recurso_id: 20, classificacao_motivo: "Julgado: Acatado Total (100%)." }], [recurso])[0]).toMatchObject(zero("sem_comprovacao"));
    expect(executar([{ ...demo, recurso_id: 20, classificacao_motivo: "Não", sequencial_item: null }], [{ ...recurso, status: "indeferido", valorRecebido: "80.00", dataPagamento: "2026-06-10" }])[0]).toMatchObject({ glosaAcatadaSituacao: "paga", glosaAcatadaValor: "80.00", glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null });
  });
  it("P1/P2 Bradesco Orizon continuam sem novas caudas Julgado", () => {
    for (const texto of [p1(), p2(), wrapper(p1(), p2())]) expect(diferencial(texto, "120.00", "Bradesco").glosaAcatadaValor).toBe("90.00");
    for (const tail of [total("90,00"), parcial()]) expect(diferencial(wrapper(p1(), tail), "120.00", "Bradesco")).toMatchObject(zero("registro_invalido"));
  });
});

describe("P4/P3 Parcial: fonte SELECT-only, recorte e paridade de catálogo", () => {
  const recorte = normalizarRecorteRecursoGlosaDemonstrativo({ estabelecimentoId: 17, convenioId: 18, competencias: ["2026-06"], recebimentoIds: [1] });
  it.each([undefined, recorte])("regex compartilhados e guards SQL fechados: %j", filtro => {
    const sql = sqlGlosaAcatadaOrientacaoJoin(filtro);
    for (const regex of [ORIENTACAO_P1_REGEX, ORIENTACAO_P2_REGEX, ORIENTACAO_P3_REGEX, ORIENTACAO_P4_REGEX, ORIENTACAO_P3_CAUDA_REGEX, ORIENTACAO_P3_CAUDA_PARCIAL_REGEX]) expect(sql).toContain(regex);
    expect(sql).toContain("CAST(n.convenio_nome AS BINARY) = CAST('Amil' AS BINARY)");
    expect(sql).toContain("CAST(n.valor_glosa AS CHAR) COLLATE utf8mb4_bin REGEXP '^[0-9]+([.][0-9]{1,2}){0,1}$'");
    expect(sql).toContain("CAST(n.valor_glosa AS CHAR) NOT REGEXP '[[:cntrl:]]'");
    expect(sql).toContain("= CAST(n.valor_glosa AS DECIMAL(12,2))");
    expect(sql).toContain("SUBSTRING_INDEX(n.nota, ' Saldo R$ ', 1)");
    expect(sql).toContain("CAST(o.numero_guia AS BINARY) = CAST(x.numero_guia AS BINARY)");
    expect(sql).toContain("o.sequencial_item = x.sequencial_item OR o.sequencial_item IS NULL OR o.sequencial_item <= 0");
    expect(sql).toContain("c_outro.id <> x.convenio_id");
    expect(sql).toContain("x.convenio_hospital <> x.estabelecimentoId");
    expect(sql).toContain("MOD(CAST(SUBSTRING(");
    expect(sql).toContain("CHAR_LENGTH('\nOrientação: ')");
    expect(sql).not.toContain("?");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE INTO|ALTER|DROP|CREATE|TRUNCATE)\b/i);
    expect(sql).not.toMatch(/\bON\b[^\n]*\bSELECT\b/);
    expect(sql).not.toMatch(/data_aceite|dataAceite|nome_beneficiario|MIN\(|MAX\(|GROUP BY/);
  });
  it.each([p4(), "", p3(), wrapper(p3(), parcial()), `Não: ${p4()}`])("testemunha fora de id/competência e glosa zero permanece global: %s", texto => {
    expect(executar([demo, { ...demo, id: 2, data_pagamento: "2025-01-01", valor_glosa: "0", classificacao_motivo: texto }], [], [convenio], recorte)[0]).toMatchObject(zero(texto === p4() || texto === "" ? "vinculo_ambiguo" : "conflito"));
  });
  it("recorte só em dn, sem limitar homônimos ou referências manuais globais", () => {
    const sql = sqlGlosaAcatadaOrientacaoJoin(recorte);
    expect(sql).toContain("WHERE dn.estabelecimentoId = 17 AND dn.convenio_id = 18");
    expect(sql).toContain("DATE_FORMAT(dn.data_pagamento, '%Y-%m') IN ('2026-06')");
    expect(sql).toContain("dn.id IN (1)");
    expect(sql).not.toMatch(/(?:o|c_outro)\.(?:data_pagamento|valor_glosa|id) IN/);
    expect(executar([demo], [], [convenio, { ...convenio, id: 19 }], recorte)[0]).toMatchObject(zero("vinculo_ambiguo"));
    expect(executar([{ ...demo, recurso_id: 20 }, { ...demo, id: 2, recurso_id: 20, estabelecimentoId: 99, data_pagamento: "2025-01-01", valor_glosa: "0", classificacao_motivo: "" }], [recurso], [convenio], recorte)[0]).toMatchObject(zero("vinculo_ambiguo"));
  });
  it("alias malicioso e recorte forjado são rejeitados, sem WHERE livre", () => {
    for (const alias of ["dn; DROP TABLE demonstrativo", "dn OR 1=1", "dn.classificacao_motivo", "dn --"]) expect(() => montarRecorteRecursoGlosaDemonstrativoSql(alias, recorte)).toThrow(/Alias SQL inválido/);
    expect(() => sqlGlosaAcatadaOrientacaoJoin({ ...recorte, estabelecimentoId: "17 OR 1=1" } as unknown as RecursoGlosaDemonstrativoRecorteNormalizado)).toThrow();
    expect(() => sqlGlosaAcatadaOrientacaoJoin({ ...recorte, competencias: ["2026-06') OR 1=1 --"] })).toThrow();
  });
});
