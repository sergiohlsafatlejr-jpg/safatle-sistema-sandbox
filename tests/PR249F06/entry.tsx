import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TabelasPreco from "../../client/src/pages/TabelasPreco";
import { state, hospitais, HospitalContext, installControlledFileReader } from "./boundaries";

// Executável exclusivamente no runner offline isolado do parent. Nada de SSR.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
installControlledFileReader();
const networkAttempts: string[] = [];
window.fetch = (async (...args: any[]) => { networkAttempts.push(String(args[0])); throw Error("PR249F06_NETWORK_FORBIDDEN"); }) as any;
XMLHttpRequest.prototype.open = function (...args: any[]) { networkAttempts.push(String(args[1])); throw Error("PR249F06_XHR_FORBIDDEN"); } as any;
const errors: string[] = [];
window.addEventListener("error", e => errors.push(String(e.error?.stack || e.message)));
window.addEventListener("unhandledrejection", e => errors.push(String(e.reason)));
const root = createRoot(document.getElementById("root")!);
const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
let revision = 0;
let setHospital: (id: number) => void;
function Fixture() {
  const [id, changeHospital] = useState(7);
  setHospital = changeHospital;
  return <QueryClientProvider client={client}><HospitalContext.Provider value={hospitais.find(h => h.id === id)!}><TabelasPreco /></HospitalContext.Provider></QueryClientProvider>;
}
const assert = (condition: any, message: string) => { if (!condition) throw Error(message); };
const equal = (actual: any, expected: any, message: string) => assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
const text = () => document.getElementById("root")!.textContent!;
const dialog = () => document.querySelector('[role="dialog"]')!;
const button = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent!.trim() === label)!;
const confirm = () => button("Confirmar Importação");
const checkbox = () => [...dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(e => e.parentElement?.textContent?.includes("Confirmo explicitamente"));
// Retém o handler REAL instalado por React no DOM para exercitar stale closure, além dos eventos nativos.
const reactHandler = (node: any, kind: string) => node[Object.keys(node).find(key => key.startsWith("__reactProps$"))!][kind];
const delay = () => new Promise(resolve => setTimeout(resolve, 20));
async function action(fn: () => any) {
  await act(async () => { await fn(); await delay(); });
  // O effect inicia FileReader depois do commit; drena seu load e o observer da mutation.
  await act(async () => { await delay(); });
}
async function click(label: string, scope: ParentNode = document) {
  const element = button(label, scope); assert(element, `Botão ausente: ${label}`);
  await action(() => element.click());
}
async function choose(value: string, scope: ParentNode = dialog()) {
  const element = [...scope.querySelectorAll<HTMLSelectElement>("select")].find(s => [...s.options].some(o => o.value === value));
  assert(element, `Select ausente: ${value}`);
  await action(() => { element!.value = value; element!.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function date(value: string) {
  const element = dialog().querySelector<HTMLInputElement>('input[type="date"]')!;
  await action(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function kind(label: string) {
  const card = [...document.querySelectorAll<HTMLDivElement>('div[class*="cursor-pointer"]')].find(d => [...d.querySelectorAll("p")].some(p => p.textContent === label));
  assert(card, `Categoria da tabela ausente: ${label}`); await action(() => card!.click());
}
const file = (content = "A", name = "sintetico.csv") => new File([content], name, { type: "text/csv", lastModified: 111 });
async function upload(selected: File) {
  const element = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
  await action(() => { const dt = new DataTransfer(); dt.items.add(selected); element.files = dt.files; element.dispatchEvent(new Event("change", { bubbles: true })); });
}
function result(label: string, multiple = true, extra: any = {}) {
  return {
    layoutDescricao: label, abaUtilizada: "QA", linhaCabecalho: 1, totalValidos: 2,
    contagemPorTipo: { diarias: 2, taxas: 0, procedimentos: 0, mat_med: 0 },
    possuiMultiplasVigencias: multiple,
    vigenciasDetectadas: (multiple ? ["2026-11-01", "2026-11-02"] : ["2026-11-01"]).map(data => ({ data, quantidade: 1 })),
    resumoDelta: { novos: 2, reajustes: 0, inalterados: 0, divergentesMesmaVigencia: 0, conflitosRetroativos: 0, colisoesAliasBanco: 0, misturaFontesBloqueada: false },
    duplicadosNaMesmaVigencia: [], colisoesAliasNoStaging: [], erros: [], amostra: [], ...extra,
  };
}
const latest = () => state.previews.at(-1)!;
async function resolve(pending: any, label: string, multiple = true, extra: any = {}) { await action(() => pending.resolve(result(label, multiple, extra))); }
async function reject(pending: any) { await action(() => pending.reject(new Error("ERRO-VELHO-F06"))); }
async function fresh() {
  await action(() => root.render(null)); client.clear();
  Object.assign(state, { previews: [], imports: [], toasts: [], reads: [], readCount: 0, holdReads: false });
  await action(() => root.render(<Fixture key={++revision} />));
  await choose("71", document); await click("Importar Planilha");
}
async function ready(label = "ATUAL", multiple = true) { await upload(file()); await resolve(latest(), label, multiple); }
async function checkConfirm() { assert(checkbox(), "Checkbox de datas ausente"); await action(() => checkbox()!.click()); }
function invalidated(oldLabel: string) {
  assert(!text().includes(oldLabel), `Preview antigo ainda visível: ${oldLabel}`);
  assert(!checkbox(), "Confirmação antiga permaneceu montada");
  assert(confirm()?.disabled, "Importação liberada sem preview corrente");
}
const cases: any[] = [];
async function record(name: string, run: () => Promise<void>) {
  try { await fresh(); await run(); cases.push({ name: `PR249F06 ${name}`, status: "passed" }); }
  catch (error: any) { cases.push({ name: `PR249F06 ${name}`, status: "failed", error: String(error.stack), text: text(), previews: state.previews.map(p => p.input), imports: state.imports.map(p => p.input) }); }
}

async function main() {
  await record("fora de ordem B depois A; erro velho não altera delta/checkbox/gate", async () => {
    await upload(file("A")); const a = latest();
    await upload(file("B")); const b = latest();
    await resolve(b, "PREVIEW-B"); await checkConfirm(); assert(!confirm().disabled, "B confirmado deveria liberar");
    await resolve(a, "PREVIEW-A"); assert(text().includes("PREVIEW-B") && !text().includes("PREVIEW-A"), "Success antigo substituiu B");
    assert(checkbox()!.checked, "Success velho limpou confirmação atual");
    await upload(file("C")); const c = latest(); await upload(file("D")); const d = latest();
    await resolve(d, "PREVIEW-D"); await checkConfirm(); await reject(c);
    assert(text().includes("PREVIEW-D") && !text().includes("ERRO-VELHO-F06"), "Error antigo substituiu D"); assert(checkbox()!.checked && !confirm().disabled, "Error velho alterou gates atuais");
  });
  await record("arquivo objeto/revisão; metadados iguais e A→B→A não aceitam resposta A antiga", async () => {
    const aFile = file("A"), bFile = file("B"); equal([aFile.name, aFile.size, aFile.lastModified], [bFile.name, bFile.size, bFile.lastModified], "Precondição metadados iguais");
    await upload(aFile); const a1 = latest(); await upload(bFile); const b = latest(); await upload(aFile); const a2 = latest();
    equal(state.previews.length, 3, "Deve existir pedido novo para retorno A");
    await resolve(a2, "A-NOVO"); await checkConfirm(); await resolve(a1, "A-ANTIGO"); await reject(b);
    assert(text().includes("A-NOVO") && !text().includes("A-ANTIGO") && !text().includes("ERRO-VELHO-F06"), "ABA reutilizou pedido antigo"); assert(checkbox()!.checked, "ABA limpou consentimento novo");
    await upload(aFile); invalidated("A-NOVO"); equal(state.previews.length, 4, "Resselecionar mesmo objeto exige revisão nova");
  });
  await record("invalidação antes da leitura do próximo upload e handler antigo recusado", async () => {
    await ready("ANTES-LEITURA"); await checkConfirm();
    const staleImport = reactHandler(confirm(), "onClick"), staleCheck = reactHandler(checkbox(), "onChange");
    state.holdReads = true; await upload(file("B")); invalidated("ANTES-LEITURA");
    await action(() => { staleCheck({ target: { checked: true } }); void staleImport(); }); equal(state.imports.length, 0, "Handler antigo publicou novo upload");
    const count = state.previews.length; await action(() => state.reads.at(-1).finish()); equal(state.previews.length, count + 1, "Leitura B não iniciou pedido atual");
    await resolve(latest(), "DEPOIS-LEITURA"); assert(!checkbox()!.checked && confirm().disabled, "Novo preview herdou consentimento");
  });
  await record("leitura antiga após ABA e erro de leitura corrente fail-closed", async () => {
    state.holdReads = true; await upload(file("A")); const oldRead = state.reads.at(-1);
    await upload(file("B")); const currentRead = state.reads.at(-1);
    await action(() => oldRead.finish()); equal(state.previews.length, 0, "Leitura velha disparou transporte");
    await action(() => currentRead.fail()); assert(text().includes("Não foi possível ler o arquivo"), "Erro de leitura corrente oculto"); assert(confirm().disabled, "Erro de leitura liberou importação");
  });
  await record("hospital A→B→A; convênio; escopo catálogo invalidam preview/checkbox", async () => {
    await ready("HOSPITAL-A"); await checkConfirm(); const stale = reactHandler(confirm(), "onClick");
    await action(() => setHospital(8)); invalidated("HOSPITAL-A"); const b = latest();
    await action(() => setHospital(7)); const a = latest(); await resolve(a, "HOSPITAL-A-NOVO"); await reject(b);
    assert(!checkbox()!.checked, "Hospital ABA herdou confirmação"); await action(() => void stale()); equal(state.imports.length, 0, "Closure hospital antigo publicou");
    await checkConfirm(); await choose("70", document); invalidated("HOSPITAL-A-NOVO");
    await resolve(latest(), "CONVENIO-NOVO"); await click("Base Global (Brasíndice / Simpro)"); assert(!document.querySelector('[role="dialog"]'), "Dialog antigo permaneceu no catálogo");
    await click("Tabelas por Convênio"); assert(!text().includes("CONVENIO-NOVO"), "Escopo retornou com preview antigo"); assert(confirm().disabled, "Escopo retornou liberado sem preview");
  });
  await record("opções categoria, modalidade, tipo, modelo, modo, split, substituir e data", async () => {
    await choose("ipasgo"); await choose("A"); await ready("CATEGORIA-A"); await checkConfirm();
    await choose("B"); invalidated("CATEGORIA-A"); equal(latest().input.categoriaHospitalIpasgo, "B", "Categoria payload preview");
    await resolve(latest(), "CATEGORIA-B"); await kind("Procedimentos"); invalidated("CATEGORIA-B");
    await choose("internacao"); await resolve(latest(), "INTERNACAO"); await checkConfirm();
    await choose("ambulatorial"); invalidated("INTERNACAO"); equal(latest().input.modalidadeProcedimentoIpasgo, "ambulatorial", "Modalidade preview");
    await resolve(latest(), "AMBULATORIAL"); await choose("padrao_safatle"); invalidated("AMBULATORIAL");
    await resolve(latest(), "MODELO-PADRAO"); await choose("padrao"); invalidated("MODELO-PADRAO"); equal(latest().input.modoAtualizacao, "padrao", "Modo preview");
    await resolve(latest(), "MODO-PADRAO"); await kind("Diárias"); await resolve(latest(), "TIPO-DIARIAS");
    await action(() => document.getElementById("separarDiariasTaxas")!.click()); invalidated("TIPO-DIARIAS"); equal(latest().input.separarDiariasETaxas, true, "Split preview");
    await resolve(latest(), "SPLIT-NOVO"); await action(() => document.getElementById("substituir")!.click()); invalidated("SPLIT-NOVO");
    await resolve(latest(), "SUBSTITUIR-NOVO"); await date("2026-12-01"); invalidated("SUBSTITUIR-NOVO"); equal(latest().input.vigenciaInicioPadrao, "2026-12-01", "Data preview");
    await resolve(latest(), "DATA-NOVA"); await click("Unificar tudo na Vigência Padrão"); invalidated("DATA-NOVA"); assert(latest().input.forcarVigenciaPadrao, "Modo unificado não vinculado ao preview");
  });
  await record("modelo Unimed e modo lote→planilha não reinstalam preview anterior", async () => {
    await kind("Procedimentos"); await ready("PADRAO-ANTERIOR"); await checkConfirm();
    await choose("unimed"); assert(!text().includes("PADRAO-ANTERIOR") && !checkbox(), "Modelo lote herdou preview");
    await click("Planilha Única (1 arquivo)"); await upload(file("U")); const old = latest();
    await click("Lote Unimed (4 arquivos)"); await resolve(old, "UNIMED-ANTIGO"); assert(!text().includes("UNIMED-ANTIGO"), "Modo lote recebeu preview antigo");
    await click("Planilha Única (1 arquivo)"); assert(confirm().disabled && !checkbox(), "Retorno planilha herdou confirmação");
    await upload(file("V")); await resolve(latest(), "UNIMED-ATUAL"); assert(text().includes("UNIMED-ATUAL") && !checkbox()!.checked, "Novo modo não recuperou preview válido");
  });
  await record("fechar/reabrir por Cancelar e Escape invalida success/error antigos", async () => {
    await upload(file("A")); const a = latest(); await click("Cancelar", dialog()); assert(!document.querySelector('[role="dialog"]'), "Cancelar não fechou");
    await click("Importar Planilha"); await upload(file("B")); const b = latest(); await resolve(b, "SESSAO-B"); await checkConfirm(); await resolve(a, "SESSAO-A");
    assert(text().includes("SESSAO-B") && !text().includes("SESSAO-A"), "Close/reopen recebeu success antigo"); assert(checkbox()!.checked, "Close/reopen alterou confirmação");
    await upload(file("C")); const c = latest(); await action(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await click("Importar Planilha"); await upload(file("D")); await resolve(latest(), "SESSAO-D"); await checkConfirm(); await reject(c);
    assert(text().includes("SESSAO-D") && !text().includes("ERRO-VELHO-F06"), "Close/reopen recebeu error antigo"); assert(checkbox()!.checked, "Error velho limpou sessão nova");
  });
  await record("unmount e remount recusam callbacks e import handler anteriores", async () => {
    await ready("MONTADO"); await checkConfirm(); const stale = reactHandler(confirm(), "onClick"); await upload(file("B")); const late = latest();
    await action(() => root.render(null)); await resolve(late, "DESMONTADO"); await action(() => void stale()); equal(state.imports.length, 0, "Handler de componente desmontado publicou");
    client.clear(); await action(() => root.render(<Fixture key={++revision} />)); await choose("71", document); await click("Importar Planilha");
    assert(!text().includes("DESMONTADO") && confirm().disabled, "Remount herdou snapshot");
  });
  await record("desmarcar datas revoga consentimento até para handler de importação anterior", async () => {
    await ready("CONSENTIMENTO"); await checkConfirm();
    const stale = reactHandler(confirm(), "onClick");
    await action(() => checkbox()!.click()); assert(confirm().disabled, "Desmarcação não bloqueou");
    await action(() => void stale()); equal(state.imports.length, 0, "Closure antiga usou consentimento revogado");
    await checkConfirm(); assert(!confirm().disabled, "Nova confirmação legítima não liberou");
  });
  await record("payload publicado reutiliza conteúdo/opções/datas do preview corrente", async () => {
    await choose("ipasgo"); await choose("B"); await date("2026-12-01"); await choose("padrao");
    await action(() => document.getElementById("substituir")!.click());
    await upload(file("CONTEUDO-CORRENTE")); const preview = latest(); await resolve(preview, "PAYLOAD-ATUAL"); await checkConfirm();
    const readsBefore = state.readCount; await click("Confirmar Importação"); equal(state.imports.length, 1, "Publicação legítima ausente"); equal(state.readCount, readsBefore, "Upload foi relido depois de consentido");
    const { forcarVigenciaPadrao, ...uploadValidado } = preview.input;
    equal(state.imports[0].input, { ...uploadValidado, substituirExistentes: true, modoVigencia: "multiplas_planilha", vigenciasConfirmadas: ["2026-11-01", "2026-11-02"] }, "Payload não vinculado ao preview");
    assert(!("fingerprint" in state.imports[0].input) && !("sequence" in state.imports[0].input), "Identidade UI vazou para protocolo shared");
    await action(() => state.imports[0].resolve({ itensImportados: 2 })); assert(!document.querySelector('[role="dialog"]'), "Success legítimo não fechou dialog");
  });
  await record("datas unificadas exigem preview novo e payload correto; datas planilha recuperam", async () => {
    await ready("MULTIPLAS"); await click("Unificar tudo na Vigência Padrão");
    assert(text().includes("Informe a Vigência Padrão") && confirm().disabled, "Unificar sem data não bloqueou");
    await date("2026-12-01"); const unified = latest(); await resolve(unified, "UNIFICADO", false); assert(!checkbox() && !confirm().disabled, "Vigência única exigiu confirmação múltipla");
    await click("Confirmar Importação"); equal(state.imports[0].input.modoVigencia, "unificar_padrao", "Modo efetivo incorreto"); equal(state.imports[0].input.vigenciasConfirmadas, undefined, "Unificação publicou datas da planilha");
    await action(() => state.imports[0].reject(new Error("IMPORT-SINTETICO"))); await click("Voltar para datas da planilha"); assert(confirm().disabled, "Voltar para datas reutilizou gate antigo");
    await resolve(latest(), "DATAS-PLANILHA"); assert(!checkbox()!.checked, "Voltar para datas herdou consentimento");
  });
  await record("gates positivos delta/erros preservados, sem alterações não persiste na seleção nova", async () => {
    await upload(file()); await resolve(latest(), "SEM-MUDANCA", false, { resumoDelta: { novos: 0, reajustes: 0, inalterados: 2, divergentesMesmaVigencia: 0, conflitosRetroativos: 0 } });
    assert(button("Sem Alterações Pendentes")?.disabled, "Delta sem mudança deixou importar");
    await upload(file("B")); invalidated("SEM-MUDANCA"); assert(!button("Sem Alterações Pendentes"), "Label delta antigo ficou na seleção nova");
    await resolve(latest(), "BLOQUEADO", false, { erros: ["DADO-INVALIDO"] }); assert(confirm().disabled, "Erros preview não bloquearam");
    await upload(file("C")); await resolve(latest(), "RETROATIVO", false, { resumoDelta: { novos: 1, reajustes: 0, inalterados: 0, divergentesMesmaVigencia: 0, conflitosRetroativos: 1 } }); assert(confirm().disabled, "Gate retroativo removido");
    await upload(file("D")); await resolve(latest(), "ATUAL-VALIDO", false); assert(!confirm().disabled, "Preview válido único não recuperou importação");
  });
  await record("limite preview 20 MiB fail-closed sem import sem validação", async () => {
    const oversized = file(); Object.defineProperty(oversized, "size", { value: 20 * 1024 * 1024 + 1 }); await upload(oversized);
    equal(state.previews.length, 0, "Arquivo grande enviado ao preview"); assert(text().includes("20 MiB") && confirm().disabled, "Limite deixou bypass sem preview"); equal(state.imports.length, 0, "Arquivo grande importado");
  });
  await action(() => root.render(null)); client.clear();
  const evidence = { finding: "F06", component: "TabelasPreco real + ReactDOM createRoot + React Query reais", transport: "mocks explícitos; sem appserver/backend/storage/auth reais; DOM/event handlers reais", cases, errors, networkAttempts, passed: cases.filter(c => c.status === "passed").length, total: cases.length };
  const output = document.getElementById("evidence")!; output.textContent = JSON.stringify(evidence, null, 2); output.setAttribute("data-status", errors.length || networkAttempts.length || evidence.passed !== evidence.total ? "failed" : "passed");
}
main().catch(error => { const output = document.getElementById("evidence")!; output.textContent = JSON.stringify({ setupError: String(error.stack), cases, errors, networkAttempts }); output.setAttribute("data-status", "failed"); });
