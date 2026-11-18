import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { ORIENTACAO_WRAPPER, sqlGlosaAcatadaOrientacaoJoin } from "./glosaAcatadaOrientacao";

// Apenas o fragmento de extração emitido pelo produto, sem reescrita de SQL.
// SQLite :memory: não é homologação de tipos/collations MySQL/TiDB. As funções
// abaixo são as já utilizadas pelo transporte sintético original; nenhuma
// conversão Unicode nem substituição do delimitador é feita no executor.
const executor = String.raw`
import sys,json,sqlite3
p=json.load(sys.stdin); db=sqlite3.connect(':memory:'); db.row_factory=sqlite3.Row
nullsafe=lambda f:lambda *a:None if any(x is None for x in a) else f(*a)
def idx(s,d,n):
 parts=s.split(d); n=int(n)
 return d.join(parts[:n]) if n>0 else d.join(parts[n:])
for name,n,f in [('CHAR_LENGTH',1,nullsafe(len)),('LOCATE',2,nullsafe(lambda a,b:b.find(a)+1)),('SUBSTRING',2,nullsafe(lambda s,i:s[int(i)-1:])),('SUBSTRING_INDEX',3,nullsafe(idx))]:db.create_function(name,n,f)
db.execute('CREATE TABLE demonstrativo (classificacao_motivo TEXT)')
db.execute('INSERT INTO demonstrativo VALUES (?)',[p['texto']])
print(json.dumps(dict(db.execute(p['sql']).fetchone())))
`;

const p1 = (nome: string) => `LIMPEZA – Recurso ACATADO TOTAL pelo ${nome} (prot. Orizon 000001) em 03/02/2026: R$ 123,45 recuperado. Glosa resolvida – baixar do pendente.`;
const p2 = "Recurso acatado – R$ 123,45 recuperado.";
const join = sqlGlosaAcatadaOrientacaoJoin();
const literalWrapper = `'${ORIENTACAO_WRAPPER}'`;

function extrair(texto: string | null): { nota: string | null; cauda: string | null } {
  const fragmento = join.match(/(CASE WHEN LOCATE\([\s\S]*? as nota,[\s\S]*? as cauda)\n        FROM demonstrativo dn/);
  if (!fragmento) throw new Error("Fragmento nota/cauda ausente na SQL emitida");
  const sql = `SELECT ${fragmento[1]} FROM demonstrativo dn`;
  return JSON.parse(execFileSync("python3", ["-c", executor], { input: JSON.stringify({ sql, texto }), encoding: "utf8" }));
}

describe("regressão PR211: delimitador Unicode da SQL de orientação", () => {
  it("emite o literal LF + Orientação, sem promoção binária de CHAR(10)", () => {
    expect(Array.from(ORIENTACAO_WRAPPER)).toHaveLength(13);
    expect(Buffer.byteLength(ORIENTACAO_WRAPPER, "utf8")).toBe(15);
    expect(join).not.toContain("CONCAT(CHAR(10), 'Orientação: ')");
    expect(join).not.toMatch(/\bCHAR\(10\)/);
    expect(join.split(literalWrapper)).toHaveLength(7); // seis usos do mesmo delimitador
    expect(join).toContain(`LOCATE(${literalWrapper}, dn.classificacao_motivo) + CHAR_LENGTH(${literalWrapper})`);
  });

  it.each(["Convênio Sintético", "Convênio São João – Sintético", "Convênio Sintético 🧪", "Conve\u0302nio Sinte\u0301tico"])("preserva cabeça Unicode %s e cauda P2 desde o primeiro caractere", nome => {
    const nota = p1(nome);
    const result = extrair(`${nota}${ORIENTACAO_WRAPPER}${p2}`);
    expect(result).toEqual({ nota, cauda: p2 });
    expect(result.cauda?.startsWith("Recurso acatado – R$ ")).toBe(true);
  });

  it.each([
    "Recurso acatado – R$ -45,60 recuperado.",
    "Recurso acatado – R$ 045,60 recuperado.",
    `${p2} Estorno.`,
    `${p2}\n`,
    `${p2}${ORIENTACAO_WRAPPER}${p2}`,
  ])("não trunca nem normaliza cauda inválida/múltipla: %s", cauda => {
    const nota = p1("Convênio Sintético");
    expect(extrair(`${nota}${ORIENTACAO_WRAPPER}${cauda}`)).toEqual({ nota, cauda });
  });

  it.each(["\r\nOrientação: ", "\nOrientacao: ", "\nOrientação:  "])("não amplia o delimitador fechado: %s", delimitador => {
    const nota = p1("Convênio Sintético");
    const texto = `${nota}${delimitador}${p2}`;
    // CR de CRLF fica na cabeça; espaço extra fica na cauda, para as guardas
    // integrais originais rejeitarem. Não há trim/normalização na extração.
    const esperado = delimitador === "\r\nOrientação: " ? { nota: `${nota}\r`, cauda: p2 }
      : delimitador === "\nOrientação:  " ? { nota, cauda: ` ${p2}` }
      : { nota: texto, cauda: null };
    expect(extrair(texto)).toEqual(esperado);
  });

  it.each([p2, "", null])("sem wrapper preserva o texto %s e não inventa cauda", nota => {
    expect(extrair(nota)).toEqual({ nota, cauda: null });
  });
});
