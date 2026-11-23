"""Página React real, APIs/hooks inteiramente sintéticos; sem servidor e rede bloqueada."""
from pathlib import Path
import json, sys
from playwright.sync_api import sync_playwright
preview = Path(sys.argv[1]).resolve()
results, errors, network = [], [], []
def passed(name):
    results.append(name)
    print('PASS', name, flush=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND'])
    context = browser.new_context(viewport={'width':1680,'height':1050}, offline=True, service_workers='block')
    def route(r):
        url = r.request.url
        if url.startswith('http://fixture.invalid/'):
            file = preview / url.split('http://fixture.invalid/')[1].split('?')[0]
            if file.name in ['index.html','fixture.js','fixture.css'] and file.is_file():
                return r.fulfill(body=file.read_bytes(), content_type={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[file.suffix])
        network.append(url)
        r.abort()
    context.route('**/*', route)
    page = context.new_page()
    page.on('pageerror', lambda err: errors.append(str(err)))
    def set_fixture(**over):
        page.evaluate('(o) => setFixture(o)', over)
        page.wait_for_timeout(75)
    def kpi():
        return page.locator('[data-glosa-acatada-kpi] [data-glosa-acatada-valor]').inner_text().strip()
    def fresh():
        page.goto('http://fixture.invalid/index.html')
        page.locator('[data-glosa-acatada-kpi]').wait_for()
        page.wait_for_timeout(75)
    def expand(tab='guia'):
        if tab == 'guia': page.get_by_text('GUIA-SINTETICA', exact=True).click()
        elif tab == 'item': page.get_by_text('ITEM-SINTETICO', exact=True).click()
        else: page.get_by_text('1701', exact=True).click()
        page.locator('[data-detalhe-id]').first.wait_for()
    def detail(id): return page.locator(f'[data-detalhe-id="{id}"] [data-glosa-acatada-detalhe]')
    fresh()
    assert kpi() == 'R$ 1.234,56'
    assert page.locator('[data-glosa-acatada-kpi]').get_by_text('Pagamento ao hospital', exact=True).count() == 1
    assert page.locator('[data-saldo-classificacao]').inner_text() == 'R$ 4000,00'
    assert page.get_by_text('Rec. Recebido', exact=True).count() == 0
    passed('cifra_decimal_real_substitui_placeholder_sem_subtrair_pagamento_duas_vezes')
    assert 'saldo de caixa' in page.inner_text('body') and 'não é subtraído novamente' in page.inner_text('body')
    coverage = page.locator('[data-cobertura-glosa-acatada]').inner_text()
    for term in ['direto e único','mesmo hospital','vínculos ambíguos','não há rateio','Decisão, deferimento','4 sem comprovação','1 com vínculo ambíguo','1 inválido']:
        assert term in coverage, term
    passed('saldo_classificacao_e_cobertura_com_exclusoes_e_sem_rateio_explicitos')
    for tab, title in [('guia','Por Guia/Paciente'),('item','Por Item'),('motivo','Por Motivo de Glosa')]:
        if tab != 'guia':
            page.get_by_role('tab', name=title, exact=True).click()
            page.wait_for_timeout(75)
        group = page.locator('[data-glosa-acatada-grupo]')
        assert group.count() == 1 and 'R$ 1.234,56' in group.inner_text() and '2 item(ns) pago(s)' in group.inner_text()
        expand(tab)
        assert page.locator('[data-detalhe-id]').count() == 8
        assert detail(11).get_by_text('R$ 1.000,00', exact=True).count() == 1
        assert detail(11).locator('[data-glosa-acatada-badge]').count() == 1
        assert detail(12).get_by_text('R$ 234,56', exact=True).count() == 1
        assert 'Pagamento parcial da glosa' in detail(12).inner_text()
        assert page.locator('[data-glosa-acatada-badge]').count() == 2
        for id in [13,14,15,16,17,18]: assert detail(id).locator('[data-glosa-acatada-badge]').count() == 0
        assert 'Sem comprovação' in detail(13).inner_text() and 'Sem comprovação' in detail(14).inner_text()
        assert 'Sem comprovação' in detail(15).inner_text() and 'Vínculo ambíguo' in detail(16).inner_text()
        assert 'Registro inválido' in detail(17).inner_text() and 'Indisponível' in detail(18).inner_text()
        accepted = page.locator('[data-detalhe-id="13"]')
        assert accepted.get_by_text('Não recorrer (Não)', exact=True).count() == 1
        assert accepted.get_by_text('Não recorrer', exact=True).count() == 1
        assert accepted.locator('[data-valor-recurso-exibicao]').inner_text().strip() == 'R$ 0,00'
        assert 'Defesa sintética preservada' in accepted.inner_text()
        assert page.evaluate('fixture.calls.length') == 0
        passed('pago_parcial_nao_deferido_texto_ambiguo_invalido_e_dado_ausente_'+tab)
        if tab == 'guia':
            page.screenshot(path=str(preview.parent/'desktop-pagamento-sintetico.png'), full_page=True)
            page.locator('[data-glosa-acatada-kpi]').screenshot(path=str(preview.parent/'cartao-glosa-acatada-sintetico.png'))
    passed('nenhuma_mutation_por_render_pagamento_nas_tres_abas')
    # Só o cache do MESMO input permanece visível; não autoriza decisão financeira.
    set_fixture(detailState='fetching')
    assert page.locator('[data-glosa-acatada-badge]').count() == 2
    assert page.locator('[data-detalhe-id]').count() == 8
    assert kpi() == 'R$ 1.234,56'
    assert 'Atualizando' in page.inner_text('body')
    boxes = page.get_by_role('checkbox', name='Selecionar')
    assert boxes.count() == 9
    for box in boxes.all(): assert box.is_disabled()
    for name in ['Aceitar', 'Voltar p/ recurso', 'Aceitar filtradas', 'Gerar IA', 'Replicar filtradas']:
        for button in page.get_by_role('button', name=name, exact=True).all():
            assert button.is_disabled()
    row = page.locator('[data-detalhe-id="14"]')
    row.locator('[data-valor-recurso-exibicao]').click()
    row.get_by_text('Defesa sintética preservada', exact=True).click()
    assert row.locator('input,textarea').count() == 0
    assert page.evaluate('fixture.calls.length') == 0
    set_fixture(detailState='ready')
    passed('detalhe_fetching_mesmo_input_visivel_atualizando_sem_acoes_ou_mutations')
    for state in ['error','loading','placeholder','absent']:
        set_fixture(detailState=state)
        assert page.locator('[data-glosa-acatada-badge]').count() == 0
        assert page.locator('[data-detalhe-id]').count() == 0
        assert kpi() == 'R$ 1.234,56'
        set_fixture(detailState='ready')
        assert page.locator('[data-glosa-acatada-badge]').count() == 2
        passed('detalhe_'+state+'_sem_fatos_stale')
    set_fixture(listState='fetching')
    assert kpi() == 'R$ 1.234,56'
    assert page.locator('[data-glosa-acatada-grupo]').count() == 1
    assert page.locator('[data-glosa-acatada-badge]').count() == 2
    assert page.locator('[data-detalhe-id]').count() == 8
    assert 'Atualizando o recorte' in page.inner_text('body')
    for box in page.get_by_role('checkbox', name='Selecionar').all(): assert box.is_disabled()
    for name in ['Aceitar', 'Voltar p/ recurso', 'Aceitar filtradas', 'Gerar IA', 'Replicar filtradas']:
        for button in page.get_by_role('button', name=name, exact=True).all(): assert button.is_disabled()
    assert page.evaluate('fixture.calls.length') == 0
    set_fixture(listState='ready')
    passed('lista_fetching_mesmo_input_visivel_atualizando_sem_acoes_ou_mutations')
    for state in ['error','loading','placeholder','absent']:
        set_fixture(listState=state)
        assert kpi() == 'Indisponível'
        assert page.locator('[data-glosa-acatada-grupo]').count() == 0
        assert page.locator('[data-glosa-acatada-badge]').count() == 0
        if state == 'error': assert 'pagamentos anteriores não são exibidos' in page.get_by_role('alert').inner_text()
        set_fixture(listState='ready')
        passed('lista_'+state+'_sem_total_ou_detalhe_stale')
    fresh()
    set_fixture(scenario='zero')
    assert kpi() == 'R$ 0,00'
    assert '0 item(ns) pago(s)' in page.locator('[data-glosa-acatada-grupo]').inner_text()
    passed('zero_contrato_confirmado_nao_indisponivel')
    set_fixture(scenario='missing')
    assert kpi() == 'Indisponível'
    assert page.locator('[data-glosa-acatada-grupo]').inner_text() == 'Indisponível'
    expand()
    assert page.locator('[data-glosa-acatada-badge]').count() == 0
    passed('contrato_ausente_nao_simula_zero_nem_aceite_pago')
    fresh()
    expand()
    set_fixture(hospital=9, listState='placeholder', detailState='placeholder')
    assert kpi() == 'Indisponível'
    assert 'GUIA-SINTETICA' not in page.inner_text('body')
    assert page.locator('[data-detalhe-id]').count() == 0
    set_fixture(listState='fetching')
    assert kpi() == 'Indisponível'
    set_fixture(listState='error')
    assert kpi() == 'Indisponível'
    set_fixture(listState='ready', detailState='ready')
    assert kpi() == 'R$ 77,01'
    assert 'GUIA-SINTETICA' not in page.inner_text('body')
    page.get_by_text('GUIA-NOVO-ESCOPO', exact=True).click()
    page.locator('[data-detalhe-id="91"]').wait_for()
    assert page.locator('[data-glosa-acatada-badge]').count() == 1
    passed('troca_hospital_cache_refetch_erro_e_novo_recebimento_sem_vazamento')
    set_fixture(hospital=0)
    assert kpi() == 'Indisponível' and page.locator('[data-glosa-acatada-badge]').count() == 0
    passed('hospital_zero_bloqueia_pagamentos_e_detalhes')
    set_fixture(hospital=7, search='?hospital=9&convenio=8&decisaoAnalise=aceitar')
    assert kpi() == 'Indisponível' and page.locator('[data-glosa-acatada-grupo]').count() == 0
    passed('uri_hospital_invalido_nao_mostra_total')
    fresh()
    page.get_by_placeholder('Buscar guia, paciente, item...').fill('sem pagamento')
    page.wait_for_timeout(75)
    assert kpi() == 'R$ 0,00'
    page.get_by_placeholder('Buscar guia, paciente, item...').fill('')
    page.wait_for_timeout(75)
    assert kpi() == 'R$ 1.234,56'
    passed('busca_novo_recorte_cifra_atual_sem_acumulo')
    page.get_by_role('combobox', name='Convênio do demonstrativo').click()
    page.get_by_role('option', name='Convênio fictício B (4)', exact=True).click()
    page.wait_for_timeout(75)
    assert kpi() == 'R$ 0,00'
    passed('convenio_delimita_total_vigente')
    fresh()
    page.get_by_role('combobox', name='Competências', exact=True).click()
    page.get_by_text('2026-10 (8)', exact=True).click()
    page.keyboard.press('Escape')
    page.wait_for_timeout(75)
    assert kpi() == 'R$ 234,56'
    passed('competencia_delimita_total_vigente')
    fresh()
    page.get_by_role('combobox', name='Datas de pagamento', exact=True).click()
    page.get_by_text('01/10/2026 (8)', exact=True).click()
    page.keyboard.press('Escape')
    page.wait_for_timeout(75)
    assert kpi() == 'R$ 1.000,00'
    passed('data_delimita_total_vigente_sem_inferir_pagamento_por_data')
    fresh()
    page.get_by_role('button', name='Filtrar Aceite', exact=True).click()
    page.wait_for_timeout(75)
    assert kpi() == 'R$ 1.234,56'
    assert page.evaluate('fixture.queries.filter(q=>q[0]==="itensGlosadosDemonstrativo").at(-1)[1].decisao') == 'aceita'
    assert page.evaluate('fixture.calls.length') == 0
    passed('filtro_aceite_preserva_codigo_e_total_sem_mudar_pagamento')
    set_fixture(search='?hospital=7&convenio=8&decisaoAnalise=aceitar')
    expand()
    assert page.get_by_text('Conferência somente leitura — decisão registrada.', exact=True).count() == 1
    assert page.locator('[data-glosa-acatada-badge]').count() == 2
    assert page.get_by_role('button', name='Filtrar Aceite', exact=True).is_disabled()
    for button in page.get_by_role('button', name='Aceitar filtradas').all(): assert button.is_disabled()
    assert page.evaluate('fixture.calls.length') == 0
    passed('decisao_leitura_separada_de_pagamento_sem_mutation')
    fresh()
    set_fixture(realQueries=True, delayDetails=True)
    page.get_by_text('GUIA-SINTETICA', exact=True).click()
    page.wait_for_timeout(75)
    assert page.evaluate('fixture.pending.length') == 1
    assert page.locator('[data-detalhe-id]').count() == 0
    set_fixture(hospital=9, delayDetails=False)
    page.locator('[data-glosa-acatada-kpi]').get_by_text('R$ 77,01', exact=True).wait_for()
    assert kpi() == 'R$ 77,01'
    page.get_by_text('GUIA-NOVO-ESCOPO', exact=True).click()
    page.locator('[data-detalhe-id="91"]').wait_for()
    page.evaluate('resolvePending()')
    page.wait_for_timeout(75)
    assert page.locator('[data-detalhe-id="11"]').count() == 0
    assert page.locator('[data-detalhe-id="91"]').count() == 1
    assert page.locator('[data-glosa-acatada-badge]').count() == 1
    assert page.evaluate('fixture.commits.filter(c=>c.hospital===9).every(c=>!c.text.includes("Pagamento integral comprovado"))') is True
    passed('react_query_real_resposta_detalhe_hospital_antigo_nao_contamina_novo')
    fresh()
    set_fixture(realQueries=True, delayList=True)
    assert kpi() == 'Indisponível' and page.evaluate('fixture.pending.length') == 1
    set_fixture(hospital=9, delayList=False)
    page.locator('[data-glosa-acatada-kpi]').get_by_text('R$ 77,01', exact=True).wait_for()
    assert kpi() == 'R$ 77,01'
    page.evaluate('resolvePending()')
    page.wait_for_timeout(75)
    assert kpi() == 'R$ 77,01'
    assert 'GUIA-SINTETICA' not in page.inner_text('body')
    assert page.evaluate('fixture.commits.filter(c=>c.hospital===9).every(c=>!c.text.includes("R$ 1.234,56"))') is True
    passed('react_query_real_resposta_lista_hospital_antigo_nao_contamina_novo')
    set_fixture(hospital=7)
    page.locator('[data-glosa-acatada-kpi]').get_by_text('R$ 1.234,56', exact=True).wait_for()
    assert kpi() == 'R$ 1.234,56'
    assert 'GUIA-NOVO-ESCOPO' not in page.inner_text('body')
    passed('react_query_cache_da_chave_correta_sem_cache_do_hospital_anterior')
    fresh()
    expand()
    page.set_viewport_size({'width':390,'height':844})
    page.screenshot(path=str(preview.parent/'mobile-pagamento-sintetico.png'), full_page=True)
    assert page.locator('[data-glosa-acatada-kpi]').bounding_box()['width'] <= 390
    passed('preview_mobile_e_desktop_dados_sinteticos_sem_colagem')
    aviso_xml = 'Itens informativos do XML; decisões são do resumo da guia'
    page.set_viewport_size({'width':1680,'height':1050})
    for scenario in ['fallback', 'fallback-source', 'fallback-readonly', 'fallback-aceito']:
        for tab, title in [('guia','Por Guia/Paciente'),('item','Por Item'),('motivo','Por Motivo de Glosa')]:
            fresh()
            set_fixture(scenario=scenario)
            if tab != 'guia':
                page.get_by_role('tab', name=title, exact=True).click()
                page.wait_for_timeout(75)
            expand(tab)
            assert page.locator('[data-detalhe-id]').count() == 2
            assert page.locator('[data-detalhe-id]').evaluate_all('(rs)=>rs.map(r=>r.dataset.detalheId)') == ['7101','7102']
            assert page.get_by_text(aviso_xml, exact=True).count() == 1
            assert kpi() == 'R$ 1.234,56'  # resumo original; XML não muda o total
            state = page.evaluate('fallbackProbe.state')
            assert all(state[k] for k in ['detalheAtivoInformativo','acoesGuiaBloqueadas','acoesItemBloqueadas','acoesMotivoBloqueadas'])
            boxes = page.get_by_role('checkbox', name='Selecionar')
            assert boxes.count() == 3  # dois itens e selecionar todos, nenhum ativo
            for box in boxes.all():
                assert box.is_disabled()
                box.evaluate('(el)=>{el.removeAttribute("disabled");el.click();}')
            for id, amount in [(7101,'R$ 10,00'), (7102,'R$ 20,00')]:
                row = page.locator(f'[data-detalhe-id="{id}"]')
                row.locator('[data-valor-recurso-exibicao]').click()
                row.get_by_text('Defesa sintética preservada', exact=True).click()
                assert row.locator('input,textarea').count() == 0
                assert row.get_by_role('button', name='Aceitar', exact=True).count() == 0
                assert row.get_by_role('button', name='Voltar p/ recurso').count() == 0
                assert row.locator('[data-glosa-acatada-badge]').count() == 0
                assert 'Sem comprovação' in row.locator('[data-glosa-acatada-detalhe]').inner_text()
                if scenario != 'fallback-aceito': assert row.locator('[data-valor-recurso-exibicao]').inner_text() == amount
            # Invoca onClick React real ignorando disabled do DOM para provar handlerguard.
            for button in page.get_by_role('button', name='Gerar IA').all() + page.get_by_role('button', name='Aceitar filtradas').all() + page.get_by_role('button', name='Voltar p/ recurso').all() + page.get_by_role('button', name='Replicar filtradas').all():
                assert button.is_disabled()
                button.evaluate('(el)=>{const p=el[Object.keys(el).find(k=>k.startsWith("__reactProps$"))];p.onClick?.({stopPropagation(){}});}')
            page.evaluate('''() => {
              const p=fallbackProbe, rs=[{id:7101,fonte:'envio-informativo'}, {id:7102,fonte:'envio-informativo'}];
              p.toggleSelecionarItem(7101); p.toggleSelecionarItem(7102); p.toggleSelecionarTodosDetalhe(rs);
              p.handleGerarIA([7101,7102]); p.handleAceitarTodas(rs); p.handleVoltarParaRecursoEmLote(rs);
              p.handleReplicar({justificativa:'Defesa sintética',recebimentoIds:[7101,7102]});
              p.handleAplicarContrato(rs); p.handleAplicarContratoItem(rs[0]);
              p.handleSalvarJustificativa(); p.handleSalvarValorRecurso();
              p.abrirModalAceiteAutomatico(); p.confirmarAceiteAutomatico();
            }''')
            page.wait_for_timeout(75)
            state = page.evaluate('fallbackProbe.state')
            assert state['selected'] == [] and state['selectedVisible'] == 0 and state['selectedIds'] == []
            assert state['editingJustificativa'] is None and state['editingValorRecurso'] is None
            assert state['aceiteAutoModalOpen'] is False
            assert page.evaluate('fixture.calls.length') == 0
            assert page.evaluate('(msg)=>fixture.toasts.some(t=>t[0]==="warning"&&t[1]===msg)', aviso_xml)
            passed('fallback_dois_xml_clicks_e_handlers_bloqueados_'+scenario+'_'+tab)
            if scenario == 'fallback' and tab == 'guia':
                page.screenshot(path=str(preview.parent/'fallback-xml-somente-leitura.png'), full_page=True)
    fresh()
    expand()
    # Captura callbacks individuais de demo reais ANTES de o detalhe virar XML.
    page.evaluate('''() => {
      window.retainedIndividual=[];
      const keep=(el,key)=>{const p=el[Object.keys(el).find(k=>k.startsWith('__reactProps$'))];if(p[key])retainedIndividual.push(p[key]);};
      const r=document.querySelector('[data-detalhe-id="14"]'), a=document.querySelector('[data-detalhe-id="13"]');
      keep(r.querySelector('button:not([role="checkbox"])'),'onClick');
      keep(a.querySelector('button:not([role="checkbox"])'),'onClick');
      keep(r.querySelector('[data-valor-recurso-exibicao] span'),'onClick');
      keep(r.querySelector(':scope > td:last-child span'),'onClick');
    }''')
    assert page.evaluate('retainedIndividual.length') == 4
    # Abre ambos editores sem blur (blur em demo seria uma escrita legítima).
    page.evaluate('''() => {
      window.originalFocus=HTMLElement.prototype.focus;
      HTMLElement.prototype.focus=function(){}; // impede autofocus gerar blur legítimo em demo
      const r=document.querySelector('[data-detalhe-id="14"]');
      for(const el of [r.querySelector('[data-valor-recurso-exibicao] span'),r.querySelector(':scope > td:last-child span')])
        el[Object.keys(el).find(k=>k.startsWith('__reactProps$'))].onClick({stopPropagation(){}});
    }''')
    page.wait_for_timeout(75)
    assert page.locator('[data-detalhe-id="14"] input').count() == 2
    assert page.evaluate('fixture.calls') == []
    page.evaluate('''() => {
      for(const el of document.querySelectorAll('[data-detalhe-id="14"] input')) {
        const p=el[Object.keys(el).find(k=>k.startsWith('__reactProps$'))];
        retainedIndividual.push(p.onBlur,p.onKeyDown);
      }
      fallbackProbe.toggleSelecionarItem(14);
    }''')
    page.wait_for_timeout(75)
    assert page.evaluate('fallbackProbe.state.selectedVisible') == 1
    page.evaluate('fallbackProbe.abrirModalAceiteAutomatico()')
    page.wait_for_timeout(75)
    page.evaluate('window.retainedCore={...fallbackProbe}')
    set_fixture(scenario='fallback')
    assert page.evaluate('fixture.calls') == []
    page.evaluate('''() => {
      HTMLElement.prototype.focus=originalFocus;
      const event={stopPropagation(){},preventDefault(){},key:'Enter',nativeEvent:{isComposing:false},target:document.body,currentTarget:document.body};
      retainedIndividual.forEach(f=>f(event));
      const rs=[{id:14,fonte:'demo'}], p=retainedCore;
      p.handleSalvarJustificativa();p.handleSalvarValorRecurso();
      p.toggleSelecionarItem(14);p.toggleSelecionarTodosDetalhe(rs);
      p.handleGerarIA([14]);p.handleAceitarTodas(rs);p.handleVoltarParaRecursoEmLote(rs);
      p.handleReplicar({justificativa:'Defesa sintética',recebimentoIds:[14]});
      p.handleAplicarContrato(rs);p.handleAplicarContratoItem(rs[0]);
      p.abrirModalAceiteAutomatico();p.confirmarAceiteAutomatico();
      fallbackProbe.handleSalvarJustificativa();fallbackProbe.handleSalvarValorRecurso();fallbackProbe.confirmarAceiteAutomatico();
    }''')
    page.wait_for_timeout(75)
    assert page.locator('[data-detalhe-id] input').count() == 0
    assert page.get_by_role('dialog').count() == 0
    assert page.evaluate('fallbackProbe.state.selectedVisible') == 0
    assert page.evaluate('fallbackProbe.state.selectedIds') == []
    assert page.evaluate('fixture.calls.length') == 0
    passed('fallback_handlers_demo_retidos_individuais_blur_enter_lote_ia_e_modal_nao_mutam')
    assert page.evaluate('rawRowsUnchanged()') is True
    assert page.evaluate('fixture.calls.length') == 0
    assert errors == [], errors
    assert network == [], network
    passed('raw_flags_valores_preservados_zero_mutations_erros_react_e_rede_externa')
    browser.close()
(preview.parent/'dom-results.json').write_text(json.dumps({'passed':len(results),'checks':results,'pageErrors':errors,'externalOrBackendRequests':network,'mutations':0,'mode':'Chromium offline intercepted local files; no server/backend'},ensure_ascii=False,indent=2)+'\n')
print(f'RESULT GREEN: {len(results)} verificações DOM', flush=True)
