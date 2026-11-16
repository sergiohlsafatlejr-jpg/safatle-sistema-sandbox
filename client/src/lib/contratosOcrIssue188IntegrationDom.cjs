'use strict';
const assert = require('node:assert/strict');
module.exports = async function integration({test,open,detail,click,getPage,settle,calls,toasts,invalidations,noSuccess,disabled,resolve,expectOriginInvalidation}) {
  const page = () => getPage();
  async function dossieReal() {
    await click('Abrir Dossiê Consolidado');
    await page().waitForFunction(() => document.body.textContent.includes('Enriquecer Leitura com IA'));
    await settle(); assert.equal(await disabled('Enriquecer Leitura com IA'), false);
  }
  async function resolveDossie(caso='sucesso') {
    await page().evaluate(caso => window.audit.resolve('gerarDossieIA',window.audit.dossieResult(caso)),caso);
    await settle();
  }
  async function expectDossieOrigin() {
    await expectOriginInvalidation();
    assert.deepEqual((await invalidations()).map(i=>i.name).sort(),['auditarCobrancaXml','auditarGlosasContrato','listarDocumentos','obterDossie']);
  }
  await test('I188_dossie_sucesso_LEGADO_raiz_confirma_IA_salvo_invalida_A',async()=>{
    await open(); await dossieReal(); await click('Enriquecer Leitura com IA');
    assert.deepEqual(await toasts(),[]); assert.deepEqual(await invalidations(),[]);
    assert.deepEqual(await calls(),[{name:'gerarDossieIA',input:{contratoId:7}}]);
    await resolveDossie();
    assert.deepEqual(await toasts(),[{kind:'success',message:'Dossiê contratual enriquecido com IA. Salvamento confirmado.'}]);
    await expectDossieOrigin(); assert.equal(await page().evaluate(()=>window.audit.locked()),false);
  });
  for (const motivo of ['sem_texto','ia_indisponivel']) await test('I188_dossie_fallback_'+motivo+'_sem_falso_sucesso',async()=>{
    await open(); await dossieReal(); await click('Enriquecer Leitura com IA'); await resolveDossie(motivo);
    await noSuccess(); const ts=await toasts(); assert.equal(ts.length,1); assert.equal(ts[0].kind,'warning');
    assert(ts[0].message.includes('sem enriquecimento com IA')); assert(ts[0].message.includes('Não houve salvamento.'));
    assert.deepEqual(await invalidations(),[]); assert.equal(await page().evaluate(()=>window.audit.locked()),false);
  });
  await test('I188_dossie_pendente_erro_honesto_botoes_manual_zero_invalidation',async()=>{
    await open(); await dossieReal(); await click('Enriquecer Leitura com IA');
    await page().evaluate(()=>window.audit.rejectDossie()); await settle(); await noSuccess();
    const ts=await toasts(); assert.equal(ts.length,1); assert.equal(ts[0].kind,'error');
    assert.match(ts[0].message,/pendentes.*OCR/i); assert.match(ts[0].message,/botões.*OCR/i);
    assert(!/nenhuma alteraç|parciais.*desfeit|PRIVATE_DETAIL/i.test(ts[0].message));
    assert.deepEqual(await invalidations(),[],'Catch legado imutável NÃO invalida');
    assert.deepEqual((await calls()).map(c=>c.name),['gerarDossieIA'],'UI não pode compor OCR auto');
    assert.equal(await page().evaluate(()=>window.audit.locked()),false);
  });
  await test('I188_actionPage_OCR_parcial_invalida_A_dossie_bloqueado_sem_novo_efeito_UI',async()=>{
    await page().evaluate(()=>window.audit.addSecondDocument());
    await open(); await click('Executar OCR nos Digitalizados');
    await page().evaluate(()=>window.audit.resolve('executarOcrContrato',window.audit.partialResult()));
    await settle(); await noSuccess();
    assert((await toasts()).some(t=>t.kind==='warning'&&/1 documento.*efeitos parciais/.test(t.message)));
    const inv=await invalidations();
    assert(inv.some(i=>i.name==='listarDocumentos'&&i.input.contratoId===7));
    assert(inv.some(i=>i.name==='obterDossie'&&i.input.contratoId===7));
    assert(inv.some(i=>i.name==='obterDocumento'&&i.input.id===42));
    assert(inv.some(i=>i.name==='obterDocumento'&&i.input.id===44));
    assert(inv.every(i=>i.input.contratoId===7||[42,44].includes(i.input.id)),'Nunca invalida B');
    await dossieReal(); await click('Enriquecer Leitura com IA');
    await page().evaluate(()=>window.audit.rejectDossie()); await settle(); await noSuccess();
    assert.deepEqual(await invalidations(),inv,'Geração bloqueada não cria nova invalidação/efeito UI');
    assert.deepEqual((await calls()).map(c=>c.name),['executarOcrContrato','gerarDossieIA']);
    assert.equal((await toasts()).at(-1).kind,'error'); assert.match((await toasts()).at(-1).message,/pendentes.*OCR/i);
    assert(!(await toasts()).some(t=>/nenhuma alteração parcial|parciais.*desfeitas/i.test(t.message)));
  });
  await test('I188_dossie_lock_capturado_na_origem_bloqueia_duplo_e_OCR',async()=>{
    await open(); await detail();
    await page().evaluate(()=>{window.audit.capture('Executar OCR Agora');window.audit.ocrCaptured=window.audit.captured;});
    await page().keyboard.press('Escape'); await settle(); await dossieReal();
    await page().evaluate(()=>{window.audit.capture('Enriquecer Leitura com IA');window.audit.holdReact();window.audit.invoke();window.audit.invoke();window.audit.ocrCaptured({});});
    await settle(); assert.deepEqual((await calls()).map(c=>c.name),['gerarDossieIA']);
    assert.equal(await page().evaluate(()=>window.audit.locked()),true);
    await page().evaluate(()=>window.audit.releaseReact()); await resolveDossie(); await expectDossieOrigin();
  });
  for (const change of ['hospital','close','unmount']) await test('I188_dossie_'+change+'_lock_pendente_sem_toast_tardio_invalida_A',async()=>{
    await open(); await dossieReal(); await click('Enriquecer Leitura com IA');
    if(change==='hospital') { await page().evaluate(()=>window.audit.hospital(20)); await settle(); }
    if(change==='close') { await page().keyboard.press('Escape'); await settle(); await click('Abrir Dossiê Consolidado'); await settle(); assert.equal(await disabled('Enriquecer Leitura com IA'),true); }
    if(change==='unmount') { await page().evaluate(()=>window.audit.mount(false)); await settle(); await page().evaluate(()=>window.audit.mount(true)); await settle(); }
    assert.equal(await page().evaluate(()=>window.audit.locked()),true);
    await resolveDossie(); assert.deepEqual(await toasts(),[]); await expectDossieOrigin();
    assert.equal(await page().evaluate(()=>window.audit.locked()),false); assert.equal((await calls()).length,1);
  });
  await test('I188_dossie_falha_sanitizada_nao_promete_desfazer_OCR_anterior',async()=>{
    await open(); await dossieReal(); await click('Enriquecer Leitura com IA');
    await page().evaluate(()=>window.audit.rejectDossieFailure()); await settle(); await noSuccess();
    const ts=await toasts(); assert.equal(ts.length,1); assert.equal(ts[0].kind,'error');
    assert(!ts[0].message.includes('PRIVATE_DETAIL')); assert(ts[0].message.includes('não são desfeitas'));
    assert.deepEqual(await invalidations(),[]);
  });
  await test('I188_boundary_individual_2MiB_2paginas_sem_sucesso',async()=>{
    await open(); await detail();
    for(const motivo of ['limite_bytes','limite_paginas']) {
      await click('Executar OCR Agora');
      await resolve('reanalisarDocumentoIA',{success:false,status:'ocr_necessario',ocrExecutado:false,integral:false,persistido:false,motivo,efeitos:{documentosPersistidos:0,alteracoesParciais:false}});
      await noSuccess(); const ts=await toasts(); assert.equal(ts.at(-1).kind,'warning');
      assert.match(ts.at(-1).message,motivo==='limite_bytes'?/2 MiB.*upload permanece inalterado/:/2 páginas.*permanecem pendentes.*sem leitura parcial gravada/);
      await expectOriginInvalidation(); assert.equal(await page().evaluate(()=>window.audit.locked()),false);
    }
  });
  await test('I188_boundary_lote_5PDF_10MiB_10paginas_sem_sucesso',async()=>{
    await open(); await click('Executar OCR nos Digitalizados');
    await resolve('executarOcrContrato',{success:false,status:'ocr_necessario',ocrExecutado:false,integral:false,persistido:false,motivo:'limite_lote',efeitos:{documentosPersistidos:0,alteracoesParciais:false},documentos:[],totalPendentesOcr:6,permanecemOcr:6,concluidos:0,executados:0});
    await noSuccess(); assert.match((await toasts()).at(-1).message,/5 PDFs, 10 MiB e 10 páginas/); await expectOriginInvalidation();
  });
};
