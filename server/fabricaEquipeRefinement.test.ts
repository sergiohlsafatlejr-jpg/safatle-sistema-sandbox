import { beforeEach, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { TRPCError } from "@trpc/server";
vi.mock("./db", async o => ({ ...await o<any>(), getDb: vi.fn(), verificarPermissaoEstabelecimento: vi.fn(async () => true) }));
const scope = vi.hoisted(() => ({ exigirAcessoFabrica: vi.fn(), exigirHospitalProprietario: vi.fn(), resolverHospitaisAutorizados: vi.fn(async () => [20]), autorizarLoteHospitalar: vi.fn() }));
vi.mock("./hospitalScope", () => ({ ...scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
import { getDb } from "./db";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
const d = new MySqlDialect();
const profile = { cargoSetor: "Equipe sintética", setoresPermitidos: ["recepcao", "faturamento", "auditoria_interna"], hospitaisPermitidos: [20], verRelatoriosGerenciais: false, ativo: true, somenteViaSafatle: true };
const caller = () => fabricaFaturamentoRouter.createCaller({ user: { id: 71, role: "user", name: "Gestor sintético" }, req: {}, res: {} } as any);
beforeEach(() => { vi.clearAllMocks(); scope.exigirHospitalProprietario.mockResolvedValue(undefined); });
function assignmentFixture(options: { removed?: boolean; pause?: boolean; serialize?: boolean; zero?: boolean; readback?: boolean; uncertain?: boolean; creationPause?: boolean } = {}) {
  let active = !options.removed;
  const account: any = { id: 3, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", statusSetor: "fila", responsavelAtualId: null, updatedAt: new Date("2026-11-01T12:00:00Z") };
  const events: string[] = []; let ready!: () => void, release!: () => void;
  const waiting = new Promise<void>(r => ready = r), hold = new Promise<void>(r => release = r);
  let tail = Promise.resolve(); let profileReads = 0;
  const db: any = {
    select: (fields: any) => ({ from: (table: any) => {
      const q: any = { where: () => q, limit: () => q, for: () => { events.push("account_lock"); return q; }, then: async (ok: any, fail: any) => {
        try {
          if (getTableName(table) === "users") { if (fields && Object.keys(fields).length === 1 && options.pause) { events.push("name_pause"); ready(); await hold; } return ok([{ id: 88, name: "Alvo sintético", role: "user" }]); }
          if (["convenios", "convenio_calendario_fechamento"].includes(getTableName(table))) return ok([]);
          return ok([{ ...account, ...(options.readback && account.responsavelAtualId ? { responsavelAtualId: 99 } : {}) }]);
        } catch (e) { return fail(e); }
      } }; return q;
    } }),
    execute: async (q: any) => {
      const c = d.sqlToQuery(q), s = c.sql.replace(/\s+/g, " ").trim(); events.push(s + ":" + c.params.join(","));
      if (s.includes("FROM fabrica_metas")) { if (options.creationPause && Number(c.params[0]) === 88 && ++profileReads === 2) { active = false; events.push("creation_latest_removed"); } return [[{ id: 11, usuario_id: c.params[0], observacao: JSON.stringify({ ...profile, ativo: Number(c.params[0]) === 88 ? active : true }) }], []]; }
      if (s.startsWith("UPDATE fabrica_contas")) { account.responsavelAtualId = null; account.responsavelAtualNome = null; account.statusSetor = "fila"; return [{ affectedRows: 1 }, []]; }
      if (s.includes("FROM fabrica_contas") && s.includes("FOR UPDATE")) return [account.responsavelAtualId === 88 ? [{ ...account }] : [], []];
      if (s.includes("FROM fabrica_contas")) return [[{ ...account }], []];
      if (s.includes("FROM permissoesEstabelecimento")) return [[], []];
      return [{ affectedRows: 1 }, []];
    },
    update: () => ({ set: (v: any) => ({ where: async () => { events.push("assignment_write"); if (options.zero) return [{ affectedRows: 0 }]; Object.assign(account, v); return [{ affectedRows: 1 }]; } }) }),
    insert: (table: any) => ({ values: async (v: any) => { if (getTableName(table) === "fabrica_metas") active = JSON.parse(v.observacao).ativo; events.push("insert:" + getTableName(table)); return [{ insertId: 11, affectedRows: 1 }]; } }),
    transaction: vi.fn(async (fn: any) => {
      let unlock!: () => void; const previous = tail; tail = new Promise<void>(r => unlock = r);
      if (options.serialize) await previous;
      const saved = { ...account }, old = active;
      try { const result = await fn(db); events.push("commit"); if (options.uncertain) throw Error("SYNTHETIC_COMMIT_ACK_LOST"); return result; }
      catch (e) { if (!options.uncertain) { Object.assign(account, saved); active = old; } events.push("reject"); throw e; }
      finally { unlock(); }
    }),
  };
  vi.mocked(getDb).mockResolvedValue(db);
  return { db, account, events, waiting, release: () => release(), remove: () => { active = false; }, active: () => active };
}
for (const endpoint of ["assumirConta", "atribuirResponsavelConta"] as const) {
  it(`B1 ${endpoint} positivo mantém atribuição, lock antes de conta, latest corrente e CAS/readback`, async () => {
    const f = assignmentFixture(); await expect(caller()[endpoint]({ contaIds: [3], responsavelId: 88 })).resolves.toMatchObject({ sucesso: true });
    expect(f.account).toMatchObject({ responsavelAtualId: 88, statusSetor: "em_andamento", faturistaId: 88 });
    expect(f.events[0]).toContain("SELECT id FROM users"); expect(f.events[1]).toBe("account_lock");
    expect(f.events.filter(s => s.includes("FROM fabrica_metas") && s.endsWith(":88")).every(s => s.includes("FOR UPDATE"))).toBe(true);
  });
  it(`B1 ${endpoint} latest removida após nome nega préwrite`, async () => {
    const f = assignmentFixture({ pause: true }); const run = caller()[endpoint]({ contaIds: [3], responsavelId: 88 });
    const outcome = run.then(() => null, e => e); await f.waiting; f.remove(); f.release(); expect(await outcome).toMatchObject({ code: "BAD_REQUEST" });
    expect(f.events).not.toContain("assignment_write"); expect(f.account.responsavelAtualId).toBeNull();
  });
  for (const mode of ["zero", "readback"] as const) it(`B1 ${endpoint} ${mode} não confirma atribuição`, async () => {
    const f = assignmentFixture({ [mode]: true }); await expect(caller()[endpoint]({ contaIds: [3], responsavelId: 88 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.account.responsavelAtualId).toBeNull(); expect(f.events).not.toContain("insert:fabrica_historico_fluxo");
  });
  it(`B1 ${endpoint} COMMIT incerto não repete mutation`, async () => {
    const f = assignmentFixture({ uncertain: true }); await expect(caller()[endpoint]({ contaIds: [3], responsavelId: 88 })).rejects.toThrow("SYNTHETIC_COMMIT_ACK_LOST"); expect(f.db.transaction).toHaveBeenCalledOnce();
  });
}
it("B1 ordem atribuição vencedora: remoção serializada observa a conta e devolve à fila", async () => {
  const f = assignmentFixture({ serialize: true, pause: true });
  const assignment = caller().assumirConta({ contaIds: [3], responsavelId: 88 }); await f.waiting;
  const removal = caller().removerColaboradorEsteira({ colaboradorId: 88 });
  await Promise.resolve(); expect(f.active()).toBe(true); f.release();
  await expect(assignment).resolves.toMatchObject({ sucesso: true }); await expect(removal).resolves.toMatchObject({ sucesso: true, contasDevolvidasFila: 1 });
  expect(f.active()).toBe(false); expect(f.account.responsavelAtualId).toBeNull();
  console.log("SERIALIZED_ASSIGNMENT_FIRST=" + JSON.stringify({ events: f.events, account: f.account }));
});
it("B1 ordem remoção vencedora: atribuição posterior nega sem write", async () => {
  const f = assignmentFixture({ serialize: true }); await caller().removerColaboradorEsteira({ colaboradorId: 88 });
  await expect(caller().assumirConta({ contaIds: [3], responsavelId: 88 })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(f.account.responsavelAtualId).toBeNull(); expect(f.events).not.toContain("assignment_write");
});
it("B1 transicionarSetor revalida destinatário após await de nome", async () => {
  const f = assignmentFixture({ pause: true }); const run = caller().transicionarSetor({ contaIds: [3], setorDestino: "faturamento", responsavelDestinoId: 88 });
  const outcome = run.then(() => null, e => e); await f.waiting; f.remove(); f.release();
  expect(await outcome).toMatchObject({ code: "BAD_REQUEST" }); expect(f.events).not.toContain("assignment_write");
});
function syncFixture(options: { deny?: boolean; removed?: boolean; stale?: boolean; uncertain?: boolean; deletedGrant?: boolean } = {}) {
  const events: string[] = [], written: any[] = [], committed: any[] = [];
  const profiles = [88, 89].map(id => ({ id, usuario_id: id, observacao: JSON.stringify({ ...profile, hospitaisPermitidos: [id === 88 ? 20 : 31], ativo: !(id === 89 && options.removed) }) }));
  const db: any = { execute: async (q: any) => {
    const c = d.sqlToQuery(q), s = c.sql.replace(/\s+/g, " ").trim(); events.push(s + ":" + c.params.join(","));
    if (/^(INSERT|UPDATE|DELETE)/.test(s)) { written.push(c); return [{ affectedRows: 1 }, []]; }
    if (s.includes("FROM users")) return [s.includes("FOR UPDATE") ? [{ id: c.params[0] }] : [{ id: 89, role: "user" }, { id: 88, role: "user" }], []];
    if (s.includes("FROM fabrica_metas")) return [s.includes("usuario_id =") ? profiles.filter(p => p.usuario_id === Number(c.params[0])) : options.stale ? [] : profiles, []];
    if (s.includes("FROM estabelecimentos")) return [[{ id: 20 }, { id: 31 }], []];
    if (s.includes("FROM permissoesEstabelecimento") && s.includes("ORDER BY id") && options.deletedGrant && c.params[0] === 89) return [[{ id: 8, estabelecimentoId: 40, somenteEsteira: "sim" }], []];
    return [[], []];
  }, transaction: vi.fn(async (fn: any) => { const r = await fn(db); committed.push(...written); if (options.uncertain) throw Error("SYNTHETIC_COMMIT_ACK_LOST"); return r; }) };
  scope.exigirHospitalProprietario.mockImplementation(async (_u: any, id: number) => { events.push("authorize:" + id); if ((options.deny && id === 31) || (options.deletedGrant && id === 40)) throw new TRPCError({ code: "FORBIDDEN" }); });
  vi.mocked(getDb).mockResolvedValue(db); return { db, events, written, committed };
}
it("B2 todos candidatos autorizados antes write, um commit e dois usuários legítimos", async () => {
  const f = syncFixture(); await expect(caller().liberarAcessoEquipeRecepcao()).resolves.toMatchObject({ totalUsuariosLiberados: 2 });
  expect(f.db.transaction).toHaveBeenCalledOnce(); expect(f.committed).toHaveLength(4);
  expect(f.events.findIndex(s => s.startsWith("INSERT"))).toBeGreaterThan(f.events.indexOf("authorize:31"));
  expect(f.events.filter(s => s.startsWith("SELECT id FROM users") && s.includes("FOR UPDATE")).map(s => s.split(":").at(-1))).toEqual(["88", "89"]);
});
for (const mode of ["deny", "deletedGrant"] as const) it(`B2 ${mode} candidato final aborta antes de QUALQUER write`, async () => {
  const f = syncFixture({ [mode]: true }); await expect(caller().liberarAcessoEquipeRecepcao()).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(f.written).toEqual([]); expect(f.committed).toEqual([]);
});
it("B2 snapshot antigo vazio não omite candidato ativo corrente não autorizado", async () => {
  const f = syncFixture({ stale: true, deny: true }); await expect(caller().liberarAcessoEquipeRecepcao()).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(f.written).toEqual([]);
});
it("B2 latest removida não ressuscita usuário do snapshot", async () => {
  const f = syncFixture({ removed: true }); await expect(caller().liberarAcessoEquipeRecepcao()).resolves.toMatchObject({ totalUsuariosLiberados: 1 }); expect(f.committed).toHaveLength(2); expect(f.events).not.toContain("authorize:31");
});
it("B2 COMMIT incerto sem retry da operação global", async () => {
  const f = syncFixture({ uncertain: true }); await expect(caller().liberarAcessoEquipeRecepcao()).rejects.toThrow("SYNTHETIC_COMMIT_ACK_LOST"); expect(f.db.transaction).toHaveBeenCalledOnce();
});

it("B1 cadastro manual revalida faturista no TX e não insere após remoção pós-preflight", async () => {
  const f = assignmentFixture({ creationPause: true });
  await expect(caller().cadastrarContaRecepcao({ hospitalEstabelecimentoId: 20, nomePaciente: "Paciente sintético", dataEntrada: "2026-11-01", dataRecebimentoSafatle: "2026-11-02", encaminharDiretoFaturamento: true, faturistaId: 88 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(f.events).toContain("creation_latest_removed"); expect(f.events).not.toContain("insert:fabrica_contas"); expect(f.events).not.toContain("insert:fabrica_historico_fluxo");
});
it("B1 devolução não ressuscita faturista histórico removido", async () => {
  const f = assignmentFixture({ removed: true }); f.account.setorAtual = "auditoria_interna"; f.account.faturistaId = 88;
  await expect(caller().transicionarSetor({ contaIds: [3], setorDestino: "faturamento" })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(f.events).not.toContain("assignment_write");
});
