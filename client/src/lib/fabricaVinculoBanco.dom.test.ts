import { describe, expect, it } from "vitest";
import path from "node:path";
import { createFabricaDomHarness } from "./fabricaBancoOfflineDomHarness";
const h = createFabricaDomHarness({ mode: "vinculo", output: process.env.VINCULO_BANCO_TEST_OUTPUT || "/home/ubuntu/reports/pr208-corrective/precadastro/dom-vinculo" });
const endpointSync = "fabricaFaturamento.sincronizarContaDoBancoNaEsteira";
const modal = () => h.page.$('[role="dialog"]');
const open = async (name: string) => {
  await h.page.evaluate(name => {
    const row = [...document.querySelectorAll("tbody tr")].find(r => r.textContent?.includes(name));
    const button = [...(row?.querySelectorAll<HTMLButtonElement>("button") || [])].find(b => b.textContent?.trim() === "Buscar Conta no Banco");
    if (!button || button.disabled) throw new Error("OPEN_BUTTON_UNAVAILABLE"); button.click();
  }, name); await h.settle(); await h.page.waitForSelector('[role="dialog"]');
};
const start = async () => { await h.click("Localizar pelo Atendimento"); await h.page.waitForFunction(endpoint => (window as any).recMock.pending.some((p: any) => p.endpoint === endpoint), {}, h.endpointBusca); };
const inputValue = () => h.page.$eval('input[placeholder="Ex: 147320"]', (e: any) => e.value);
const text = () => h.page.$eval('[role="dialog"]', e => e.textContent);
const resolve = async (number = "SYN-001", index = 0) => {
  const fixture = await h.page.evaluate(() => (window as any).recFixture);
  await h.finish(h.endpointBusca, { ...fixture, cabecalho: { ...fixture.cabecalho, numeroContaHospital: number } }, false, index);
};
const syncResult = { sucesso: true, fabricaContaId: 9, possuiItensBaixados: true, mensagem: "SYNC-ANTIGA-SINTETICA" };

describe("PR208 vínculo — página real, Radix e React Query em Chromium offline", () => {
  it("abrir A ou B não consulta automaticamente; consulta explícita atual funciona e não sincroniza por conta própria", async () => {
    await open("Paciente Sintético A"); await h.noBusca(); await start();
    expect((await h.calls())[0]).toEqual({ endpoint: h.endpointBusca, input: { hospitalEstabelecimentoId: 101, numeroConta: "ATD-001" } });
    await resolve(); expect(await inputValue()).toBe("SYN-001"); expect(await text()).toContain("Conta #SYN-001 localizada");
    expect((await h.calls()).filter((c: any) => c.endpoint === endpointSync)).toEqual([]);
    await h.page.screenshot({ path: path.join(h.output, "consulta-explicita-vigente.png"), fullPage: true });
  });
  it.each([false, true])("cancelar A → abrir B manual em outro hospital descarta callback antigo fail=%s", async fail => {
    await open("Paciente Sintético A"); await start(); await h.click("Cancelar");
    await open("Paciente Sintético B"); await h.input("Ex: 147320", "SYN-MANUAL-B");
    if (fail) await h.finish(h.endpointBusca, "ERRO-ANTIGO-A", true); else await resolve();
    expect(await inputValue()).toBe("SYN-MANUAL-B"); expect(await text()).toContain("Hospital Sintético B");
    expect(await text()).not.toContain("Conta #SYN-001"); expect(await text()).not.toContain("ERRO-ANTIGO-A");
    expect((await h.calls()).filter((c: any) => c.endpoint === h.endpointBusca)).toHaveLength(1);
    await h.page.screenshot({ path: path.join(h.output, `cancel-a-b-${fail ? "erro" : "sucesso"}.png`), fullPage: true });
  });
  it.each([false, true])("número digitado invalida callback da consulta no mesmo modal fail=%s", async fail => {
    await open("Paciente Sintético A"); await start(); await h.input("Ex: 147320", "SYN-MANUAL-A");
    if (fail) await h.finish(h.endpointBusca, "ERRO-ANTIGO", true); else await resolve();
    expect(await inputValue()).toBe("SYN-MANUAL-A"); expect(await text()).not.toContain("Conta #SYN-001"); expect(await text()).not.toContain("ERRO-ANTIGO");
  });
  it("nova busca tem geração própria, resposta velha não sobrescreve a nova", async () => {
    await open("Paciente Sintético A"); await start(); await h.input("Ex: 147320", "MANUAL"); await start();
    await resolve("SYN-NOVA", 1); expect(await inputValue()).toBe("SYN-NOVA");
    await resolve("SYN-ANTIGA"); expect(await inputValue()).toBe("SYN-NOVA");
  });
  it.each([false, true])("sync A tardia não fecha, limpa, notifica ou altera B fail=%s", async fail => {
    await open("Paciente Sintético A"); await h.input("Ex: 147320", "SYN-MANUAL-A"); await h.click("Vincular e Importar Itens");
    await h.page.waitForFunction(endpoint => (window as any).recMock.pending.some((p: any) => p.endpoint === endpoint), {}, endpointSync);
    const request = (await h.calls()).find((c: any) => c.endpoint === endpointSync).input;
    expect(request).toMatchObject({ fabricaContaId: 9, numeroContaOverride: "SYN-MANUAL-A", expectedVersion: "a".repeat(64), avancarParaAuditoriaInterna: false });
    await h.click("Cancelar"); await open("Paciente Sintético B"); await h.input("Ex: 147320", "SYN-MANUAL-B");
    const before = await h.page.evaluate(() => (window as any).recMock.refetches.length);
    await h.finish(endpointSync, fail ? "SYNC-ERRO-ANTIGO" : syncResult, fail);
    expect(await modal()).not.toBeNull(); expect(await inputValue()).toBe("SYN-MANUAL-B"); expect(await text()).toContain("Paciente Sintético B");
    expect(await h.page.evaluate(() => document.body.textContent)).not.toContain(fail ? "SYNC-ERRO-ANTIGO" : "SYNC-ANTIGA-SINTETICA");
    expect(await h.page.evaluate(() => (window as any).recMock.refetches.length)).toBe(before);
  });
  it.each(["hospitalEstabelecimentoId", "numeroAtendimento", "expectedVersion"])("alteração da identidade listada %s fecha e invalida consulta", async field => {
    await open("Paciente Sintético A"); await start();
    await h.page.evaluate(field => { const mock = (window as any).recMock;
      mock.listagem = { ...mock.listagem, contas: mock.listagem.contas.map((c: any) => c.id === 9 ? { ...c, [field]: field === "hospitalEstabelecimentoId" ? 202 : "OUTRA" } : c) };
      (window as any).rerender(); }, field); await h.settle();
    expect(await modal()).toBeNull(); await resolve(); expect(await modal()).toBeNull();
  });
  it("troca do filtro hospital após cancelar invalida consulta antes de B", async () => {
    await open("Paciente Sintético A"); await start(); await h.click("Cancelar");
    const combo = await h.page.$('button[role="combobox"]'); if (!combo) throw new Error("FILTER_COMBO_MISSING");
    await combo.focus(); await h.page.keyboard.press("Space"); await h.page.waitForSelector('[role="option"]');
    await h.page.evaluate(() => { const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(e => e.textContent === "Hospital Sintético B"); if (!option) throw new Error("HOSPITAL_OPTION_MISSING"); option.click(); }); await h.settle();
    await open("Paciente Sintético B"); await resolve(); expect(await inputValue()).toBe(""); expect(await text()).not.toContain("Conta #SYN-001");
  });
});

