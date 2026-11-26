import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { auditLog, catalogoBrasindiceSimpro, estabelecimentos } from "../drizzle/schema";
import {
  importarCatalogoBrasindiceSimpro,
  importarCatalogoBrasindiceSimproDeArquivo,
  parseArquivoCatalogoBrasindiceSimpro,
  parseLinhasTxtOficialBrasindice,
} from "./catalogoBrasindiceSimproService";

// PREPARADOS, não executados na sessão normal: parent executará no runner isolado.
// Parser/writer reais; apenas persistência é simulada, sem SDK, banco ou storage reais.
const defaults = {
  edicaoPadrao: "1102", uf: "GO", aliquotaIcms: "19.00",
  vigenciaInicioPadrao: "2026-11-01", vigenciaFimPadrao: null,
  tipoItemPadrao: "medicamento" as const,
};
const input = {
  estabelecimentoId: 7, fonte: "brasindice" as const, uf: "GO", aliquotaIcms: 19,
  edicao: "1102", vigenciaInicio: "2026-11-01", nomeArquivo: "PR249F03-sintetico.txt",
};
const header = [
  "COD_LAB", "LABORATORIO", "COD_MED", "DESCRICAO", "COD_APRES", "APRESENTACAO",
  "PRECO_EMB", "FATOR", "TIPO", "PRECO_UNIT", "EDICAO", "IPI", "PIS_COFINS",
];
const banner = ["BRASÍNDICE ELETRÔNICO - EDIÇÃO 1102"];
function row(codigo = "04111", overrides: Record<number, string> = {}): string[] {
  const cols = ["001", "LAB SINTETICO", codigo, "ITEM SINTETICO", "ALHB", "CX 50",
    "117.96", "50", "PFB", "2.36", "1102", "0.00", "S"];
  for (const [idx, value] of Object.entries(overrides)) cols[Number(idx)] = value;
  return cols;
}
function bytes(rows: string[][]): Buffer {
  return Buffer.from(rows.map(cols => cols.map(c => `"${c.replace(/"/g, '""')}"`).join(",")).join("\r\n"), "utf8");
}
function parseFile(rows: string[][]) {
  return parseArquivoCatalogoBrasindiceSimpro({ ...input, conteudoBase64: bytes(rows).toString("base64") });
}

type Case = [string, string[]];
const invalidRows: Case[] = [
  ["truncado a quatro colunas", row("05555").slice(0, 4)],
  ["truncado a dez colunas sem edição", row("05555").slice(0, 10)],
  ["todos os campos vazios delimitados", Array<string>(13).fill("")],
  ["Ctrl-Z em campo interno de linha quase vazia", Array.from({ length: 13 }, (_, idx) => idx === 9 ? "\x1a" : "")],
  ["banner na descrição de linha quase vazia", Array.from({ length: 13 }, (_, idx) => idx === 3 ? banner[0] : "")],
  ["tipo de preço ausente", row("05555", { 8: "" })],
  ["tipo de preço desconhecido", row("05555", { 8: "INVALIDO" })],
  ["laboratório ausente", row("05555", { 0: "" })],
  ["laboratório ilegível", row("05555", { 0: "NAO_E_CODIGO" })],
  ["nome do laboratório ausente", row("05555", { 1: "" })],
  ["código do medicamento ausente", row("", {})],
  ["descrição ausente", row("05555", { 3: "" })],
  ["código de apresentação ausente", row("05555", { 4: "" })],
  ["apresentação ausente", row("05555", { 5: "" })],
  ["edição ausente", row("05555", { 10: "" })],
  ["Ctrl-Z interno não é trailer", row("05555", { 3: "ITEM\x1aDADO" })],
  ["fator ausente", row("05555", { 7: "" })],
  ["fator ilegível", row("05555", { 7: "NAO_E_FATOR" })],
  ["fator zero", row("05555", { 7: "0.00" })],
  ["fator negativo", row("05555", { 7: "-50" })],
  ["banner não reconhecido", ["DADOS PERDIDOS / ERRO NA EXPORTACAO"]],
  ["cabeçalho apenas parecido", ["COD_LAB", "LABORATORIO", "COD_MED"]],
];
for (const value of ["", " ", "NAO_E_PRECO", "NaN", "Infinity", "-1.00", "--1", ".", "0%", "0 0", "1,2,3", "R$", "1.23.45"]) {
  for (const field of [6, 9]) {
    for (const otherValue of ["2.36", "0.00", value]) {
      invalidRows.push([
        `preço inválido ${JSON.stringify(value)} no campo ${field}, outro=${JSON.stringify(otherValue)}`,
        row("05555", { [field]: value, [field === 6 ? 9 : 6]: otherValue }),
      ]);
    }
  }
}

