import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { TRPCError } from "@trpc/server";
import { convenios, credenciaisPortais, fabricaContas } from "../drizzle/schema";
const deps = vi.hoisted(() => ({
  getDb: vi.fn(), convenio: vi.fn(), parseXML: vi.fn(), parseHonorarios: vi.fn(), comparar: vi.fn(),
  criarServico: vi.fn(), indexar: vi.fn(), consultar: vi.fn(), cofre: vi.fn(),
  projetar: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: deps.getDb, verificarPermissaoEstabelecimento: vi.fn(async () => false) }));
vi.mock("./hospitalScope", () => ({
  ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001,
  exigirAcessoFabrica: vi.fn(), exigirHospitalProprietario: vi.fn(), resolverHospitaisAutorizados: vi.fn(), autorizarLoteHospitalar: vi.fn(),
}));
vi.mock("./recursoGlosaPermissions", () => ({ exigirConvenioDoEstabelecimento: deps.convenio }));
vi.mock("./parsers", () => ({ parseXML: deps.parseXML }));
vi.mock("./contaHonorariosParser", () => ({ parseContaHonorarios: deps.parseHonorarios }));
vi.mock("./contaContextoMedicoDrizzle", () => ({ criarServicoContaContextoMedicoParaUsuario: deps.criarServico }));
vi.mock("./services/comparadorPadroes", () => ({ compararContaComPadroes: deps.comparar, executarComparacaoESalvar: vi.fn() }));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: deps.projetar }));
vi.mock("./xmlImportacaoLoteVault", () => ({
  armazenamentoXmlImportacaoPronto: () => true,
  criarChaveStorageXmlImportacao: (s: any) => `sintetico-${s.arquivoId}.enc`,
  salvarXmlImportacaoProtegido: deps.cofre,
  lerXmlImportacaoProtegido: vi.fn(),
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
}));
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";

