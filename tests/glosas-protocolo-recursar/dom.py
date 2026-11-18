"""Página React REAL, mocks tRPC e artefatos locais: nenhum backend/rede/banco."""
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
    page.set_default_timeout(10000)
    page.on('pageerror', lambda err: errors.append(str(err)))
    def wait(): page.wait_for_timeout(90)
    def set_fixture(**over):
        page.evaluate('(o)=>setFixture(o)', over); wait()
    def fresh():
        page.goto('http://fixture.invalid/index.html'); page.locator('[data-glosa-acatada-kpi]').wait_for(); wait()
        assert page.evaluate('fixture.fixtureVersion') == 'dom-final-repair-v2'
    def expand(tab='guia'):
        name = {'guia':'GUIA-SINTETICA','item':'ITEM-SINTETICO','motivo':'FICT-1701'}[tab]
        page.get_by_text(name, exact=True).click(); page.locator('[data-detalhe-id]').first.wait_for(); wait()
    def state(): return page.evaluate('recursarProbe.state')
    def select_all(): page.get_by_role('checkbox', name='Selecionar todos os itens visíveis', exact=True).click(); wait()
    def button(): return page.get_by_role('button', name='Recursar marcados (1)', exact=True)
    def confirm(): button().click(); page.get_by_role('dialog').wait_for(); page.get_by_role('button', name='Confirmar recursar', exact=True).click(); wait()
    def resolve(): page.evaluate('resolveMutation()'); wait()
    def calls(): return page.evaluate('fixture.calls')
    def kpi(): return page.locator('[data-glosa-acatada-valor]').inner_text().strip()
    def convenio(name):
        page.get_by_role('combobox', name='Convênio do demonstrativo').click()
        page.get_by_role('option', name=name, exact=True).click(); wait()
    def invalidations_origin(request):
        actual = page.evaluate('fixture.invalidations')
        expected_names = ['itensGlosadosDemonstrativo', 'itensGlosadosDetalheGuiaDemonstrativo', 'itensGlosadosDetalhePorItemDemonstrativo', 'itensGlosadosDetalhePorMotivoDemonstrativo']
        scope = {'estabelecimentoId': request['estabelecimentoId']}
        if request.get('convenioId') is not None: scope['convenioId'] = request['convenioId']
        assert len(actual) == 4 and sorted(x[0] for x in actual) == sorted(expected_names), actual
        assert all(x[1] == scope for x in actual), (actual, scope)
        return actual
    for tab, title in [('guia','Por Guia/Paciente'),('item','Por Item'),('motivo','Por Motivo de Glosa')]:
        fresh()
        protocol = page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True)
        assert protocol.get_attribute('maxlength') == '50'
        protocol.fill(' 000123 '); wait()
        assert protocol.input_value() == ' 000123 '
        if tab != 'guia': page.get_by_role('tab', name=title, exact=True).click(); wait()
        expand(tab); select_all()
        assert state()['selectedIds'] == [11,12,13,14,15,16] and state()['recursaveis'] == [11]
        assert button().is_enabled() and len(calls()) == 0
        button().click()
        dialog = page.get_by_role('dialog')
        assert 'Não é estorno de pagamento.' in dialog.inner_text()
        assert '5 item(ns) marcado(s) excluído(s)' in dialog.inner_text()
        assert 'não cria recurso nem envia ao portal' in dialog.inner_text()
        assert len(calls()) == 0
        if tab == 'guia':
            dialog.screenshot(path=str(preview/'confirmacao-sintetica.png'))
            page.screenshot(path=str(preview/'desktop-sintetico.png'), full_page=True)
        page.get_by_role('button', name='Confirmar recursar', exact=True).click(); wait()
        assert len(calls()) == 1
        request = calls()[0][1]
        assert request['protocolo'] == ' 000123 ' and request['recebimentoIds'] == [11]
        assert request['estabelecimentoId'] == 7
        assert request[{'guia':'guia','item':'item','motivo':'codigoGlosa'}[tab]] == {'guia':'GUIA-SINTETICA','item':'ITEM-SINTETICO','motivo':'FICT-1701'}[tab]
        page.evaluate('recursarProbe.confirmarRecursar()'); wait()
        assert len(calls()) == 1
        resolve()
        assert page.evaluate('fixture.toasts') == [['success','1 item(ns) retornado(s) para A recursar.']]
        assert kpi() == 'R$ 45,60' and page.evaluate('rawRowsUnchanged()')
        assert state()['selectedIds'] == []
        assert 'Recurso acatado – R$ 45,60 recuperado.' in page.locator('[data-detalhe-id="12"]').inner_text()
        enabled_queries = page.evaluate('fixture.queries.filter(x=>x[2].enabled!==false && (x[0]==="itensGlosadosDemonstrativo" || x[0].startsWith("itensGlosadosDetalhe")))')
        assert all(q[1].get('protocolo') == ' 000123 ' for q in enabled_queries if 'protocolo' in q[1])
        assert any(q[1].get('protocolo') == ' 000123 ' for q in enabled_queries)
        passed('confirmacao_selecao_mista_pago_excluido_protocolo_exato_'+tab)
    fresh()
    page.get_by_role('button', name='Próxima', exact=False).click(); wait()
    assert state()['page'] == 2
    page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True).fill('000123'); wait()
    assert state()['page'] == 1
    expand(); select_all()
    page.evaluate('()=>{ window.oldConfirm=recursarProbe.confirmarRecursar; window.oldOpen=recursarProbe.abrirConfirmacaoRecursar;; }')
    assert state()['recursaveis'] == [11], state()
    button().click(); page.get_by_role('button', name='Cancelar', exact=True).click()
    page.get_by_role('button', name='Limpar filtro Protocolo', exact=True).click(); wait()
    page.evaluate('oldConfirm(); oldOpen()'); wait()
    assert not calls() and not page.get_by_role('dialog').count() and state()['selectedIds'] == []
    assert page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True).input_value() == ''
    passed('protocolo_limpar_pagreset_fecha_detalhe_selecao_closure')
    fresh(); page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True).fill('000123'); wait()
    page.get_by_role('button', name='Exportar Planilha Recurso (Excel)', exact=True).click(); wait()
    assert calls()[0][0] == 'exportarPlanilhaRecursoDemonstrativo' and calls()[0][1]['protocolo'] == '000123'
    passed('exportacao_encaminha_protocolo_estruturado')
    for outcome in ['zero','error']:
        fresh(); expand(); select_all(); set_fixture(outcome=outcome); confirm(); resolve()
        toasts = page.evaluate('fixture.toasts')
        assert all(t[0] != 'success' for t in toasts)
        assert len(calls()) == 1 and not page.get_by_role('dialog').count() and state()['selectedIds'] == []
        if outcome == 'zero': assert any('Nenhum item foi alterado' in t[1] for t in toasts)
        else:
            assert any('resultado pode ser incerto' in t[1] for t in toasts)
            assert 'SYNTHETIC_PRIVATE_SQL_SECRET' not in json.dumps(toasts)
        assert kpi() == 'R$ 45,60' and page.evaluate('rawRowsUnchanged()')
        passed(outcome+'_sem_verde_sem_retry_dados_preservados')
    for kind in ['hospital','convenio','protocolo','uri','aba','competencia','data','busca','decisao']:
        fresh(); expand(); select_all(); confirm()
        page.evaluate('()=>{ window.oldConfirm=recursarProbe.confirmarRecursar; fixture.toasts=[];fixture.refetches=[]; }')
        if kind == 'hospital': set_fixture(hospital=9)
        elif kind == 'protocolo': page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True).fill('000124'); wait()
        elif kind == 'uri': set_fixture(search='?hospital=7&convenio=8&decisaoAnalise=aceitar')
        elif kind == 'aba': page.get_by_role('tab', name='Por Item', exact=True).click(); wait()
        elif kind == 'convenio':
            page.get_by_role('combobox', name='Convênio do demonstrativo').click(); page.get_by_role('option', name='Convênio fictício B (4)', exact=True).click(); wait()
        elif kind == 'competencia':
            page.get_by_role('combobox', name='Competências', exact=True).click(); page.get_by_text('2026-10 (6)', exact=True).click(); page.keyboard.press('Escape'); wait()
        elif kind == 'data':
            page.get_by_role('combobox', name='Datas de pagamento', exact=True).click(); page.get_by_text('01/10/2026 (6)', exact=True).click(); page.keyboard.press('Escape'); wait()
        elif kind == 'busca': page.get_by_placeholder('Buscar guia, paciente, item...').fill('SINTETICO'); wait()
        else: page.get_by_role('button', name='Filtrar Aceite', exact=True).click(); wait()
        resolve(); page.evaluate('oldConfirm()'); wait()
        assert len(calls()) == 1 and not page.evaluate('fixture.toasts') and not page.evaluate('fixture.refetches')
        assert state()['selectedIds'] == [] and not page.get_by_role('dialog').count()
        invalidations_origin(calls()[0][1])
        passed('resposta_tardia_descartada_'+kind)
    for outcome in ['success','error']:
        for destination in ['hospital','convenio']:
            fresh(); convenio('Convênio fictício A (6)')
            expand(); select_all(); set_fixture(outcome=outcome); confirm()
            request = calls()[0][1]
            assert request['estabelecimentoId'] == 7 and request['convenioId'] == 8
            if destination == 'hospital': set_fixture(hospital=9)
            convenio('Convênio fictício B (4)')
            page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True).fill('000987'); wait()
            page.get_by_role('button', name='Próxima', exact=False).click(); wait(); expand()
            current = state()
            destination_queries = page.evaluate('fixture.queries.filter(x=>x[0]==="itensGlosadosDemonstrativo" && x[2].enabled!==false).slice(-1)')
            assert destination_queries[0][1]['convenioId'] == 9
            assert destination_queries[0][1]['estabelecimentoId'] == (9 if destination == 'hospital' else 7)
            assert current['page'] == 2 and page.locator('[data-detalhe-id]').count() == 6
            page.evaluate('()=>{ fixture.toasts=[]; fixture.refetches=[]; }')
            resolve()
            invalidations_origin(request)
            assert len(calls()) == 1 and not page.evaluate('fixture.toasts') and not page.evaluate('fixture.refetches')
            assert not page.get_by_role('dialog').count()
            assert state()['scopeKey'] == current['scopeKey'] and state()['page'] == current['page']
            assert state()['selectedIds'] == current['selectedIds']
            assert page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True).input_value() == '000987'
            assert page.locator('[data-detalhe-id]').count() == 6 and kpi() == 'R$ 45,60'
            assert page.evaluate('rawRowsUnchanged()')
            passed('conclusao_tardia_'+outcome+'_invalida_4_caches_so_origem_preserva_destino_'+destination)
        for return_phase in ['antes_conclusao','apos_conclusao']:
            fresh(); convenio('Convênio fictício A (6)'); expand(); select_all(); set_fixture(outcome=outcome)
            button().click(); page.get_by_role('dialog').wait_for()
            page.evaluate('()=>{window.oldConfirm=recursarProbe.confirmarRecursar;window.oldOpen=recursarProbe.abrirConfirmacaoRecursar;}')
            page.get_by_role('button', name='Confirmar recursar', exact=True).click(); wait()
            request = calls()[0][1]
            set_fixture(hospital=9)
            if return_phase == 'antes_conclusao':
                set_fixture(hospital=7); convenio('Convênio fictício A (6)'); expand()
                page.evaluate('oldConfirm();oldOpen();recursarProbe.toggleSelecionarItem(11);recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
                assert len(calls()) == 1 and not page.get_by_role('dialog').count()
            resolve()
            invalidated = invalidations_origin(request)
            assert not page.evaluate('fixture.toasts') and not page.evaluate('fixture.refetches')
            # Mantém dados antigos na fixture, mas assinala a releitura por procedure/escopo.
            # Só o cache invalidado da origem entra em fetching; nunca o hospital destino.
            set_fixture(cacheFetching=invalidated)
            if return_phase == 'apos_conclusao':
                assert kpi() == 'R$ 45,60'
                set_fixture(hospital=7); convenio('Convênio fictício A (6)')
            page.evaluate('oldConfirm();oldOpen();recursarProbe.toggleSelecionarItem(11);recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
            assert len(calls()) == 1 and not page.get_by_role('dialog').count()
            assert not state()['recursarHabilitado'] and state()['selectedIds'] == []
            assert page.locator('[data-detalhe-id]').count() == 0
            assert 'Atualizando o recorte' in page.inner_text('body') and kpi() != 'R$ 45,60'
            assert page.evaluate('rawRowsUnchanged()')
            # A leitura concluída entrega uma nova versão elegível ao contrato real,
            # não libera handlers antigos nem reenvia automaticamente o lote.
            set_fixture(cacheFetching=[], scenario='revalidated')
            if not page.locator('[data-detalhe-id]').count(): expand()
            select_all()
            assert state()['selectedIds'] == [11,12,13,14,15,16] and state()['recursaveis'] == []
            page.evaluate('oldConfirm();oldOpen();recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
            assert len(calls()) == 1 and not page.get_by_role('dialog').count()
            assert not state()['recursarHabilitado'] and page.evaluate('rawRowsUnchanged()')
            passed('a_b_a_'+outcome+'_'+return_phase+'_cache_antigo_bloqueado_ate_releitura')
    for tab, title in [('guia','Por Guia/Paciente'),('item','Por Item'),('motivo','Por Motivo de Glosa')]:
        fresh(); set_fixture(scenario='resourceStatuses')
        if tab != 'guia': page.get_by_role('tab', name=title, exact=True).click(); wait()
        expand(tab)
        for blocked_id in [22,23,24,25]:
            page.evaluate('(id)=>recursarProbe.toggleSelecionarItem(id)', blocked_id); wait()
            assert state()['recursaveis'] == [] and not state()['recursarHabilitado']
            page.evaluate('recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
            assert not calls() and not page.get_by_role('dialog').count()
            page.evaluate('(id)=>recursarProbe.toggleSelecionarItem(id)', blocked_id); wait()
        select_all()
        assert state()['selectedIds'] == [21,22,23,24,25] and state()['recursaveis'] == [21]
        assert button().is_enabled()
        button().click(); page.get_by_role('dialog').wait_for()
        assert '4 item(ns) marcado(s) excluído(s)' in page.get_by_role('dialog').inner_text()
        page.get_by_role('button', name='Confirmar recursar', exact=True).click(); wait()
        assert len(calls()) == 1 and calls()[0][1]['recebimentoIds'] == [21]
        resolve()
        assert page.evaluate('fixture.toasts') == [['success','1 item(ns) retornado(s) para A recursar.']]
        assert kpi() == 'R$ 45,60' and page.evaluate('rawRowsUnchanged()')
        passed('recurso_criado_sem_id_elegivel_vinculado_enviado_bloqueado_'+tab)
    fresh(); expand(); select_all(); button().click()
    page.evaluate('()=>{ window.oldConfirm=recursarProbe.confirmarRecursar; }')
    page.keyboard.press('Escape')
    page.get_by_role('textbox', name='Protocolo do demonstrativo', exact=True).fill('000125'); wait()
    expand(); select_all(); page.evaluate('oldConfirm()'); wait()
    assert not calls() and not page.get_by_role('dialog').count()
    passed('scope_change_entre_confirmar_e_envio')
    fresh(); expand(); select_all(); button().click(); page.keyboard.press('Escape')
    page.evaluate('()=>{ window.oldConfirm=recursarProbe.confirmarRecursar; window.oldOpen=recursarProbe.abrirConfirmacaoRecursar; }')
    set_fixture(scenario='invisible')
    page.evaluate('oldConfirm();oldOpen()'); wait()
    assert 11 not in state()['selectedIds'] and not calls() and not page.get_by_role('dialog').count()
    passed('descarta_selecao_invisivel')
    for target in ['listState','detailState']:
        for bad in ['loading','fetching','error','placeholder','absent']:
            fresh(); expand(); select_all(); button().click(); page.keyboard.press('Escape')
            page.evaluate('()=>{ window.oldConfirm=recursarProbe.confirmarRecursar;window.oldOpen=recursarProbe.abrirConfirmacaoRecursar; }')
            set_fixture(**{target:bad}); page.evaluate('oldConfirm();oldOpen()'); wait()
            assert not calls() and not page.get_by_role('dialog').count() and not state()['recursarHabilitado']
            set_fixture(**{target:'ready'}); page.evaluate('oldConfirm();oldOpen()'); wait()
            assert not calls() and state()['selectedIds'] == []
        passed(target+'_bloqueia_loading_error_placeholder_geracao')
    fresh(); set_fixture(scenario='overflow'); expand()
    select_all()
    assert not page.get_by_role('button', name='Recursar marcados (501)', exact=True).is_enabled()
    assert 'até 500 itens' in page.inner_text('body')
    page.evaluate('recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
    assert not calls() and not state()['recursarHabilitado']
    passed('limite_500_nao_trunca_lote')
    fresh(); set_fixture(scenario='invalidIds'); expand(); select_all()
    assert state()['selectedIds'] == [11,12,13,14,15,16]
    for invalid in ['ZERO','NEGATIVO','FRACIONARIO']:
        assert not page.get_by_role('checkbox', name='Selecionar item '+invalid, exact=True).is_enabled()
    passed('somente_ids_reais_positivos_inteiros')
    fresh(); expand(); select_all(); button().click()
    page.evaluate('()=>{window.oldConfirm=recursarProbe.confirmarRecursar;window.oldOpen=recursarProbe.abrirConfirmacaoRecursar;}')
    set_fixture(legacyPending=True)
    assert not page.get_by_role('dialog').count()
    set_fixture(legacyPending=False)
    page.evaluate('oldConfirm();oldOpen()'); wait()
    assert not calls() and not page.get_by_role('dialog').count()
    passed('confirmacao_revogada_pending_nao_revive')
    fresh(); expand(); select_all(); set_fixture(legacyPending=True)
    assert not button().is_enabled()
    page.evaluate('recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
    assert not calls() and not page.get_by_role('dialog').count()
    passed('pending_legacy_bloqueia_novo_botao')
    fresh(); set_fixture(search='?hospital=7&convenio=8&decisaoAnalise=aceitar'); expand()
    assert 'Conferência somente leitura' in page.inner_text('body')
    assert not page.get_by_role('checkbox', name='Selecionar todos os itens visíveis', exact=True).is_enabled()
    page.evaluate('recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
    assert not calls()
    page.get_by_role('button', name='Voltar ao modo operacional (habilitar edição)', exact=True).click(); wait()
    assert not page.get_by_role('dialog').count() and not calls()
    passed('conferencia_read_only_aviso_transicao_explicita')
    fresh(); set_fixture(scenario='xml'); expand()
    assert 'Itens informativos do XML' in page.inner_text('body')
    assert not page.get_by_role('checkbox', name='Selecionar todos os itens visíveis', exact=True).is_enabled()
    page.evaluate('recursarProbe.toggleSelecionarItem(11);recursarProbe.abrirConfirmacaoRecursar();recursarProbe.confirmarRecursar()'); wait()
    assert not calls() and state()['selectedIds'] == []
    passed('fallback_xml_somente_leitura_sem_mutacao')
    assert not errors, errors
    assert not network, network
    assert page.evaluate('rawRowsUnchanged()')
    passed('zero_erros_react_rede_externa_preserva_recebimento_orientacao')
    (evidence/'dom-results.json').write_text(json.dumps({'passed':results,'errors':errors,'network':network,'syntheticOnly':True},ensure_ascii=False,indent=2)+'\n')
    browser.close()
print('RESULT GREEN', flush=True)
