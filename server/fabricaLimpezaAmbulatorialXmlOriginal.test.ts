import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

const boundary = vi.hoisted(() => ({ xml: vi.fn(), convenio: vi.fn() }));
vi.mock("dotenv/config", () => ({}));
vi.mock("./fabricaXmlSeguro", () => ({ lerXmlFabricaProtegido: boundary.xml }));
vi.mock("./hospitalScope", () => ({ exigirHospitalProprietario: vi.fn(), ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("./fabricaPerfilColaborador", () => ({ exigirSetorColaborador: vi.fn() }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirConvenioDoEstabelecimento: boundary.convenio }));
vi.mock("./db", () => ({ getConvenioById: boundary.convenio, verificarPermissaoEstabelecimento: vi.fn(async () => true) }));
// Intencionalmente não há mock de parsers: o conteúdo original percorre xml2js + parser de produto.
import { parseXML } from "./parsers";
import { carregarIntegridadeAmbulatorialLimpeza, carregarIntegridadeSadt, hashSadt } from "./fabricaSadtIntegridade";
import { carregarRevisaoLimpezaAmbulatorial, mutarLoteLimpezaAmbulatorial } from "./fabricaLimpezaAmbulatorial";

const usuario = { id: 88, role: "user", name: "Operador sintético" };
const identidade = { hospitalEstabelecimentoId: 3, convenioId: 55, numeroLote: "SYN-QTY", competencia: "2026/11", arquivoXmlFinalId: 777, tipoAtendimento: "ambulatorio_sadt" as const };
type Original = { quantidadeExecutada?: string; quantidade?: string; valorUnitario?: string; valorTotal?: string };
function original(fields: Original, despesa = false): Buffer {
  const nodes = Object.entries(fields).map(([key, text]) => `<${key}>${text}</${key}>`).join("");
  const item = `<dataExecucao>2026-11-12</dataExecucao><procedimento><codigoTabela>22</codigoTabela><codigoProcedimento>00000001</codigoProcedimento></procedimento>${nodes}`;
  const container = despesa ? `<outrasDespesas><despesa><codigoDespesa>3</codigoDespesa><servicosExecutados>${item}</servicosExecutados></despesa></outrasDespesas>` : `<procedimentosExecutados><procedimentoExecutado>${item}</procedimentoExecutado></procedimentosExecutados>`;
  return Buffer.from(`<mensagemTISS><prestadorParaOperadora><loteGuias><numeroLote>SYN-QTY</numeroLote><guiasTISS><guiaSP-SADT><cabecalhoGuia><registroANS>123456</registroANS><numeroGuiaPrestador>SYN-G1</numeroGuiaPrestador></cabecalhoGuia><dadosExecutante><contratadoExecutante><codigoPrestadorNaOperadora>SYN-P</codigoPrestadorNaOperadora></contratadoExecutante></dadosExecutante>${container}</guiaSP-SADT></guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`);
}
const valid: Original = { quantidadeExecutada: "1", valorUnitario: "10.00", valorTotal: "10.00" };
async function fixture(fields: Original, type: "ambulatorio_sadt" | "pronto_socorro" = "ambulatorio_sadt", despesa = false) {
  const xml = original(fields, despesa), parsed = await parseXML(xml), p = parsed.procedimentos[0];
  expect(parsed.success).toBe(true); expect(parsed.procedimentos).toHaveLength(1);
  // Simula import legado já persistido com os mesmos fallbacks, não corrige os dados para provocar bloqueio.
  const qtd = p.quantidade || 1, vu = p.valorUnitario || 0, vt = p.valorTotal || qtd * vu;
  const persisted = { quantidade: String(qtd), valorUnitario: String(vu), valorTotal: String(vt) };
  const state: Record<string, any[]> = {
    arquivos: [{ id: 777, estabelecimentoId: 3, convenioId: 55, tipoArquivo: "xml", direcao: "enviado", status: "processado", s3Key: "SYN", s3Url: "cofre-xml-fabrica://3/777", tamanho: xml.length, totalItens: 1, itensProcessados: 1 }],
    fabrica_contas: [{ id: 1, hospitalEstabelecimentoId: 3, convenioId: 55, numeroGuia: "SYN-G1", numeroLote: "SYN-QTY", tipoAtendimento: type, arquivoXmlFinalId: 777, contaConvenioResumoId: 1001, totalItensXml: 1, valorFaturadoFinal: String(vt), valorFaturadoInicial: String(vt), statusAuditoriaRegras: "conforme", totalDivergenciasRegras: 0, setorAtual: "limpeza_prontuario", statusSetor: "fila" }],
    contas_convenio_resumo: [{ id: 1001, estabelecimentoId: 3, convenioId: 55, origem: "XML", numeroConta: "SYN-G1", numeroLote: "SYN-QTY", arquivoHospitalId: 777, competencia: "2026/11", totalItens: 1, valorTotal: String(vt), detalhesRisco: null, totalDivergencias: 0, statusAnalise: "conforme" }],
    contas_convenio_itens: [{ id: 2001, estabelecimentoId: 3, convenioId: 55, origem: "XML", numeroConta: "SYN-G1", numeroGuia: "SYN-G1", numeroLote: "SYN-QTY", arquivoId: 777, competencia: "2026/11", codigoItem: "00000001", codigoTabela: "22", ...persisted, dataExecucao: "2026-11-12", statusAnalise: "conforme", divergencias: null }],
    convenioEstabelecimentoPrestador: [{ id: 70, estabelecimentoId: 3, convenioId: 55, codigoPrestador: "SYN-P", tipoPrestador: "proprio", ativo: "sim" }],
    fabrica_historico_fluxo: [], credenciais_portais: [],
  };
  const dml = vi.fn(() => { throw new Error("DML não deve ocorrer na prova de rejeição"); });
  const db: any = { select: () => ({ from: (table: any) => {
    const query: any = { where: () => query, limit: () => query, for: () => query, then: (yes: any, no: any) => Promise.resolve(structuredClone(state[getTableName(table)] || [])).then(yes, no) }; return query;
  } }), update: dml, insert: dml, transaction: (fn: any) => fn(db) };
  boundary.xml.mockResolvedValue(xml);
  return { db, state, dml, parsed, identidade: { ...identidade, tipoAtendimento: type } };
}
beforeEach(() => { vi.clearAllMocks(); boundary.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, registroAns: "123456" }); });

