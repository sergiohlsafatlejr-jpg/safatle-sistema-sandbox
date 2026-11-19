import { describe, it, expect } from 'vitest';
import { createSadtHarness, A, B, R, E, U, T, I, review, reconciliation } from '../../../tests/sadt-integridade-offline/harness';

const h = createSadtHarness();
const only = (endpoint: string) => h.calls.filter(c => c.endpoint === endpoint);
const confirm = () => h.click('Registrar Confirmação Manual', true);
const upload = () => h.click('Importar e Conciliar Todas as Guias');
const idsInput = 'IDs reais da esteira, com acesso ao setor de origem';
const expectNoMutation = () => expect(h.calls.filter(c => [E,U,T].includes(c.endpoint))).toEqual([]);
const uploadReady = async (g = A) => { await h.open(g, 'upload_xml_limpo'); await h.finish(R, review(g)); await h.chooseFile(); };
const completeUpload = async (g = A) => { await uploadReady(g); await upload(); await h.waitCall(U); await h.finish(U, reconciliation(g)); await expect.poll(() => h.text()).toContain('Conciliação Concluída'); };

describe('SADT DOM — produto real, tRPC/TanStack reais, transporte somente sintético', () => {
  it('G01 guardas próprias recusam HTTPS Node externo e fontes/metadados remotos Chromium', async () => {
    await expect(fetch('https://sadt-integridade-forbidden.invalid/probe')).rejects.toThrow('VALIDATION_EXTERNAL_NETWORK_DISABLED');
    const urls = ['https://fonts.sadt-forbidden.invalid/synthetic.woff2', 'https://metadata.sadt-forbidden.invalid/config'];
    h.expectedBlocked.push(...urls);
    const result = await h.page.evaluate(async urls => Promise.all(urls.map(async url => { try { await fetch(url); return 'escaped'; } catch { return 'blocked'; } })), urls);
    expect(result).toEqual(['blocked','blocked']); expectNoMutation();
  });
  it('G02 modal padrão manual não promete envio automático, robô ou SOAP', async () => {
    await h.open(A);
    const text = await h.text();
    expect(text).toContain('Confirmar Envio Manual SADT (#SYN-A)');
    expect(text).toContain('Esta tela não transmite XML.');
    expect(text).toContain('Esta confirmação não aciona robô ou webservice.');
    expect(await h.page.$$('[role="dialog"] [role="combobox"]')).toHaveLength(0);
    expect(await h.disabled()).toBe(true); expectNoMutation();
  });
  it('G03 sem revisão, protocolo ou declaração a confirmação fica desabilitada', async () => {
    await h.open(A); await h.declare(); expect(await h.disabled()).toBe(true);
    await h.finish(R, review()); await h.checkbox('Declaro que enviei manualmente'); expect(await h.disabled()).toBe(true);
    await h.checkbox('Declaro que enviei manualmente'); await h.input('Protocolo fornecido pelo convênio',''); expect(await h.disabled()).toBe(true);
    await confirm(); expectNoMutation();
  });
  it('G04 protocolo inventado PROT-SADT não gera mutação mesmo após revisão e declaração', async () => {
    await h.ready(); await h.declare('PROT-SADT-FAKE-001'); await confirm();
    expectNoMutation(); expect(await h.text()).toContain('Informe protocolo externo e declare envio manual');
  });
  it('G05 positivo emite exatamente uma chamada manual com conjunto integral e revisão externa explícita sem RPA/WS', async () => {
    await h.ready(); await h.declare(' EXT-SYN-2026-001 '); expect(await h.disabled()).toBe(false); await confirm();
    const c = await h.waitCall(E); expect(c.method).toBe('POST');
    expect(c.input).toEqual({ hospitalEstabelecimentoId: 101, convenioId: 31, numeroLote: 'SYN-A', arquivoXmlFinalId: 401, contaIds: [11,12,13], revisaoEsperada: 'a'.repeat(64), confirmarEnvioManual: true, metodoEnvioConvenio: 'manual', protocoloEnvio: 'EXT-SYN-2026-001', permitirComDivergenciaRegra: false, justificativaDivergencia: null });
    await h.click('Registrando Confirmação...'); expect(only(E)).toHaveLength(1);
    await h.finish(E, { mensagem: 'Registro manual sintético confirmado' });
    await expect.poll(() => h.page.$$('[role="dialog"]')).toHaveLength(0);
    expect(h.calls.some(c => /rpa|webservice|dispatch/i.test(c.endpoint))).toBe(false);
  });
  it('G06 erro efetivo da API não promove sucesso fictício nem fecha modal', async () => {
    await h.ready(); await h.declare(); await confirm(); await h.finish(E,'Conflito sintético: revisão alterada',true);
    await expect.poll(() => h.text()).toContain('Conflito sintético: revisão alterada');
    expect(await h.page.$$('[role="dialog"]')).toHaveLength(1);
    expect(await h.page.$$('[data-sonner-toast][data-type="success"]')).toHaveLength(0);
    expect(await h.page.evaluate(() => (window as any).sadtControl.events)).toEqual([]);
  });
  it('G07 query de revisão com erro bloqueia mutação e não inventa revisão', async () => {
    await h.open(A); await h.finish(R,'Revisão sintética indisponível',true); await h.declare();
    expect(await h.disabled()).toBe(true); await confirm(); expectNoMutation();
    expect(await h.text()).toContain('Revisão sintética indisponível');
  });
  it('G08 composição parcial devolvida na revisão bloqueia confirmação integral', async () => {
    await h.open(A); await h.finish(R,{ contaIds: [11], revisaoEsperada: 'a'.repeat(64) }); await h.declare();
    expect(await h.disabled()).toBe(true); expect(await h.text()).toContain('Composição completa mudou'); expectNoMutation();
  });
  it('G09 após A válido, query B com erro não reutiliza revisão A', async () => {
    await h.ready(A); await h.click('Cancelar'); await h.open(B); await h.finish(R,'B sem revisão sintética',true,1); await h.declare();
    expect(await h.disabled()).toBe(true); await confirm(); expectNoMutation();
  });
  it('G10 upload transmite origem, revisão esperada, conjunto integral e IDs adicionais com contexto exato', async () => {
    await uploadReady(); await h.input(idsInput,'77, 78'); await upload();
    const q = await h.waitCall(I); expect(q.input).toEqual({ hospitalEstabelecimentoId: 101, convenioId: 31, contaIds: [77,78] });
    await h.finish(I,[{id:77,revisao:'7'.repeat(64)},{id:78,revisao:'8'.repeat(64)}]);
    const c = await h.waitCall(U);
    expect(c.input).toEqual({ hospitalEstabelecimentoId:101, convenioId:31, convenioNome:'Convênio Sintético A', nomeArquivo:'sadt-sintetico.xml', conteudoBase64:Buffer.from('<synthetic-SADT>no real XML</synthetic-SADT>').toString('base64'), numeroLoteManual:'SYN-A', numeroLoteOrigem:'SYN-A', arquivoXmlFinalIdOrigem:401, contaIdsEsperadasLimpeza:[11,12,13], revisaoOrigemEsperada:'a'.repeat(64), contasAdicionaisEsperadas:[{id:77,revisao:'7'.repeat(64)},{id:78,revisao:'8'.repeat(64)}], exigirSenhaSadt:false });
    expect(only(U)).toHaveLength(1);
  });
  it('G11 upload sem revisão de origem não gera mutação apesar de arquivo selecionado', async () => {
    await h.open(A,'upload_xml_limpo'); await h.chooseFile(); await upload(); expectNoMutation();
    expect(await h.text()).toContain('Revisão de origem indisponível/obsoleta');
  });
  it('G12 query de IDs adicionais negada bloqueia upload sem sucesso fictício', async () => {
    await uploadReady(); await h.input(idsInput,'77'); await upload(); await h.finish(I,'Setor sintético não autorizado',true);
    expectNoMutation(); expect(await h.text()).toContain('Setor sintético não autorizado');
    expect(await h.page.$$('[data-sonner-toast][data-type="success"]')).toHaveLength(0);
  });
  it.each(['77,77','0','abc'])('G13 IDs adicionais inválidos %s bloqueiam antes da query e da mutação', async ids => {
    await uploadReady(); await h.input(idsInput,ids); await upload(); expect(only(I)).toEqual([]); expectNoMutation();
  });
  it('G14 retiradas parciais preservam restantes e somente IDs processados desaparecem', async () => {
    await completeUpload(); await h.click('Manter na Limpeza p/ Próximo Lote (2)');
    const c = await h.waitCall(T); expect(c.input).toEqual({ contaIds:[12,13], arquivoConciliadoId:501, revisaoOrigemEsperada:'c'.repeat(64), revisoesEsperadas:[{id:12,revisao:'1'.repeat(64)},{id:13,revisao:'2'.repeat(64)}], acao:'manter_limpeza_sem_lote', motivo:null });
    await h.finish(T,{ mensagem:'Somente guia sintética 12 processada', contaIdsProcessadas:[12] });
    await expect.poll(() => h.text()).not.toContain('Guia #SYN-12');
    expect(await h.text()).toContain('Guia #SYN-13'); expect(await h.text()).not.toContain('Guias fora do XML já foram tratadas com sucesso');
    await h.checkbox('Guia #SYN-13'); await h.click('Devolver ao Faturamento c/ Erro (1)');
    const c2 = await h.waitCall(T,1); expect(c2.input.contaIds).toEqual([13]); expect(c2.input.revisoesEsperadas).toEqual([{id:13,revisao:'2'.repeat(64)}]);
    await h.finish(T,{ mensagem:'Guia restante sintética processada', contaIdsProcessadas:[13] },false,1);
    await expect.poll(() => h.text()).not.toContain('Guia #SYN-13');
  });
  it('G15 erro efetivo nas retiradas preserva todas as guias e não marca tratadas', async () => {
    await completeUpload(); await h.click('Manter na Limpeza p/ Próximo Lote (2)'); await h.finish(T,'Retirada sintética em conflito',true);
    expect(await h.text()).toContain('Guia #SYN-12'); expect(await h.text()).toContain('Guia #SYN-13');
    expect(await h.text()).not.toContain('Guias fora do XML já foram tratadas com sucesso');
  });

  // Regressões esperam segurança. Falha indica defeito do produto e NÃO é
  // normalizada como "teste de bug aprovado" nem suavizada para passar.
  it('R01 revisão atrasada A nunca habilita B enquanto revisão B está pendente', async () => {
    await h.open(A); await h.open(B); await h.waitCall(R,1); await h.declare(); await h.finish(R,review(A));
    await h.settle(); const enabled = !await h.disabled(); if (enabled) { await confirm(); await h.waitCall(E); }
    expect(only(E), 'revisão A foi usada para gerar payload de B').toEqual([]);
    expect(await h.disabled()).toBe(true);
  });
  it('R02 revisão atrasada A não ressuscita autorização após cancelar A e reabrir B', async () => {
    await h.open(A); await h.click('Cancelar'); await h.open(B); await h.waitCall(R,1); await h.declare(); await h.finish(R,review(A)); await h.settle();
    if (!await h.disabled()) { await confirm(); await h.waitCall(E); }
    expect(only(E), 'resposta de sessão cancelada autorizou nova sessão').toEqual([]); expect(await h.disabled()).toBe(true);
  });
  it('R03 revisão antiga A não autoriza B após erro efetivo da revisão B', async () => {
    await h.open(A); await h.open(B); await h.finish(R,'B revisão negada',true,1); await h.declare(); await h.finish(R,review(A)); await h.settle();
    if (!await h.disabled()) { await confirm(); await h.waitCall(E); }
    expect(only(E), 'query B falhou mas resposta antiga A autorizou B').toEqual([]); expect(await h.disabled()).toBe(true);
  });
  it('R04 onSuccess antigo de envio A não fecha modal B nem limpa contexto novo', async () => {
    await h.ready(A); await h.declare(); await confirm(); await h.waitCall(E); await h.click('Cancelar');
    await h.open(B); await h.finish(R,review(B),false,1); await h.finish(E,{ mensagem:'Registro sintético A concluído atrasado' });
    await h.settle(); expect(await h.page.$$('[role="dialog"]'),'callback A fechou modal B').toHaveLength(1);
    expect(await h.text()).toContain('Confirmar Envio Manual SADT (#SYN-B)');
  });
  it('R05 revisão upload atrasada A nunca libera upload B pendente com revisão A', async () => {
    await h.open(A,'upload_xml_limpo'); await h.open(B,'upload_xml_limpo'); await h.finish(R,review(A)); await h.chooseFile(); await upload();
    await h.settle(); expect(only(U),'upload B carregou hash da origem A').toEqual([]);
  });
  it('R06 editar hospital durante await revisão não permite origem A com contexto B', async () => {
    await h.open(A,'upload_xml_limpo'); await h.select(0,'Hospital Sintético B'); await h.finish(R,review(A)); await h.chooseFile(); await upload();
    await h.settle(); expect(only(U),'hospital editado sem invalidar origem/revisão A').toEqual([]);
  });
  it('R07 cancelar durante await IDs adicionais não despacha upload invisível', async () => {
    await uploadReady(); await h.input(idsInput,'77'); await upload(); await h.waitCall(I); await h.click('Cancelar');
    await h.finish(I,[{id:77,revisao:'7'.repeat(64)}]); await h.settle();
    expect(only(U),'await retomou mutation após cancelamento').toEqual([]);
  });
  it('R08 editar IDs adicionais durante await não envia seleção antiga silenciosamente', async () => {
    await uploadReady(); await h.input(idsInput,'77'); await upload(); await h.waitCall(I); await h.input(idsInput,'78');
    await h.finish(I,[{id:77,revisao:'7'.repeat(64)}]); await h.settle();
    expect(only(U),'seleção mudou para 78 mas closure enviou 77').toEqual([]);
  });
  it('R09 onSuccess upload antigo A não substitui formulário atual de B', async () => {
    await uploadReady(A); await upload(); await h.waitCall(U); await h.click('Cancelar');
    await h.open(B,'upload_xml_limpo'); await h.finish(R,review(B),false,1); await h.finish(U,reconciliation(A)); await h.settle();
    expect(await h.text(),'resultado A foi exibido na sessão B').not.toContain('Conciliação Concluída — Lote SADT #SYN-A');
    expect(await h.text()).toContain('Conciliando sobre o lote atual #SYN-B');
  });
  it('R10 onSuccess retirada antigo A não aplica lista restante A na conciliação B', async () => {
    await completeUpload(A); await h.click('Manter na Limpeza p/ Próximo Lote (2)'); await h.waitCall(T); await h.click('Concluir e Fechar');
    await h.open(B,'upload_xml_limpo'); await h.finish(R,review(B),false,1); await h.chooseFile(); await upload(); await h.waitCall(U,1); await h.finish(U,reconciliation(B),false,1);
    await h.finish(T,{ mensagem:'Guia A retirada atrasada', contaIdsProcessadas:[12] }); await h.settle();
    expect(await h.text()).toContain('Guia #SYN-22'); expect(await h.text()).toContain('Guia #SYN-23');
    expect(await h.text(),'restante A contaminou B').not.toContain('Guia #SYN-13');
  });
});