const hospitalXml = Buffer.from("<xml>conta-sintetica</xml>");
const medicoXml = Buffer.from("<xml>honorarios-sinteticos</xml>");
const conta = {
  id: 9, hospitalEstabelecimentoId: 20, convenioId: 30, convenioNome: "Convênio Sintético", setorAtual: "faturamento", statusSetor: "em_processamento",
  numeroGuia: "GUIA-SINTETICA", numeroLote: "LOTE-SINTETICO", nomePaciente: "Paciente Sintético", dataEntrada: "2026-10-01", dataAlta: "2026-10-03", valorFaturadoInicial: "0.00",
};
const convenioAutorizado = { id: 30, nome: "Convênio Sintético", estabelecimentoId: 20, ativo: "sim", registroAns: "382876" };
const credencialSintetica = { convenioId: 30, estabelecimentoId: 20, ativo: "sim", registroAns: "382876" };
const dialect = new MySqlDialect();
function corresponde(table: MySqlTable, row: any, condition?: SQL): boolean {
  if (!condition) return true;
  const query = dialect.sqlToQuery(condition);
  const fields = Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, col]) => [col.name, key]));
  let offset = 0;
  const checks: boolean[] = [];
  const remaining = query.sql.replace(/`([^`]+)`\.`([^`]+)`\s*(=|in)\s*(\?|\([^)]*\))/gi, (_match, name, column, _op, placeholders) => {
    if (name !== getTableName(table) || !fields[column]) throw new Error(`SYNTHETIC_WRONG_COLUMN ${name}.${column}`);
    const count = (placeholders.match(/\?/g) || []).length;
    checks.push(query.params.slice(offset, offset + count).includes(row[fields[column]]));
    offset += count;
    return "";
  }).replace(/\band\b|[()\s]/gi, "");
  if (remaining || !checks.length || offset !== query.params.length) throw new Error(`SYNTHETIC_UNKNOWN_SQL ${query.sql}`);
  return checks.every(Boolean);
}
function banco(contaDaFixture: typeof conta & { tipoAtendimento?: string } = conta, options: { falharSatelite?: boolean; catalogo?: any[]; credenciais?: any[] } = {}) {
  let id = 100;
  const pendentes: Array<{ tabela: string; valor: any }> = [];
  const confirmados: typeof pendentes = [];
  const eventos: string[] = [];
  const materializados: Record<string, any[]> = {
    [getTableName(fabricaContas)]: [contaDaFixture],
    [getTableName(convenios)]: options.catalogo ?? [convenioAutorizado],
    [getTableName(credenciaisPortais)]: options.credenciais ?? [credencialSintetica],
    arquivos: [], faturamento_tiss: [], xml_itens_auditoria_tiss: [], contas_convenio_itens: [], contas_convenio_resumo: [],
  };
  const tx: any = {
    select: vi.fn(() => ({ from: (table: any) => {
      const name = getTableName(table);
      if (!(name in materializados)) throw new Error(`SYNTHETIC_UNEXPECTED_TABLE ${name}`);
      let condition: SQL | undefined, max = Infinity;
      const q: any = {
        where: (value: SQL) => { condition = value; return q; },
        limit: (n: number) => { max = n; return q; },
        for: (mode: string) => { expect(mode).toBe("update"); eventos.push(`lock:${name}`); return q; },
        then: (ok: any, fail: any) => Promise.resolve(materializados[name].filter(row => corresponde(table, row, condition)).slice(0, max)).then(ok, fail),
      };
      return q;
    } })),
    delete: (table: any) => ({ where: async () => { materializados[getTableName(table)] = []; } }),
    execute: vi.fn(async () => [[{ observacao: JSON.stringify({ cargoSetor: "Faturista", setoresPermitidos: ["faturamento"], hospitaisPermitidos: [20], verRelatoriosGerenciais: false }) }], []]),
    insert: (table: any) => ({ values: async (valor: any) => {
      const name = getTableName(table), insertId = ++id;
      if (name === "xml_itens_auditoria_tiss" && options.falharSatelite) throw new Error("SATELLITE_INSERT_FAIL");
      (materializados[name] ||= []).push(...(Array.isArray(valor) ? valor : [valor]).map(row => ({ id: insertId, ...row })));
      pendentes.push({ tabela: name, valor }); eventos.push(`insert:${name}`); return [{ insertId }];
    } }),
    update: (table: any) => ({ set: (valor: any) => ({ where: async () => {
      pendentes.push({ tabela: getTableName(table), valor });
      eventos.push(valor.status === "processado" ? "processado" : `update:${getTableName(table)}`);
      return [{ affectedRows: 1 }];
    } }) }),
  };
  const db = { transaction: vi.fn(async (callback: (b: any) => Promise<any>) => {
    try { const result = await callback(tx); confirmados.push(...pendentes); eventos.push("commit"); return result; }
    catch (error) { eventos.push("rollback"); throw error; }
  }) };
  deps.getDb.mockResolvedValue(db);
  deps.cofre.mockImplementation(async () => { eventos.push("cofre"); });
  return { db, tx, pendentes, confirmados, eventos };
}
function caller() {
  return fabricaFaturamentoRouter.createCaller({ user: { id: 71, role: "user", name: "Operador Sintético", email: "operador@example.test" }, req: {}, res: {} } as any);
}
const request = { fabricaContaId: 9, nomeArquivo: "conta.xml", conteudoBase64: hospitalXml.toString("base64"), nomeArquivoHonorarios: "honorarios.xml", conteudoHonorariosBase64: medicoXml.toString("base64") };