const malformed: { name: string; fields: Original }[] = [];
for (const field of ["quantidadeExecutada", "valorUnitario", "valorTotal"] as const) {
  const absent = { ...valid }; delete absent[field]; malformed.push({ name: `${field} ausente`, fields: absent });
  for (const text of ["", " ", "abc", "1abc", "NaN", "Infinity", "-1", "1,5", "0x10", "1e3", "<x>1</x>", "1<x>ignorar</x>", "1</" + field + "><" + field + ">1"]) malformed.push({ name: `${field} inválido ${JSON.stringify(text)}`, fields: { ...valid, [field]: text } });
}
malformed.push({ name: "quantidade zero", fields: { ...valid, quantidadeExecutada: "0" } });
malformed.push({ name: "quantidade principal zero com alias válido", fields: { ...valid, quantidadeExecutada: "0", quantidade: "1" } });
malformed.push({ name: "quantidade principal abc com alias válido", fields: { ...valid, quantidadeExecutada: "abc", quantidade: "1" } });
malformed.push({ name: "quantidades originais conflitantes", fields: { ...valid, quantidade: "2" } });
malformed.push({ name: "alias quantidade zero", fields: { quantidade: "0", valorUnitario: "10", valorTotal: "10" } });
malformed.push({ name: "alias quantidade abc", fields: { quantidade: "abc", valorUnitario: "10", valorTotal: "10" } });

