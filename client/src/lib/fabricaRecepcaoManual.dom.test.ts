import { describe, expect, it } from "vitest";
import path from "node:path";
import { createFabricaDomHarness } from "./fabricaBancoOfflineDomHarness";
const h = createFabricaDomHarness({ mode: "recepcao", output: process.env.RECEPCAO_MANUAL_TEST_OUTPUT || "/home/ubuntu/reports/recepcao-manual/dom-local" });
const { output, endpointBusca, endpointCadastro, settle, click, input, date, select, checkbox, calls, lastPayload, noBusca, save, finish, startBusca, resolveBusca, preview, preencherManual } = h;

describe("Recepção manual — página React real em DOM Chromium offline", () => {
  it("hospital sem conexão: salvar com número/guia envia false, mantém proprietário e não busca ao selecionar/digitar/salvar", async () => {
    expect(await checkbox("Manter Hospital/Convênio")).toEqual({ checked: false, disabled: false });
    await preencherManual(); await select(2, "Convênio Sintético B");
    await noBusca();
    expect(await checkbox("Já importar")).toBeNull();
    await h.page.screenshot({ path: path.join(output, "manual-sem-integracao.png"), fullPage: true });
    await save();
    expect(await lastPayload()).toMatchObject({ hospitalEstabelecimentoId: 202, convenioId: 22, numeroContaHospital: "SYN-MANUAL", numeroGuia: "GUIA-MANUAL", sincronizarItensDoBanco: false });
    await noBusca();
    await finish(endpointCadastro, { mensagem: "Cadastro sintético salvo" });
    expect(await h.page.$$eval('form button[role="combobox"]', elements => elements.slice(0, 3).map(e => e.textContent))).toEqual(["Selecione o hospital...", "Selecione o hospital de origem...", "Selecione o convênio..."]);
  });
  it("preview somente atendimento mantém conta ausente e nunca oferece opt-in financeiro", async () => {
    await select(0, "Hospital Sintético A ⚡ (Integrado)");
    await input("Ex: 3267455 ou 147314", "ATD-001"); await startBusca();
    const fixture = await h.page.evaluate(() => (window as any).recFixture);
    await finish(endpointBusca, { ...fixture, somenteAtendimento: true,
      cabecalho: { ...fixture.cabecalho, numeroContaHospital: null },
      itensInfo: { possuiItensBaixados: false, totalItens: 0, valorTotal: 0 } });
    expect(await checkbox("Já importar")).toBeNull(); await save();
    expect(await lastPayload()).toMatchObject({ numeroContaHospital: null, numeroAtendimento: "ATD-001", numeroGuia: "GUIA-001", sincronizarItensDoBanco: false });
    expect((await calls()).filter((c: any) => c.endpoint === endpointBusca)).toHaveLength(1);
  });
  it("somente guia mantém número ausente e envia false sem integração", async () => {
    await select(1, "Hospital Sintético B");
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Manual");
    await input("Opcional (será preenchido pelo XML)", "GUIA-MANUAL");
    await date(0, "2026-11-01"); await save();
    expect(await lastPayload()).toMatchObject({ numeroContaHospital: null, numeroGuia: "GUIA-MANUAL", sincronizarItensDoBanco: false }); await noBusca();
  });
  it("busca explícita funcional não marca opt-in e cadastro continua manual", async () => {
    await preview();
    expect(await checkbox("Já importar")).toEqual({ checked: false, disabled: false });
    expect((await calls()).filter((c: any) => c.endpoint === endpointBusca)).toEqual([{ endpoint: endpointBusca, input: { hospitalEstabelecimentoId: 101, numeroConta: "SYN-001" } }]);
    await h.page.screenshot({ path: path.join(output, "busca-opcional-sem-optin.png"), fullPage: true });
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("true somente após clique explícito; captura antes da invalidação e não persiste entre cadastros", async () => {
    await preview(); await checkbox("Já importar", true);
    expect(await checkbox("Já importar")).toEqual({ checked: true, disabled: false });
    await checkbox("Manter Hospital/Convênio", true);
    await h.page.screenshot({ path: path.join(output, "importacao-explicita.png"), fullPage: true });
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(true);
    await finish(endpointCadastro, { mensagem: "Cadastro sintético salvo" });
    expect(await checkbox("Já importar")).toBeNull();
    expect(await h.page.$$eval('form button[role="combobox"]', elements => elements.slice(0, 3).map(e => e.textContent))).toEqual(["Hospital Sintético A ⚡ (Integrado)", "Hospital Sintético A", "Convênio Sintético A"]);
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Próximo");
    await input("Opcional (será preenchido pelo XML)", "GUIA-PROXIMA");
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
    expect((await calls()).filter((c: any) => c.endpoint === endpointBusca)).toHaveLength(1);
  });
  it.each(["hospital", "numero", "guia", "atendimento", "paciente", "convenio", "tipo", "entrada", "alta", "recebimento"])("alteração de %s remove prévia e autorização explícita", async campo => {
    await preview(); await checkbox("Já importar", true);
    if (campo === "hospital") await select(1, "Hospital Sintético B");
    if (campo === "numero") await input("Ex: 3267455 ou 147314", "SYN-NOVA");
    if (campo === "guia") await input("Opcional (será preenchido pelo XML)", "GUIA-NOVA");
    if (campo === "atendimento") await input("Ex: 1049281", "ATD-NOVO");
    if (campo === "paciente") await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Outro");
    if (campo === "convenio") await select(2, "Definir depois / Via XML");
    if (campo === "tipo") await select(3, "Hospital Dia");
    if (campo === "entrada") await date(0, "2026-11-03");
    if (campo === "alta") await date(1, "2026-11-03");
    if (campo === "recebimento") await date(2, "2026-11-04");
    expect(await checkbox("Já importar")).toBeNull();
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Manual");
    await date(0, "2026-11-01"); await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("nova busca da mesma conta remove opt-in; sucesso não reaproveita autorização anterior", async () => {
    await preview(); await checkbox("Já importar", true); await startBusca();
    expect(await checkbox("Já importar")).toBeNull();
    await resolveBusca(); expect(await checkbox("Já importar")).toEqual({ checked: false, disabled: false });
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it.each(["erro", "nao-encontrada", "sem-itens"])("busca com %s não autoriza importação", async resultado => {
    await preview(); await checkbox("Já importar", true); await startBusca();
    if (resultado === "erro") await finish(endpointBusca, "Falha sintética", true);
    else if (resultado === "nao-encontrada") await resolveBusca({ encontrada: false, cabecalho: null });
    else await resolveBusca({ itensInfo: { possuiItensBaixados: false, totalItens: 0 } });
    expect(await checkbox("Já importar")).toBeNull();
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Manual"); await date(0, "2026-11-01");
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("falha de cadastro invalida opt-in para próxima tentativa", async () => {
    await preview(); await checkbox("Já importar", true); await save();
    expect((await lastPayload()).sincronizarItensDoBanco).toBe(true);
    await finish(endpointCadastro, "Falha sintética de cadastro", true);
    expect(await checkbox("Já importar")).toBeNull(); await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("sugestão preenche só nome, preserva hospital/convênio/conta/guia/atendimento/tipo/datas atuais", async () => {
    await preview(); await checkbox("Já importar", true);
    await h.page.focus('form input[placeholder="Digite o nome do paciente ou escolha uma sugestão de nome..."]'); await settle();
    await h.page.evaluate(() => { const b = [...document.querySelectorAll<HTMLButtonElement>("form button")].find(b => b.textContent?.includes("Paciente Sintético Recorrente")); if (!b) throw new Error("SUGESTAO_MISSING"); b.click(); }); await settle();
    expect(await checkbox("Já importar")).toBeNull(); await save();
    expect(await lastPayload()).toMatchObject({ nomePaciente: "Paciente Sintético Recorrente", hospitalEstabelecimentoId: 101, convenioId: 11, numeroContaHospital: "SYN-001", numeroGuia: "GUIA-001", numeroAtendimento: "ATD-001", tipoAtendimento: "internacao", dataEntrada: "2026-11-01", dataAlta: "2026-11-02", sincronizarItensDoBanco: false });
  });
  it("sugestão não seleciona hospital automaticamente quando nenhum foi escolhido", async () => {
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente");
    await h.page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("form button")].find(b => b.textContent?.includes("Paciente Sintético Recorrente"))!.click()); await settle();
    expect(await h.page.$$eval('form button[role="combobox"]', elements => elements.slice(0, 3).map(e => e.textContent))).toEqual(["Selecione o hospital...", "Selecione o hospital de origem...", "Selecione o convênio..."]);
    await click("Cadastrar Conta e Continuar"); expect(await calls()).toEqual([]);
  });
  it("resposta tardia de hospital anterior não preenche nem autoriza a nova conta", async () => {
    await select(1, "Hospital Sintético A"); await input("Ex: 3267455 ou 147314", "SYN-001"); await startBusca();
    await select(1, "Hospital Sintético B"); await input("Ex: 3267455 ou 147314", "SYN-NOVA");
    await resolveBusca(); expect(await checkbox("Já importar")).toBeNull();
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético B"); await date(0, "2026-11-01"); await save();
    expect(await lastPayload()).toMatchObject({ hospitalEstabelecimentoId: 202, numeroContaHospital: "SYN-NOVA", nomePaciente: "Paciente Sintético B", sincronizarItensDoBanco: false });
  });
  it("permissão da Recepção e exclusão do hospital proprietário continuam presentes", async () => {
    const element = (await h.page.$$('form button[role="combobox"]'))[1]; await element.focus(); await h.page.keyboard.press("Space");
    expect(await h.page.$$eval('[role="option"]', options => options.map(o => o.textContent))).not.toContain("Safatle proprietário excluído");
    await h.page.keyboard.press("Escape");
    await h.page.evaluate(() => { (window as any).recMock.permitido = false; (window as any).rerender(); }); await settle();
    expect(await h.page.$("form")).toBeNull(); expect(await calls()).toEqual([]);
  });
});
