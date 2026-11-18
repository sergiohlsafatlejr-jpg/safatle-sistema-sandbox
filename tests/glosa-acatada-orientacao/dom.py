"""Página React real, hooks fictícios e rede interceptada; não inicia backend."""
from pathlib import Path
import json, sys
from playwright.sync_api import sync_playwright
fixture_dir = Path(sys.argv[1]).resolve()
evidence = fixture_dir.parent
preview = evidence / 'previa'
preview.mkdir(parents=True, exist_ok=True)
results, errors, network = [], [], []
def passed(name):
    results.append(name)
    print('PASS', name, flush=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--disable-default-apps', '--host-resolver-rules=MAP * ~NOTFOUND'])
    context = browser.new_context(viewport={'width':1680,'height':1050}, offline=True, service_workers='block')
    def route(r):
        url = r.request.url
        if url.startswith('http://fixture.invalid/'):
            file = fixture_dir / url.split('http://fixture.invalid/')[1].split('?')[0]
            if file.name in ['index.html','fixture.js','fixture.css'] and file.is_file():
                return r.fulfill(body=file.read_bytes(), content_type={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[file.suffix])
        network.append(url)
        r.abort()
    context.route('**/*', route)
    page = context.new_page()
    page.on('pageerror', lambda err: errors.append(str(err)))
    def set_fixture(**over):
        page.evaluate('(o)=>setFixture(o)', over)
        page.wait_for_timeout(75)
    def kpi(): return page.locator('[data-glosa-acatada-kpi] [data-glosa-acatada-valor]').inner_text().strip()
    def fresh():
        page.goto('http://fixture.invalid/index.html')
        page.locator('[data-glosa-acatada-kpi]').wait_for()
        page.wait_for_timeout(75)
    def expand(tab='guia'):
        text = {'guia':'GUIA-FICTICIA-ORIENTACAO', 'item':'ITEM-FICTICIO-ORIENTACAO', 'motivo':'FICT-1701'}[tab]
        page.get_by_text(text, exact=True).click()
        page.locator('[data-detalhe-id]').first.wait_for()
    def row(id): return page.locator(f'[data-detalhe-id="{id}"]')
    def detail(id): return row(id).locator('[data-glosa-acatada-detalhe]')
    total = 'R$ 169,05'  # 123,45 + 45,60; aggregate is provided by synthetic server contract
    fresh()
    assert kpi() == total
    coverage = page.locator('[data-cobertura-glosa-acatada]').inner_text()
    for term in ['somente nos padrões legados reconhecidos pelo servidor', 'P1 Recurso ACATADO TOTAL', 'P2 Recurso acatado', 'origem textual confirmada', 'não conciliação bancária nem extrato', 'textos fora desses padrões', 'não há rateio', '2 item(ns) com pagamento informado']:
        assert term in coverage, term
    assert 'não é subtraído novamente' in page.inner_text('body')
    passed('cobertura_restrita_servidor_origem_textual_nao_bancaria')
    for tab, title in [('guia','Por Guia/Paciente'), ('item','Por Item'), ('motivo','Por Motivo de Glosa')]:
        if tab != 'guia':
            page.get_by_role('tab', name=title, exact=True).click()
            page.wait_for_timeout(75)
        group = page.locator('[data-glosa-acatada-grupo]')
        assert total in group.inner_text() and '2 item(ns) pago(s)' in group.inner_text()
        assert group.locator('[data-glosa-acatada-badge]').count() == 0
        expand(tab)
        assert page.locator('[data-detalhe-id]').count() == 10
        for id, value in [(11,'R$ 123,45'), (12,'R$ 45,60')]:
            assert detail(id).get_by_text(value, exact=True).count() == 1
            assert detail(id).locator('[data-glosa-acatada-badge]').inner_text() == 'Recurso acatado'
            assert detail(id).locator('[data-glosa-acatada-origem]').inner_text() == 'Recuperação informada na orientação'
            assert not any(term in detail(id).inner_text().lower() for term in ['comprovado','extrato','bancário','recebimento manual'])
        assert 'Pagamento parcial da glosa' in detail(12).inner_text()
        assert detail(11).locator('[data-glosa-acatada-data]').inner_text() == 'Data informada na orientação: 01/10/2026'
        assert detail(12).locator('[data-glosa-acatada-data]').count() == 0
        assert row(11).get_by_text('Não recorrer (Não)', exact=True).count() == 1
        assert row(11).get_by_text('Não recorrer', exact=True).count() == 1
        assert row(11).get_by_role('button', name='Voltar p/ recurso', exact=True).count() == 1
        assert row(12).get_by_role('button', name='Aceitar', exact=True).count() == 1
        assert row(11).locator('[data-valor-recurso-exibicao]').inner_text().strip() == 'R$ 0,00'
        assert row(12).locator('[data-valor-recurso-exibicao]').inner_text().strip() == 'R$ 123,45'
        assert 'Recurso ACATADO TOTAL' in row(11).locator('[data-decisao-registrada]').inner_text()
        assert 'Recurso acatado – R$ 45,60 recuperado.' in row(12).locator('[data-decisao-registrada]').inner_text()
        for id in [13,14,15,16,17,18]:
            assert detail(id).locator('[data-glosa-acatada-badge], [data-glosa-acatada-origem], [data-glosa-acatada-data]').count() == 0
        assert 'Sem comprovação' in detail(13).inner_text() and 'Sem comprovação' in detail(14).inner_text()
        assert 'Vínculo ambíguo' in detail(15).inner_text()
        assert 'Registro inválido' in detail(16).inner_text()
        assert 'Indisponível' in detail(17).inner_text()
        assert 'Sem comprovação' in detail(18).inner_text()
        for id in [19,20]:
            assert detail(id).get_by_text('R$ 0,00', exact=True).count() == 1
            assert 'Fontes conflitantes — fora do total' in detail(id).inner_text()
            assert detail(id).locator('[data-glosa-acatada-badge], [data-glosa-acatada-origem], [data-glosa-acatada-data]').count() == 0
            assert 'R$ 45,60' not in detail(id).inner_text() and 'R$ 123,45' not in detail(id).inner_text()
        assert '2 com fontes conflitantes — fora do total' in page.locator('[data-cobertura-glosa-acatada]').inner_text()
        assert kpi() == total
        passed('conflitos_zero_combinado_manual_excluido_'+tab)
        passed('orientacao_p1_p2_parcial_sem_pagamento_ambiguo_invalido_'+tab)
        if tab == 'guia':
            page.screenshot(path=str(preview/'desktop-orientacao-ficticia.png'), full_page=True)
            detail(11).screenshot(path=str(preview/'item-recurso-acatado-ficticio.png'))
            page.locator('[data-glosa-acatada-kpi]').screenshot(path=str(preview/'cabecalho-glosa-acatada-ficticio.png'))
            detail(19).screenshot(path=str(preview/'item-fontes-conflitantes-ficticio.png'))
    fresh(); expand()
    set_fixture(scenario='manual')
    assert detail(11).locator('[data-glosa-acatada-origem]').inner_text() == 'Recebimento manual registrado'
    assert 'Recuperação informada na orientação' not in detail(11).inner_text()
    assert detail(11).locator('[data-glosa-acatada-badge]').inner_text() == 'Recurso acatado'
    assert detail(11).locator('[data-glosa-acatada-data]').count() == 0
    passed('manual_origem_registrada')
    set_fixture(scenario='old')
    assert kpi() == total and page.locator('[data-glosa-acatada-badge]').count() == 2
    assert page.locator('[data-glosa-acatada-origem], [data-glosa-acatada-data]').count() == 0
    assert 'Pagamento informado pelo servidor' in detail(11).inner_text()
    assert 'com fontes conflitantes' not in page.locator('[data-cobertura-glosa-acatada]').inner_text()
    passed('fixtures_antigas_sem_origem_inventada')
    set_fixture(scenario='invalidDate')
    assert detail(11).locator('[data-glosa-acatada-data]').count() == 0
    assert detail(11).locator('[data-glosa-acatada-badge]').count() == 1
    passed('iso_textual_invalido_sem_fallback_aceite_pagamento')
    set_fixture(scenario='malformedConflict')
    assert 'Indisponível' in detail(19).inner_text()
    assert 'R$ 0,00' not in detail(19).inner_text()
    assert detail(19).locator('[data-glosa-acatada-badge]').count() == 0
    passed('conflito_malformado_nunca_zero_confirmado')
    set_fixture(scenario='onlyConflict')
    assert kpi() == 'R$ 0,00' and page.locator('[data-glosa-acatada-badge]').count() == 0
    assert page.locator('[data-detalhe-id]').count() == 2
    assert '2 com fontes conflitantes — fora do total' in page.locator('[data-cobertura-glosa-acatada]').inner_text()
    assert '0 item(ns) pago(s)' in page.locator('[data-glosa-acatada-grupo]').inner_text()
    passed('somente_conflitos_total_zero_manual_fora')
    set_fixture(scenario='malformedCounter')
    assert kpi() == 'Indisponível'
    assert 'item(ns) com pagamento informado' not in page.locator('[data-cobertura-glosa-acatada]').inner_text()
    assert '0 com fontes conflitantes' not in page.locator('[data-cobertura-glosa-acatada]').inner_text()
    passed('contador_conflito_malformado_invalida_resumo')
    set_fixture(scenario='missing')
    assert kpi() == 'Indisponível'
    assert page.locator('[data-glosa-acatada-badge], [data-glosa-acatada-origem], [data-glosa-acatada-data]').count() == 0
    assert 'Recurso ACATADO TOTAL' in row(11).inner_text()
    assert 'Indisponível' in detail(11).inner_text()
    passed('nota_sem_contrato_nao_inferida')
    set_fixture(scenario='zero')
    assert kpi() == 'R$ 0,00' and page.locator('[data-glosa-acatada-badge]').count() == 0
    passed('zero_confirmado_nao_indisponivel')
    fresh(); set_fixture(scenario='paged'); expand()
    assert kpi() == total
    group = page.locator('[data-glosa-acatada-grupo]')
    assert 'R$ 45,60' in group.inner_text() and '1 item(ns) pago(s)' in group.inner_text()
    assert page.locator('[data-glosa-acatada-badge]').count() == 1
    page.get_by_role('button', name='Próxima', exact=False).click()
    page.wait_for_timeout(75)
    assert kpi() == total
    passed('grupo_misto_e_header_integral_nao_somam_pagina')
    fresh(); expand()
    for state in ['fetching','loading','error','placeholder','absent']:
        set_fixture(detailState=state)
        assert page.locator('[data-detalhe-id], [data-glosa-acatada-origem], [data-glosa-acatada-badge]').count() == 0
        assert kpi() == total
        set_fixture(detailState='ready')
        assert page.locator('[data-glosa-acatada-badge]').count() == 2
        set_fixture(listState=state)
        assert kpi() == 'Indisponível' and page.locator('[data-glosa-acatada-grupo], [data-glosa-acatada-badge]').count() == 0
        set_fixture(listState='ready')
    passed('loading_refetch_erro_placeholder_sem_financeiro_stale')
    fresh(); expand()
    set_fixture(search='?hospital=7&convenio=8&decisaoAnalise=aceitar')
    expand()
    assert kpi() == total
    assert row(11).get_by_text('Não recorrer (Não)', exact=True).count() == 1
    assert row(11).get_by_role('button', name='Voltar p/ recurso', exact=True).count() == 0
    assert detail(11).locator('[data-glosa-acatada-badge]').count() == 1
    passed('conferencia_nao_recorrer_separada_financeiro_sem_acao')
    fresh()
    page.get_by_placeholder('Buscar guia, paciente, item...').fill('sem pagamento')
    page.wait_for_timeout(75); assert kpi() == 'R$ 0,00'
    page.get_by_placeholder('Buscar guia, paciente, item...').fill('')
    page.wait_for_timeout(75); assert kpi() == total
    page.get_by_role('combobox', name='Convênio do demonstrativo').click()
    page.get_by_role('option', name='Convênio fictício B (4)', exact=True).click()
    page.wait_for_timeout(75); assert kpi() == 'R$ 0,00'
    fresh()
    page.get_by_role('combobox', name='Competências', exact=True).click()
    page.get_by_text('2026-10 (8)', exact=True).click(); page.keyboard.press('Escape')
    page.wait_for_timeout(75); assert kpi() == 'R$ 45,60'
    fresh()
    page.get_by_role('combobox', name='Datas de pagamento', exact=True).click()
    page.get_by_text('01/10/2026 (8)', exact=True).click(); page.keyboard.press('Escape')
    page.wait_for_timeout(75); assert kpi() == 'R$ 123,45'
    passed('filtros_hospital_convenio_competencia_data_busca_preservados')
    for delayed in ['Details','List']:
        fresh(); set_fixture(realQueries=True, **{'delay'+delayed:True})
        if delayed == 'Details': expand_pending = page.get_by_text('GUIA-FICTICIA-ORIENTACAO', exact=True).click()
        page.wait_for_timeout(75)
        assert page.evaluate('fixture.pending.length') == 1
        set_fixture(hospital=9, delayList=False, delayDetails=False)
        page.locator('[data-glosa-acatada-kpi]').get_by_text('R$ 45,60', exact=True).wait_for()
        page.get_by_text('GUIA-NOVO-FICTICIO', exact=True).click()
        row(91).wait_for()
        page.evaluate('resolvePending()'); page.wait_for_timeout(75)
        assert kpi() == 'R$ 45,60' and row(11).count() == 0
        assert detail(91).locator('[data-glosa-acatada-origem]').inner_text() == 'Recebimento manual registrado'
        assert page.evaluate('fixture.commits.filter(c=>c.hospital===9).every(c=>!c.text.includes("GUIA-FICTICIA-ORIENTACAO")&&!c.text.includes("Recuperação informada na orientação"))')
        set_fixture(hospital=7)
        page.locator('[data-glosa-acatada-kpi]').get_by_text(total, exact=True).wait_for()
        assert 'GUIA-NOVO-FICTICIO' not in page.inner_text('body')
    passed('respostas_tardias_hospital_lista_detalhe_cache')
    fresh(); expand(); set_fixture(hospital=0)
    assert kpi() == 'Indisponível' and page.locator('[data-glosa-acatada-badge]').count() == 0
    set_fixture(hospital=7, search='?hospital=9&convenio=8&decisaoAnalise=aceitar')
    assert kpi() == 'Indisponível'
    passed('escopo_invalido_sem_total_ou_origem')
    fresh(); set_fixture(scenario='xml'); expand()
    assert page.locator('[data-detalhe-id]').count() == 2
    assert kpi() == total
    assert page.locator('[data-glosa-acatada-badge]').count() == 0
    for box in page.get_by_role('checkbox', name='Selecionar').all():
        assert box.is_disabled()
        box.evaluate('(el)=>{el.removeAttribute("disabled");el.click();}')
    page.evaluate('''() => {
      const p=fallbackProbe, rs=[{id:7101,fonte:'envio-informativo'}, {id:7102,fonte:'envio-informativo'}];
      p.toggleSelecionarItem(7101); p.toggleSelecionarTodosDetalhe(rs);
      p.handleGerarIA([7101,7102]);p.handleAceitarTodas(rs);p.handleVoltarParaRecursoEmLote(rs);
      p.handleReplicar({justificativa:'Fictícia',recebimentoIds:[7101,7102]});
      p.handleAplicarContrato(rs);p.handleAplicarContratoItem(rs[0]);
      p.handleSalvarJustificativa();p.handleSalvarValorRecurso();p.abrirModalAceiteAutomatico();p.confirmarAceiteAutomatico();
    }''')
    page.wait_for_timeout(75)
    assert page.evaluate('fallbackProbe.state.selected') == []
    assert page.locator('[data-detalhe-id] input, [data-detalhe-id] textarea').count() == 0
    passed('xml_nao_mutavel')
    fresh(); expand()
    page.set_viewport_size({'width':390,'height':844})
    page.screenshot(path=str(preview/'mobile-orientacao-ficticia.png'), full_page=True)
    assert page.locator('[data-glosa-acatada-kpi]').bounding_box()['width'] <= 390
    passed('previa_privada_desktop_mobile_dados_ficticios')
    assert page.evaluate('rawRowsUnchanged()') is True
    assert page.evaluate('fixture.calls.length') == 0
    assert errors == [], errors
    assert network == [], network
    passed('zero_mutations_erros_react_rede_externa_e_raw_preservado')
    browser.close()
(evidence/'dom-orientacao-results.json').write_text(json.dumps({'passed':len(results),'checks':results,'pageErrors':errors,'externalOrBackendRequests':network,'mutations':0,'mode':'Chromium offline, intercepted local files, synthetic hooks; no backend'},ensure_ascii=False,indent=2)+'\n')
print(f'RESULT GREEN: {len(results)} verificações DOM de orientação', flush=True)