describe("Fábrica: API de dois XMLs, proteção e transação", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deps.convenio.mockResolvedValue(convenioAutorizado);
    deps.parseXML.mockResolvedValue({ success: true, procedimentos: [{ guiaNumero: "GUIA-SINTETICA", numeroLote: "LOTE-SINTETICO", tipoDespesa: "medicamento", codigo: "HOSP-SINTETICO", quantidade: 1, valorTotal: 10, valorUnitario: 10 }] });
    deps.parseHonorarios.mockReturnValue({ recognized: false, guias: [] });
    deps.indexar.mockResolvedValue({ indexadas: 1, jaIndexadas: 0, semCorrespondencia: 0, ambiguas: 0 });
    deps.consultar.mockImplementation(async ({ scope }) => ({ configuracaoPendente: false, diagnosticoSnapshot: null, fontes: [{ arquivoId: deps.indexar.mock.calls.at(-1)?.[0].arquivo.id, registros: 1, codigosDistintos: 1, procedimentos: [] }], candidatos: [], contexto: null, itensHospitalares: 1, setorInformado: false, avisos: [] }));
    deps.criarServico.mockReturnValue({ indexarAutomaticamente: deps.indexar, consultar: deps.consultar });
    deps.comparar.mockResolvedValue({ totalDivergencias: 0, scoreRisco: { score: 0 }, statusGeral: "conforme", divergencias: [] });
    deps.projetar.mockResolvedValue({ inseridos: 1, total: 1 });
  });
  it("dois XMLs válidos só são processados após cofre/correlação e comparação usa a transação", async () => {
    const b = banco();
    const res = await caller().importarXmlNaConta(request);
    expect(res).toMatchObject({ sucesso: true, honorariosIndexados: true, novoSetor: "auditoria_interna" });
    expect(b.eventos.at(-1)).toBe("commit");
    expect(deps.cofre).toHaveBeenCalledTimes(2);
    expect(deps.indexar).toHaveBeenCalledWith(expect.objectContaining({
      arquivoHospitalIdsPermitidos: [101],
      escoposHospitalaresPermitidos: [expect.objectContaining({ estabelecimentoId: 20, convenioId: 30, numeroConta: "GUIA-SINTETICA", arquivoHospitalId: 101, numeroLote: "LOTE-SINTETICO", competencia: "2026/10" })],
    }));
    expect(deps.comparar).toHaveBeenCalledWith("GUIA-SINTETICA", 20, expect.objectContaining({ banco: b.tx }));
    expect(deps.projetar).toHaveBeenCalledWith(expect.objectContaining({ estabelecimentoId: 20, convenioId: 30, arquivoId: 101, numeroGuia: "GUIA-SINTETICA", numeroLote: "LOTE-SINTETICO", competencia: "2026/10" }), b.tx);
    expect(b.eventos.indexOf("processado")).toBeGreaterThan(b.eventos.lastIndexOf("cofre"));
    expect(b.confirmados.filter(r => r.tabela === "arquivos" && r.valor.status === "processado")).toHaveLength(2);
    expect(JSON.stringify(b.confirmados)).not.toContain("local://");
  });
  it.each(["382876", "IPASGO-INVALIDO"])("PR228 gate ANS recusa credencial efetiva %s sem confirmar importação", async registroAns => {
    const catalogo = [{ ...convenioAutorizado, registroAns: "417548" }];
    const b = banco({ ...conta, tipoAtendimento: "pronto_socorro" }, {
      catalogo, credenciais: [{ ...credencialSintetica, registroAns }],
    });
    deps.convenio.mockResolvedValue(catalogo[0]);
    deps.parseXML.mockResolvedValue({ success: true, procedimentos: [{ guiaNumero: conta.numeroGuia, numeroLote: conta.numeroLote, tipoDespesa: "medicamento", codigo: "SINTETICO", quantidade: 1, valorTotal: 801, valorUnitario: 801 }] });
    await expect(caller().importarXmlNaConta({ ...request, conteudoHonorariosBase64: undefined }))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("Registro ANS") });
    expect(b.confirmados).toEqual([]);
    expect(b.eventos.at(-1)).toBe("rollback");
    expect(b.eventos).not.toContain("commit");
    expect(b.pendentes.filter(r => r.tabela === "fabrica_contas" || r.tabela === "fabrica_historico_fluxo")).toEqual([]);
  });
  it("PR228 gate ANS usa identidade autorizada/credenciais efetivas e retém PS >800 sem envio", async () => {
    const catalogo = [{ ...convenioAutorizado, registroAns: "417548" }];
    const b = banco({ ...conta, tipoAtendimento: "pronto_socorro" }, {
      catalogo,
      credenciais: [
        { ...credencialSintetica, registroAns: "0417548" },
        { ...credencialSintetica, estabelecimentoId: null, registroAns: "382876" },
        { ...credencialSintetica, estabelecimentoId: 99, registroAns: "382876" },
        { ...credencialSintetica, ativo: "nao", registroAns: "382876" },
        { ...credencialSintetica, convenioId: 999, registroAns: "382876" },
      ],
    });
    deps.convenio.mockResolvedValue(catalogo[0]);
    deps.parseXML.mockResolvedValue({ success: true, procedimentos: [{ guiaNumero: conta.numeroGuia, numeroLote: conta.numeroLote, tipoDespesa: "medicamento", codigo: "SINTETICO", quantidade: 1, valorTotal: 801, valorUnitario: 801 }] });
    await expect(caller().importarXmlNaConta({ ...request, conteudoHonorariosBase64: undefined }))
      .resolves.toMatchObject({ sucesso: true, novoSetor: "auditoria_externa" });
    expect(deps.convenio).toHaveBeenLastCalledWith(71, 30, 20, "editar", b.tx, { permitirSomenteEsteira: true });
    expect(b.tx.select).toHaveBeenCalledWith({ convenioId: credenciaisPortais.convenioId, estabelecimentoId: credenciaisPortais.estabelecimentoId, ativo: credenciaisPortais.ativo, registroAns: credenciaisPortais.registroAns });
    expect(b.confirmados.find(r => r.tabela === "fabrica_contas")?.valor).toMatchObject({
      setorAtual: "auditoria_externa", statusSetor: "fila", auditorExternoNome: null,
      protocoloEnvioConvenio: null, metodoEnvioConvenio: null, dataEnvioConvenio: null, valorFaturadoFinal: "801.00",
    });
    const historicos = b.confirmados.filter(r => r.tabela === "fabrica_historico_fluxo");
    expect(historicos).toHaveLength(1);
    expect(historicos[0].valor).toMatchObject({ setorDestino: "auditoria_externa", acao: "xml_importado" });
    expect(b.eventos.at(-1)).toBe("commit");
  });
  it("PR216 falha satélite propaga e impede commit financeiro/arquivo/setor", async () => {
    const b = banco(conta, { falharSatelite: true });
    await expect(caller().importarXmlNaConta(request)).rejects.toThrow("SATELLITE_INSERT_FAIL");
    expect(b.pendentes.some(r => r.tabela === "faturamento_tiss")).toBe(true);
    expect(b.confirmados).toEqual([]); expect(b.eventos.at(-1)).toBe("rollback");
    expect(b.eventos).not.toContain("processado"); expect(deps.indexar).not.toHaveBeenCalled();
  });
  it("falha de correlação faz rollback, não confirma itens nem avança setor", async () => {
    const b = banco(); deps.indexar.mockRejectedValue(new Error("guia-nao-correlacionada"));
    await expect(caller().importarXmlNaConta(request)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(b.eventos.at(-1)).toBe("rollback");
    expect(b.confirmados).toEqual([]);
    expect(deps.comparar).not.toHaveBeenCalled();
    expect(b.pendentes.filter(r => r.tabela === "fabrica_contas")).toEqual([]);
    expect(b.eventos).not.toContain("processado");
  });
  it("falha de cofre interrompe antes de materializar itens ou tentar correlação", async () => {
    const b = banco(); deps.cofre.mockRejectedValue(new Error("storage-interno"));
    await expect(caller().importarXmlNaConta(request)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(b.eventos.at(-1)).toBe("rollback"); expect(b.confirmados).toEqual([]);
    expect(b.pendentes.every(r => r.tabela === "arquivos")).toBe(true);
    expect(deps.indexar).not.toHaveBeenCalled(); expect(deps.comparar).not.toHaveBeenCalled();
  });

  it("falha da projeção restrita faz rollback e não confirma arquivo nem setor", async () => {
    const b = banco(); deps.projetar.mockRejectedValue(new Error("projecao-sintetica-indisponivel"));
    await expect(caller().importarXmlNaConta(request)).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.not.stringContaining("projecao-sintetica-indisponivel") });
    expect(b.confirmados).toEqual([]); expect(b.eventos.at(-1)).toBe("rollback");
    expect(b.eventos).not.toContain("processado"); expect(deps.indexar).not.toHaveBeenCalled();
  });

  it.each(["UNIMED", "SEM-CORRESPONDENCIA"])("convênio %s sem escolha única bloqueia antes do cofre", async nome => {
    const convenios = [{ id: 30, nome: "UNIMED SINTETICA A", estabelecimentoId: 20, ativo: "sim" }, { id: 31, nome: "UNIMED SINTETICA B", estabelecimentoId: 20, ativo: "sim" }];
    const b = banco({ ...conta, convenioId: null, convenioNome: nome }, { catalogo: convenios });
    await expect(caller().importarXmlNaConta(request)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(deps.cofre).not.toHaveBeenCalled(); expect(b.confirmados).toEqual([]);
  });

  it("convênio existente só em outro hospital não é selecionado e a validação final nega antes do cofre", async () => {
    const convenioDeOutroHospital = {
      id: 31, nome: "Convênio de outra unidade", estabelecimentoId: 99, ativo: "sim",
    };
    const b = banco({ ...conta, convenioId: 31, convenioNome: "Convênio de outra unidade" }, { catalogo: [convenioDeOutroHospital] });
    deps.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "Convênio pertence a outro hospital." }));

    await expect(caller().importarXmlNaConta({ ...request, conteudoHonorariosBase64: undefined }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(deps.convenio).toHaveBeenLastCalledWith(71, 31, 20, "editar", undefined, { permitirSomenteEsteira: true });
    expect(deps.cofre).not.toHaveBeenCalled();
    expect(b.pendentes).toEqual([]);
    expect(b.confirmados).toEqual([]);
  });

  it("não usa catálogo de outro hospital mesmo quando a validação mockada aceitaria o convênio", async () => {
    const contaSemConvenio = { ...conta, convenioId: null, convenioNome: "Convênio Exclusivo Sintético" };
    const b = banco(contaSemConvenio, { catalogo: [{ id: 31, nome: "Convênio Exclusivo Sintético", estabelecimentoId: 99, ativo: "sim" }] });
    deps.convenio.mockResolvedValue({ id: 31, nome: "Convênio Exclusivo Sintético" });
    await expect(caller().importarXmlNaConta({ ...request, conteudoHonorariosBase64: undefined }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(deps.convenio).not.toHaveBeenCalled();
    expect(deps.cofre).not.toHaveBeenCalled();
    expect(b.confirmados).toEqual([]);
  });

  it("candidato do catálogo recusado pela validação não é devolvido pelo catch", async () => {
    const b = banco(conta, { catalogo: [{ id: 30, nome: "Convênio Sintético", estabelecimentoId: 20, ativo: "sim" }] });
    deps.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "Permissão sintética negada." }));
    await expect(caller().importarXmlNaConta({ ...request, conteudoHonorariosBase64: undefined }))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: "Convênio não pertence ao hospital da conta." });
    expect(deps.cofre).not.toHaveBeenCalled();
    expect(b.pendentes).toEqual([]);
    expect(b.confirmados).toEqual([]);
  });

  it.each(["limpeza_prontuario", "enviado_convenio", "recursos"] as const)(
    "perfil somente faturamento não importa XML da conta em %s antes de cofre ou escrita",
    async setorAtual => {
      const b = banco({ ...conta, setorAtual });

      await expect(caller().importarXmlNaConta(request)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(deps.cofre).not.toHaveBeenCalled();
      expect(b.pendentes).toEqual([]);
      expect(b.confirmados).toEqual([]);
    },
  );

  it.each([
    ["recursos", "limpeza_prontuario"],
    ["recursos", "enviado_convenio"],
    ["limpeza_prontuario", "recursos"],
  ] as const)("reciprocidade permite perfil %s importar XML em %s", async (setorPermitido, setorAtual) => {
    const b = banco({ ...conta, setorAtual });
    b.tx.execute.mockResolvedValue([[
      { observacao: JSON.stringify({ cargoSetor: "Operador Sintético", setoresPermitidos: [setorPermitido], hospitaisPermitidos: [20], verRelatoriosGerenciais: false }) },
    ], []]);

    await expect(caller().importarXmlNaConta(request)).resolves.toMatchObject({ sucesso: true });
    expect(deps.cofre).toHaveBeenCalled();
    expect(b.eventos).toContain("commit");
  });
});