describe("PR208 vínculo — continuidade dos callbacks vigentes", () => {
  it.each([false, true])("sync da abertura vigente conclui ou mostra erro somente nela fail=%s", async fail => {
    await open("Paciente Sintético A"); await h.input("Ex: 147320", "SYN-MANUAL-A"); await h.click("Vincular e Importar Itens");
    await h.finish(endpointSync, fail ? "ERRO-VIGENTE" : { ...syncResult, mensagem: "SYNC-VIGENTE" }, fail);
    if (fail) { expect(await modal()).not.toBeNull(); expect(await text()).toContain("ERRO-VIGENTE"); expect(await inputValue()).toBe("SYN-MANUAL-A"); }
    else expect(await modal()).toBeNull();
  });
  it("sync cancelada e reabertura da mesma A preserva chave para replay e não fecha nova abertura", async () => {
    await open("Paciente Sintético A"); await h.input("Ex: 147320", "SYN-MANUAL-A"); await h.click("Vincular e Importar Itens");
    const first = (await h.calls()).find((c: any) => c.endpoint === endpointSync).input;
    await h.click("Cancelar"); await open("Paciente Sintético A"); await h.input("Ex: 147320", "SYN-MANUAL-A");
    await h.finish(endpointSync, syncResult); expect(await modal()).not.toBeNull(); expect(await inputValue()).toBe("SYN-MANUAL-A");
    await h.click("Vincular e Importar Itens");
    const second = (await h.calls()).filter((c: any) => c.endpoint === endpointSync).at(-1).input;
    expect(second.idempotencyKey).toBe(first.idempotencyKey); expect(second.expectedVersion).toBe(first.expectedVersion);
    await h.finish(endpointSync, { ...syncResult, replay: true, mensagem: "REPLAY-VIGENTE" }); expect(await modal()).toBeNull();
  });
  it("Escape invalida consulta; reabrir a mesma conta não aceita resposta da abertura anterior", async () => {
    await open("Paciente Sintético A"); await start(); await h.page.keyboard.press("Escape"); await h.settle();
    expect(await modal()).toBeNull(); await open("Paciente Sintético A"); await resolve(); expect(await inputValue()).toBe("");
  });
  it("troca de hospital listado durante sync invalida resposta e preserva modal B", async () => {
    await open("Paciente Sintético A"); await h.input("Ex: 147320", "SYN-MANUAL-A"); await h.click("Vincular e Importar Itens");
    await h.page.evaluate(() => { const m = (window as any).recMock; m.listagem = { ...m.listagem, contas: m.listagem.contas.map((c: any) => c.id === 9 ? { ...c, hospitalEstabelecimentoId: 202 } : c) }; (window as any).rerender(); }); await h.settle();
    expect(await modal()).toBeNull(); await open("Paciente Sintético B"); await h.input("Ex: 147320", "SYN-MANUAL-B");
    await h.finish(endpointSync, syncResult); expect(await inputValue()).toBe("SYN-MANUAL-B"); expect(await text()).toContain("Paciente Sintético B");
  });
});
