import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
import { decisoesGlosa, demonstrativo } from "../drizzle/schema";

const dialect = new MySqlDialect();
const columns = new Map<string, string>();
for (const [key, column] of Object.entries(demonstrativo)) {
  if (column && typeof column === "object" && "name" in column) columns.set(String(column.name), key);
}
for (const [key, column] of Object.entries(decisoesGlosa)) {
  if (column && typeof column === "object" && "name" in column) columns.set(String(column.name), key);
}
const scalar = (v: unknown) => v instanceof Date ? v.toISOString().slice(0, 19).replace("T", " ")
  : typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.000$/.test(v) ? v.slice(0, 19) : v ?? null;
const compiladas = new WeakMap<object, ReturnType<typeof dialect.sqlToQuery>>();
function matches(condition: any, row: any) {
  if (!condition) return true;
  // Cache por objeto de condição: mesma semântica, sem recompilar o SQL a cada linha.
  let q = compiladas.get(condition);
  if (!q) { q = dialect.sqlToQuery(condition); compiladas.set(condition, q); }
  let index = 0;
  let ok = true;
  const predicates = [...q.sql.matchAll(/(?:BINARY )?`(?:demonstrativo|decisoesGlosa)`\.`([^`]+)`\s*(= \?|<=> (?:BINARY )?\?|in \((?:\?,?\s*)+\))/g)];
  for (const p of predicates) {
    const key = columns.get(p[1]);
    if (!key) throw new Error("Unparsed synthetic column");
    const n = (p[2].match(/\?/g) || []).length;
    const values = q.params.slice(index, index + n);
    index += n;
    if (!values.map(scalar).includes(scalar(row[key]))) ok = false;
  }
  if (index !== q.params.length) throw new Error("Unparsed synthetic SQL parameters " + q.sql);
  if (q.sql.includes("COALESCE") && !(Number(row.valorGlosa) > 0)) ok = false;
  return ok;
}
export function candidato(p: any = {}) {
  return { id: 10, estabelecimentoId: 3, convenioId: 30, arquivoId: 1, origemTipo: "excel",
    protocolo: "P-SYNTH", numeroGuia: "G-SYNTH", sequencialItem: 1, codigoItem: "C-SYNTH",
    valorGlosa: "10.00", codigoGlosa: "2012", tipoLancamento: "MAT", classificacaoGlosa: "pendente",
    classificacaoConfianca: null, classificacaoMotivo: null, motivoAceite: null, dataAceite: null,
    recursoStatus: "sem_recurso", recursoId: null, dataImportacaoSistema: new Date("2026-01-01T00:00:00Z"), ...p };
}
export function linha(p: any = {}) {
  return { linha: 4, decisao: "Não", guiaOperadora: "G-SYNTH", codigoItem: "C-SYNTH",
    protocolo: "P-SYNTH", sequencialItem: 1, valorGlosa: "10.00", justificativa: "Orientação sintética",
    observacao: "Sugestão sintética", ...p };
}
export function entrada(p: any = {}) {
  return { estabelecimentoId: 3, convenioId: 30, linhas: [linha()], aplicar: false, userId: 7, ...p };
}
export function bancoSintetico(rows: any[], options: any = {}) {
  const state: any = { rows: structuredClone(rows), history: [], updates: 0, inserts: 0, selects: [],
    transactions: 0, rollbacks: 0, commits: 0, locks: [], txConfigs: [] };
  const executor = {
    select: (projection?: any) => {
      const query: any = {
        table: demonstrativo, condition: null, lock: false,
        from(table: any) { this.table = table; return this; },
        where(condition: any) { this.condition = condition; return this; },
        orderBy() { return this; },
        for(strength: string) { if (strength !== "update") throw new Error("Unexpected lock"); this.lock = true; return this; },
        then(resolve: any, reject: any) {
          return Promise.resolve().then(async () => {
            const table = getTableName(this.table);
            if (this.lock) await options.beforeLock?.(state, table);
            const source = table === "demonstrativo" ? state.rows : state.history;
            const selected = source.filter((r: any) => matches(this.condition, r)).sort((a: any, b: any) => a.id - b.id);
            if (this.lock && table === "demonstrativo") state.locks.push(...selected.map((r: any) => r.id));
            state.selects.push({ table, lock: this.lock, query: dialect.sqlToQuery(this.condition) });
            const values = projection ? selected.map((r: any) => Object.fromEntries(Object.keys(projection).map(key => [key, r[key]]))) : selected;
            return structuredClone(values);
          }).then(resolve, reject);
        },
      };
      return query;
    },
    update: () => ({ set: (data: any) => ({ where: async (condition: any) => {
      state.updates++;
      await options.beforeUpdate?.(state);
      if (options.failUpdateAt === state.updates) throw new Error("SYNTHETIC_PRIVATE_SQL_UPDATE");
      let affectedRows = 0;
      for (const row of state.rows) if (matches(condition, row) && !options.zeroUpdate) { Object.assign(row, structuredClone(data)); affectedRows++; }
      await options.afterUpdate?.(state);
      return options.directHeader ? { affectedRows } : [{ affectedRows }, []];
    } }) }),
    insert: () => ({ values: async (value: any) => {
      state.inserts++;
      if (options.failInsertAt === state.inserts) throw new Error("SYNTHETIC_PRIVATE_SQL_INSERT");
      const insertId = (state.history.at(-1)?.id ?? 0) + 1;
      if (!options.zeroInsert) state.history.push({ ...structuredClone(value), id: insertId, resultadoRecurso: null,
        valorRecuperado: null, recursoId: null, createdAt: new Date("2026-01-01T00:00:00Z") });
      await options.afterInsert?.(state);
      const header = { affectedRows: options.zeroInsert ? 0 : 1, insertId };
      return options.directHeader ? header : [header, []];
    } }),
  };
  let queue: Promise<unknown> = Promise.resolve();
  const db = { ...executor,
    transaction(callback: (tx: any) => Promise<any>, config?: any) {
      const work = queue.then(async () => {
        state.transactions++; state.txConfigs.push(config);
        const before = structuredClone({ rows: state.rows, history: state.history });
        try {
          const result = await callback(executor);
          if (options.failCommitBefore) throw new Error("SYNTHETIC_COMMIT_UNKNOWN");
          state.commits++;
          if (options.failCommitAfter) throw new Error("SYNTHETIC_REPLY_LOST");
          return result;
        } catch (error) {
          if (!options.failCommitAfter) { state.rows = before.rows; state.history = before.history; state.rollbacks++; }
          throw error;
        }
      });
      queue = work.catch(() => {});
      return work;
    },
  };
  return { db, state, options };
}
