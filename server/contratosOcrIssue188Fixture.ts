import { createHash } from "node:crypto";
import { jsPDF } from "jspdf";
import { drizzle } from "drizzle-orm/mysql2";
import { contratosConvenios, contratosConveniosDocumentos } from "../drizzle/schema";

export const TEXTO188 = "CONTRATO SINTÉTICO. Vigência em 01/03/2025. Pagamento em 30 dias. Recurso de glosa em 60 dias. 10101012 - Consulta em consultório médico - R$ 185,00\n40304361 - Hemograma completo laboratorial - R$ 28,50";
export function pdf188(pages = 2) {
  const pdf = new jsPDF({ compress: false });
  pdf.setFileId("0123456789ABCDEF0123456789ABCDEF"); pdf.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  for (let i = 1; i <= pages; i++) { if (i > 1) pdf.addPage(); pdf.text(`Página sintética ${i}`, 10, 20); }
  return Buffer.from(pdf.output("arraybuffer"));
}
export function pdfDistinto188(id: number, pages = 2) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("SYNTHETIC_INVALID_ID");
  return Buffer.concat([pdf188(pages), Buffer.from(`\n% synthetic-distinct-${id}\n`)]);
}
export function documento188(extra: any = {}, bytes = pdf188()) {
  return { id: 42, contratoId: 7, estabelecimentoId: 10, nomeArquivo: "scan-sintetico.pdf",
    storageKey: "contratos-convenios/10/7/sintetico.pdf", paginas: 2, status: "ocr_necessario",
    textoExtraido: "", pontosImportantes: [], mimeType: "application/pdf", tamanhoBytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"), erroProcessamento: null, criadoPor: 2,
    createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-01-01T00:00:00Z"), ...extra };
}
export function contrato188(extra: any = {}) {
  return { id: 7, estabelecimentoId: 10, convenioId: 99, numeroContrato: null, dataInicio: null,
    dataFim: null, diasAvisoVencimento: 45, status: "ativo", observacoes: null,
    emailContato: null, reajusteProposto: null, modeloEmailProposta: null, dataEnvioProposta: null,
    createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-01-01T00:00:00Z"), ...extra };
}
export function resposta188(pages = 2, extra: any = {}, reason = "stop") {
  return { choices: [{ finish_reason: reason, message: { content: JSON.stringify({ paginasTotal: pages,
    paginas: Array.from({ length: pages }, (_, i) => ({ numero: i + 1, completa: true, textoTranscrito: i ? "ANEXO SINTÉTICO: regras contratuais adicionais com pagamento em trinta dias." : TEXTO188 })),
    pontos: [{ categoria: "glosa_recurso", titulo: "Prazo de recurso de glosa", resumo: "Prazo contratual de sessenta dias.", prioridade: "alta" },
      { categoria: "tabelas_valores", titulo: "Tabela negociada", resumo: "Consulta e hemograma sintéticos.", prioridade: "alta" }], ...extra }) } }] } as any;
}
export const auth188 = { contratoId: 7, estabelecimentoId: 10, gerenciar: true as const };
export function transporte188(bytes: Buffer, options: { mime?: string; length?: string; stream?: ReadableStream<Uint8Array> } = {}) {
  const body = options.stream ?? Uint8Array.from(bytes);
  return async () => new Response(body, { headers: { "content-type": options.mime ?? "application/pdf", "content-length": options.length ?? String(bytes.length) } });
}

/** No MySQL server. Real Drizzle mysql2 driver, query generation, row decoding,
 * transaction dispatch/CAS SQL, with a strictly restricted synthetic wire adapter.
 * This adapter is NOT a SQL engine or physical TiDB proof. */
export function database188(docs: any[] = [documento188()], contracts: any[] = [contrato188()], options: {
  zeroRows?: boolean; failUpdateAt?: number; corruptReadback?: boolean; beforeUpdate?: () => Promise<void>;
  failSelectAt?: number; countOverride?: number | string | null;
  commitAckLostAt?: number; rollbackError?: Error;
} = {}) {
  const state = { docs: structuredClone(docs), contracts: structuredClone(contracts) };
  const calls: { sql: string; params: any[] }[] = [];
  let commits = 0, rollbacks = 0, updates = 0, selects = 0, lock: Promise<void> = Promise.resolve();
  const clone = () => structuredClone(state);
  const compare = (a: any, b: any) => a instanceof Date ? a.getTime() === new Date(String(b).replace(" ", "T") + "Z").getTime() : a === b;
  const wire = (v: any, col: string) => v instanceof Date ? v.toISOString().replace("T", " ").slice(0, 19) :
    v;
  const client = (transactional = false) => {
    let current = state, release: (() => void) | undefined;
    return {
      release() {},
      async query(q: any, params: any[] = []) {
        const sql = typeof q === "string" ? q : q.sql;
        calls.push({ sql, params: [...params] });
        if (/^begin$/i.test(sql)) {
          const previous = lock; lock = new Promise<void>(r => { release = r; }); await previous;
          current = clone(); return [{ affectedRows: 0 }, []];
        }
        if (/^commit$/i.test(sql)) {
          state.docs = current.docs; state.contracts = current.contracts; commits++; release?.();
          // Apply COMMIT first, lose only its ACK; real Drizzle then requests ROLLBACK.
          if (options.commitAckLostAt === commits) throw new Error("SYNTHETIC_COMMIT_ACK_LOST");
          return [{ affectedRows: 0 }, []];
        }
        if (/^rollback$/i.test(sql)) {
          rollbacks++; release?.(); if (options.rollbackError) throw options.rollbackError;
          return [{ affectedRows: 0 }, []];
        }
        if (/^select\b/i.test(sql)) {
          selects++;
          if (options.failSelectAt === selects) throw new Error("SYNTHETIC_SELECT_SQL_PRIVATE_DETAIL");
          const table = sql.match(/ from `([^`]+)`/)?.[1];
          if (!["contratos_convenios_documentos", "contratos_convenios"].includes(table!)) throw new Error("SYNTHETIC_UNSUPPORTED_TABLE");
          let rows = table === "contratos_convenios_documentos" ? current.docs : current.contracts;
          const where = sql.split(/ where /i)[1]?.split(/ order by | limit | for update/i)[0] ?? "";
          let p = 0;
          for (const match of where.matchAll(/`[^`]+`\.`([^`]+)` = \?/g)) {
            const key = match[1], val = params[p++];
            if (key === "status") continue;
            rows = rows.filter(r => compare(r[key], val));
          }
          if (/CHAR_LENGTH/.test(where)) rows = rows.filter(r => r.status === "ocr_necessario" || r.status === "concluido" && (r.textoExtraido ?? "").trim().length < 80);
          if (/count\(\*\)/i.test(sql)) return [[[Object.hasOwn(options, "countOverride") ? options.countOverride : rows.length]], []];
          const select = sql.match(/^select (.*?) from /i)?.[1]!;
          const keys: (string | undefined)[] = select.split(", ").map((s: string) => s.match(/`([^`]+)`(?:\.`([^`]+)`)?$/)?.slice(1).filter(Boolean).at(-1));
          if (keys.some(k => !k)) throw new Error("SYNTHETIC_UNSUPPORTED_PROJECTION");
          const limit = / limit \?/.test(sql) ? Number(params.at(-1)) : undefined;
          rows = limit === undefined ? rows : rows.slice(0, limit);
          return [rows.map(r => keys.map(k => {
            if (options.corruptReadback && updates > 0 && k === "textoExtraido") return "CORRUPT_SYNTHETIC_READBACK";
            return wire(r[k!], k!);
          })), []];
        }
        if (/^update `contratos_convenios_documentos` set /i.test(sql)) {
          if (!transactional) throw new Error("SYNTHETIC_WRITE_REQUIRES_TRANSACTION");
          updates++; await options.beforeUpdate?.();
          if (options.failUpdateAt === updates) throw new Error("SYNTHETIC_SQL_PRIVATE_DETAIL");
          const [set, where] = sql.split(/ where /i);
          const keys = [...set.matchAll(/`([^`]+)` = \?/g)].map(m => m[1]);
          const values = params.slice(0, keys.length); let i = keys.length;
          let rows = current.docs;
          for (const m of where.matchAll(/(?:BINARY )?`[^`]+`\.`([^`]+)` (?:=|<=>) (?:BINARY )?\?/g)) {
            const key = m[1], v = params[i++]; rows = rows.filter(r => compare(r[key], v));
          }
          if (options.zeroRows) rows = [];
          for (const row of rows) for (let j = 0; j < keys.length; j++) {
            row[keys[j]] = keys[j] === "pontosImportantes" ? JSON.parse(values[j]) : keys[j] === "updatedAt" ? new Date(values[j] + "Z") : values[j];
          }
          return [{ affectedRows: rows.length }, []];
        }
        throw new Error("SYNTHETIC_UNSUPPORTED_SQL");
      },
    };
  };
  const pool: any = { ...client(), getConnection: async () => client(true) };
  const db = drizzle(pool, { schema: { contratosConvenios, contratosConveniosDocumentos }, mode: "default" });
  return { db, state, calls, get commits() { return commits; }, get rollbacks() { return rollbacks; }, get updates() { return updates; } };
}