describe("Limpeza limitada — XML original + parser REAL", () => {
  it.each(malformed)("bloqueia $name no helper, revisão e ambas mutações sem homologar dados", async ({ fields }) => {
    const b = await fixture(fields), before = hashSadt(b.state);
    await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(carregarRevisaoLimpezaAmbulatorial(b.db, usuario, b.identidade)).rejects.toMatchObject({ code: "CONFLICT" });
    for (const envio of [false, true]) await expect(mutarLoteLimpezaAmbulatorial(b.db, { ...b.identidade, revisaoEsperada: "a".repeat(64), confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual", protocoloEnvio: "SYN-ACK-20261124" }, { usuario, usuarioNome: usuario.name } as any, envio)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).not.toHaveBeenCalled(); expect(hashSadt(b.state)).toBe(before);
  });
  it.each([{}, { quantidadeExecutada: "0" }, { quantidadeExecutada: "abc" }])("parser legado ainda retorna 1 para %j; apenas limpeza bloqueia", async fields => {
    const b = await fixture({ valorUnitario: "10", valorTotal: "10", ...fields });
    expect(b.parsed.procedimentos[0].quantidade).toBe(1);
    await expect(carregarIntegridadeSadt(b.db, b.identidade, { exigirEvidencia: false })).resolves.toMatchObject({ contas: [{ id: 1 }] });
    await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it.each(["ambulatorio_sadt", "pronto_socorro"] as const)("XML explícito válido elegível preserva tipo %s e documentos", async type => {
    const b = await fixture(valid, type), before = hashSadt(b.state);
    const loaded = await carregarRevisaoLimpezaAmbulatorial(b.db, usuario, b.identidade);
    expect(loaded.revisao).toMatchObject({ podeConcluir: true, valorTotal: "10.00", bloqueiosLimpeza: [] });
    expect(loaded.lote.contas[0].tipoAtendimento).toBe(type); expect(b.dml).not.toHaveBeenCalled(); expect(hashSadt(b.state)).toBe(before);
  });
  it.each(["0", "0.00", "+0.0000"])("ZERO explícito %s preservado; final zero autoritativo não cai no inicial900", async zero => {
    const b = await fixture({ quantidadeExecutada: "1", valorUnitario: zero, valorTotal: zero });
    b.state.fabrica_contas[0].valorFaturadoFinal = 0; b.state.fabrica_contas[0].valorFaturadoInicial = "900.00";
    const before = hashSadt(b.state), loaded = await carregarRevisaoLimpezaAmbulatorial(b.db, usuario, b.identidade);
    expect(loaded.revisao).toMatchObject({ podeConcluir: true, valorTotal: "0.00" }); expect(hashSadt(b.state)).toBe(before); expect(b.dml).not.toHaveBeenCalled();
  });
  it("valorTotal zero explícito não vira quantidade*valorUnitario nem é corrigido", async () => {
    const b = await fixture({ quantidadeExecutada: "1", valorUnitario: "10", valorTotal: "0" });
    await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).rejects.toMatchObject({ code: "CONFLICT" });
    b.state.contas_convenio_itens[0].valorTotal = "0"; b.state.contas_convenio_resumo[0].valorTotal = "0"; b.state.fabrica_contas[0].valorFaturadoFinal = "0";
    await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).resolves.toMatchObject({ itens: [{ valorUnitario: "10", valorTotal: "0" }] });
    expect(b.dml).not.toHaveBeenCalled();
  });
  it.each([{ quantidade: "1", valorUnitario: "10.0000", valorTotal: "10.00" }, { quantidadeExecutada: "1", quantidade: "1.0000", valorUnitario: "10", valorTotal: "10" }, { quantidadeExecutada: "<x/>" }])("alias/coerência de original %j", async fields => {
    const b = await fixture(fields);
    if (fields.quantidadeExecutada === "<x/>") await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).rejects.toMatchObject({ code: "CONFLICT" });
    else await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).resolves.toMatchObject({ contas: [{ id: 1 }] });
  });
  it("decimal original fracionário usa precisão Decimal no confronto com item persistido", async () => {
    const b = await fixture({ quantidadeExecutada: "1.2345", valorUnitario: "8.1004", valorTotal: "10.00" });
    await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).resolves.toMatchObject({ contas: [{ id: 1 }] });
  });
  it("texto escalar com atributo XML é aceito, sem aceitar elemento composto", async () => {
    const b = await fixture({ quantidadeExecutada: "1", valorUnitario: "10", valorTotal: "10" });
    const xml = original(valid).toString().replace("<quantidadeExecutada>", '<quantidadeExecutada origem="sintetica">'); boundary.xml.mockResolvedValue(Buffer.from(xml)); b.state.arquivos[0].tamanho = Buffer.byteLength(xml);
    await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).resolves.toMatchObject({ contas: [{ id: 1 }] });
  });
  it.each([true, false])("outrasDespesas raw e parser reais; quantidade %s válida/ausente", async good => {
    const fields = good ? valid : { valorUnitario: "10", valorTotal: "10" };
    const b = await fixture(fields, "pronto_socorro", true);
    if (good) await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).resolves.toMatchObject({ contas: [{ id: 1 }] });
    else await expect(carregarIntegridadeAmbulatorialLimpeza(b.db, b.identidade)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).not.toHaveBeenCalled();
  });
});