// Fail-closed deve parar ANTES de abrir transação, não publicar o subconjunto válido.
function blockedDb() {
  const forbidden = vi.fn(() => { throw new Error("PR249F03_BANCO_NAO_DEVE_SER_ACESSADO"); });
  return { select: forbidden, insert: forbidden, update: forbidden, delete: forbidden,
    transaction: forbidden, forbidden };
}

// Adaptador restrito SQL-aware: aplica todos os filtros do lote e confirma payload real.
// Não é evidência de driver/MySQL/TiDB físico, concorrência ou autorização real.
type Row = Record<string, any>;
const dialect = new MySqlDialect();
function adapter() {
  const state = { rows: [] as Row[], audits: [] as Row[], commits: 0, rollbacks: 0,
    writes: 0, updates: 0, locks: 0, deletes: 0, transactions: 0 };
  const db: any = {
    select: () => { throw new Error("PR249F03_SELECT_FORA_TRANSACAO"); },
    insert: () => { throw new Error("PR249F03_INSERT_FORA_TRANSACAO"); },
    update: () => { throw new Error("PR249F03_UPDATE_FORA_TRANSACAO"); },
    delete: () => { ++state.deletes; throw new Error("PR249F03_NAO_DESATIVAR_AUSENTES"); },
    transaction: async (callback: any) => {
      ++state.transactions;
      const before = structuredClone({ rows: state.rows, audits: state.audits });
      let held = false;
      const tx: any = {
        select: (projection?: Row) => ({ from: (table: any) => {
          let condition: any;
          const result = () => {
            if (table === estabelecimentos) {
              expect(held).toBe(true);
              return [{ id: 7 }];
            }
            expect(table).toBe(catalogoBrasindiceSimpro);
            expect(held).toBe(true);
            const q = dialect.sqlToQuery(condition);
            expect(q.sql).toMatch(/estabelecimento_id.*= \?/);
            expect(q.sql).toMatch(/uf.* in \(/);
            expect(q.sql).toMatch(/edicao.* in \(/);
            expect(q.sql).toMatch(/codigo.* in \(/);
            expect(q.sql).toMatch(/fonte.*= \?/);
            const values = q.params;
            const selected = state.rows.filter(item => item.estabelecimentoId === values[0] &&
              item.fonte === values[values.length - 1] && values.includes(item.uf) &&
              values.includes(item.edicao) && values.includes(item.codigo));
            return structuredClone(projection ? selected.map(item =>
              Object.fromEntries(Object.keys(projection).map(key => [key, item[key]]))) : selected);
          };
          const b: any = {
            where: (c: any) => { condition = c; return b; }, limit: () => b, orderBy: () => b,
            for: async (mode: string) => {
              expect(mode).toBe("update");
              if (table === estabelecimentos) { held = true; ++state.locks; }
              return result();
            },
            then: (ok: any, fail: any) => Promise.resolve().then(result).then(ok, fail),
          };
          return b;
        } }),
        insert: (table: any) => ({ values: async (values: Row | Row[]) => {
          expect(held).toBe(true);
          if (table === auditLog) {
            state.audits.push(structuredClone(values as Row));
            return [{ affectedRows: 1 }];
          }
          expect(table).toBe(catalogoBrasindiceSimpro);
          const payloads = values as Row[];
          ++state.writes;
          payloads.forEach(value => state.rows.push(structuredClone({ ...value, id: state.rows.length + 1 })));
          return [{ affectedRows: payloads.length }];
        } }),
        update: (table: any) => ({ set: (payload: Row) => ({ where: async (condition: any) => {
          expect(table).toBe(catalogoBrasindiceSimpro);
          expect(held).toBe(true);
          expect(payload.ativo).toBe("sim");
          const q = dialect.sqlToQuery(condition);
          const item = state.rows.find(item => item.estabelecimentoId === q.params[0] &&
            item.id === q.params[q.params.length - 1]);
          if (!item) return [{ affectedRows: 0 }];
          ++state.updates;
          Object.assign(item, structuredClone(payload));
          return [{ affectedRows: 1 }];
        } }) }),
        delete: db.delete,
      };
      try { const result = await callback(tx); ++state.commits; return result; }
      catch (err) { state.rows = before.rows; state.audits = before.audits; ++state.rollbacks; throw err; }
    },
  };
  return { db, state };
}

describe("PR249F03 — TXT Brasíndice reconhecido, contagens e fail-closed", () => {
  it.each(invalidRows)("regressão parser: %s antes e depois do primeiro dado", (_name, bad) => {
    for (const rows of [[bad, row()], [row(), bad]]) {
      const parsed = parseFile(rows);
      expect(parsed.formatoDetectado).toBe("brasindice_txt_oficial");
      expect(parsed.totalLidas).toBe(2);
      expect(parsed.totalErros).toBe(1);
      expect(parsed.ignorados).toBe(0);
      expect(parsed.itens).toHaveLength(1);
      expect(parsed.errosAmostra[0].linha).toBe(rows[0] === bad ? 1 : 2);
    }
  });

  it.each(invalidRows)("publicação integral bloqueada: %s", async (_name, bad) => {
    const db = blockedDb();
    await expect(importarCatalogoBrasindiceSimpro(db, { ...input, conteudoBuffer: bytes([row(), bad]) }))
      .rejects.toThrow("Edição inválida: nenhuma linha será publicada");
    expect(db.forbidden).not.toHaveBeenCalled();
  });

  it("reconhece banners e cabeçalho completos somente antes do primeiro dado, sem heurística de cinco linhas", () => {
    const rows = [banner, ["ICMS 19% - TABELA DE MEDICAMENTOS"], banner, banner, banner, header, row()];
    const parsed = parseFile(rows);
    expect(parsed).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 0 });
    expect(parsed.itens).toHaveLength(1);
    for (const metadata of [banner, header, ["ICMS 19% - TABELA DE MEDICAMENTOS"]]) {
      const after = parseFile([row(), metadata]);
      expect(after).toMatchObject({ totalLidas: 2, totalErros: 1, ignorados: 0 });
      expect(after.errosAmostra[0].linha).toBe(2);
    }
  });

  it("linha inicial inválida já encerra preâmbulo: cabeçalho posterior não oculta corrupção", () => {
    const parsed = parseFile([["EXPORTACAO CORROMPIDA"], header, row()]);
    expect(parsed).toMatchObject({ totalLidas: 3, totalErros: 2, ignorados: 0 });
    expect(parsed.errosAmostra.map(error => error.linha)).toEqual([1, 2]);
  });

  it("parser TXT direto rejeita campo com replacement char sem alterar decoder herdado", () => {
    const parsed = parseLinhasTxtOficialBrasindice([row(), row("05555", { 3: "ITEM\ufffd" })], defaults);
    expect(parsed).toMatchObject({ totalLidas: 2, totalErros: 1, ignorados: 0 });
    expect(parsed.errosAmostra[0].linha).toBe(2);
  });

  it.each(["0", "0.00", "0,00", "+0.0000", "R$ 0,00"])("zero numérico legítimo %s é ignorado e contado", zero => {
    const parsed = parseFile([header, row(), row("05555", { 6: zero, 9: zero }), ["\x1a"]]);
    expect(parsed).toMatchObject({ totalLidas: 2, totalErros: 0, ignorados: 1 });
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].valorPf).toBe("117.9600");
  });

  it("zero não dispensa campos obrigatórios, tipo, fator ou edição", () => {
    for (const field of [0, 1, 2, 3, 4, 5, 7, 8, 10]) {
      const parsed = parseFile([row(), row("05555", { 6: "0.00", 9: "0.00", [field]: "" })]);
      expect(parsed).toMatchObject({ totalLidas: 2, totalErros: 1, ignorados: 0 });
    }
  });

  it("preserva PMC zero restrito, PFB positivo, merge legítimo e contagem por linha de dados", () => {
    const parsed = parseFile([header,
      row("04111", { 3: "ITEM (Restrito Hosp.)" }),
      row("04111", { 3: "ITEM (Restrito Hosp.)", 8: "PMC", 6: "0.00", 9: "0.00" }),
      row("05555", { 8: "PFB", 6: "100.00", 9: "2.00" }),
      row("05555", { 8: "PMC", 6: "150.00", 9: "3.00" }),
      row("05555", { 8: "PMVG", 6: "90.00", 9: "1.80" }),
      ["\x1a"],
    ]);
    expect(parsed).toMatchObject({ totalLidas: 5, totalErros: 0, ignorados: 3 });
    expect(parsed.itens).toHaveLength(2);
    expect(parsed.itens[0]).toMatchObject({ restritoHospitalar: "sim", valorPf: "117.9600", valorPmc: null });
    expect(parsed.itens[1]).toMatchObject({ valorPf: "100.0000", valorPmc: "150.0000", valorPmvg: "90.0000" });
    expect(parsed.totalLidas).toBe(parsed.itens.length + parsed.ignorados + parsed.totalErros);
  });

  it.each([11, 13, 16, 18])("preserva layout oficial %s colunas, metadados opcionais e Decimal exato", length => {
    const cols = row("04111", { 6: "100.0001", 9: "2.0001" }).slice(0, length);
    if (length >= 16) cols.push("7891234567890", "0000123456", "90112233");
    while (cols.length < length) cols.push("");
    const parsed = parseFile([cols]);
    expect(parsed).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 0 });
    expect(parsed.itens[0]).toMatchObject({ valorPf: "100.0001", valorUnitarioPf: "2.0001", fatorFracionamento: "50.000000" });
    if (length >= 16) expect(parsed.itens[0]).toMatchObject({ codigoEan: "7891234567890", codigoTuss: "90112233" });
  });

  it.each(["1.234,56", "1,234.56"])("preços agrupados BR/US válidos %s preservam precisão", price => {
    const parsed = parseFile([row("04111", { 6: price, 9: "24.6912" })]);
    expect(parsed).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 0 });
    expect(parsed.itens[0]).toMatchObject({ valorPf: "1234.5600", valorUnitarioPf: "24.6912" });
  });

  it.each([["0.00", "100.00", "2.0000"], ["2.00", "0.00", "2.0000"]])(
    "um preço numérico zero e outro positivo mantém derivação: unit=%s emb=%s",
    (unit, emb, expected) => {
      const parsed = parseFile([row("04111", { 6: emb, 9: unit })]);
      expect(parsed).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 0 });
      expect(parsed.itens[0].valorUnitarioPf).toBe(expected);
      expect(parsed.itens[0].valorPf).toBe("100.0000");
    },
  );

  it("preserva trailer EOF isolado, vazios reais e Ctrl-Z terminal anexado sem mutar input", () => {
    const rows = [banner, [], [" "], header, row(), ["\x1a"], [], ["\x1a"]];
    const direct = parseLinhasTxtOficialBrasindice(rows, defaults);
    expect(direct).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 0 });
    const terminal = row("04111", { 12: "S\x1a" });
    const parsed = parseLinhasTxtOficialBrasindice([terminal], defaults);
    expect(parsed).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 0 });
    expect(parsed.itens[0].listaPisCofins).toBe("S");
    expect(terminal[12]).toBe("S\x1a");
    expect(parseFile([terminal])).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 0 });
  });

  it("EOF não permite esconder dado/cabeçalho posterior ou campos internos corrompidos", () => {
    for (const after of [row("05555"), header, banner]) {
      const parsed = parseFile([row(), ["\x1a"], after]);
      expect(parsed).toMatchObject({ totalLidas: 2, totalErros: 1, ignorados: 0 });
      expect(parsed.errosAmostra[0].linha).toBe(3);
    }
    const parsed = parseLinhasTxtOficialBrasindice([row(), row("05555", { 9: "\x1a" })], defaults);
    expect(parsed).toMatchObject({ totalLidas: 2, totalErros: 1, ignorados: 0 });
  });

  it("conta todos os erros além da amostra de 25 sem maquiar perdas como ignorados", () => {
    const rows = [header, row(), ...Array.from({ length: 30 }, () => row("05555", { 6: "NAO_E_PRECO" }))];
    const parsed = parseFile(rows);
    expect(parsed).toMatchObject({ totalLidas: 31, totalErros: 30, ignorados: 0 });
    expect(parsed.errosAmostra).toHaveLength(25);
    expect(parsed.errosAmostra[0].linha).toBe(3);
  });

  it("serviço e auditoria recebem contagem honesta; zeros e ausentes não desativam catálogo anterior", async () => {
    const { db, state } = adapter();
    // Semeia pelo próprio writer real: zero e ausente pertencem à mesma edição/hospital.
    await importarCatalogoBrasindiceSimpro(db, {
      ...input, conteudoBuffer: bytes([row("04111"), row("05555"), row("06666")]),
    });
    const zeroBefore = structuredClone(state.rows.find(item => item.codigo === "00105555ALHB"));
    const absentBefore = structuredClone(state.rows.find(item => item.codigo === "00106666ALHB"));
    const result = await importarCatalogoBrasindiceSimpro(db, { ...input,
      conteudoBuffer: bytes([header, row("04111"),
        row("04111", { 8: "PMC", 6: "150.00", 9: "3.00" }),
        row("05555", { 6: "0.00", 9: "0.00" }), ["\x1a"]]),
    });
    expect(result).toMatchObject({ totalLidas: 3, inseridos: 0, atualizados: 1, ignorados: 2, totalErros: 0 });
    expect(result.totalLidas).toBe(result.inseridos + result.atualizados + result.ignorados);
    expect(state.rows.find(item => item.codigo === "00105555ALHB")).toEqual(zeroBefore);
    expect(state.rows.find(item => item.codigo === "00106666ALHB")).toEqual(absentBefore);
    expect(state.rows.every(item => item.ativo === "sim")).toBe(true);
    expect(state.deletes).toBe(0);
    expect(state.audits[1].valoresNovos.ignorados).toBe(2);
    expect(state.commits).toBe(2);
    expect(state.rollbacks).toBe(0);
  });

  it("edição anterior inteira permanece igual quando há dado inválido no novo TXT", async () => {
    const { db, state } = adapter();
    await importarCatalogoBrasindiceSimpro(db, { ...input, conteudoBuffer: bytes([row(), row("05555")]) });
    const before = structuredClone(state);
    await expect(importarCatalogoBrasindiceSimpro(db, { ...input,
      conteudoBuffer: bytes([row("04111", { 6: "500.00", 9: "10.00" }),
        row("05555", { 6: "NAO_E_PRECO", 9: "NAO_E_PRECO" })]),
    })).rejects.toThrow("Edição inválida: nenhuma linha será publicada");
    expect(state).toEqual(before);
  });

  it("arquivo somente de zeros legítimos é contado, não gera transação/desativação", async () => {
    const rows = [header, row("05555", { 6: "0.00", 9: "0.00" }), ["\x1a"]];
    expect(parseFile(rows)).toMatchObject({ totalLidas: 1, totalErros: 0, ignorados: 1, itens: [] });
    const db = blockedDb();
    await expect(importarCatalogoBrasindiceSimpro(db, { ...input, conteudoBuffer: bytes(rows) }))
      .rejects.toThrow("Nenhum item válido");
    expect(db.forbidden).not.toHaveBeenCalled();
  });

  it("caminho por arquivo compartilha contagens e fail-closed TXT (FS temporário sintético)", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "PR249F03-"));
    const filePath = path.join(tmp, "sintetico.txt");
    try {
      await fsp.writeFile(filePath, bytes([header, row(), row("05555", { 6: "0.00", 9: "0.00" }), ["\x1a"]]));
      const { db, state } = adapter();
      const result = await importarCatalogoBrasindiceSimproDeArquivo(db, {
        ...input, filePath, nomeArquivoOriginal: "sintetico.txt",
      });
      expect(result).toMatchObject({ totalLidas: 2, inseridos: 1, ignorados: 1, totalErros: 0 });
      expect(state.commits).toBe(1);
      await fsp.writeFile(filePath, bytes([row(), row("05555").slice(0, 4)]));
      const blocked = blockedDb();
      await expect(importarCatalogoBrasindiceSimproDeArquivo(blocked, {
        ...input, filePath, nomeArquivoOriginal: "sintetico.txt",
      })).rejects.toThrow("Edição inválida: nenhuma linha será publicada");
      expect(blocked.forbidden).not.toHaveBeenCalled();
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });
});
