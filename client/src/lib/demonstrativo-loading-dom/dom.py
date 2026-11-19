"""Chromium offline com página/providers/tRPC/TanStack reais; nenhum servidor/API/banco."""
from pathlib import Path
import json, sys
from playwright.sync_api import sync_playwright
fixture = Path(sys.argv[1]).resolve()
evidence = fixture.parent
errors, network, results = [], [], []
LIST = 'faturamentoUnificado.itensGlosadosDemonstrativo'
OPT = 'faturamentoUnificado.competenciasDemonstrativo'
baseline = '--baseline' in sys.argv
def passed(name):
    results.append(name)
    print('PASS', name, flush=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND'])
    context = browser.new_context(viewport={'width':1440,'height':1000}, offline=True, service_workers='block')
    def route(r):
        if r.request.url.startswith('http://fixture.invalid/'):
            file = fixture / r.request.url.split('http://fixture.invalid/')[1].split('?')[0]
            if file.name in ['index.html','fixture.js'] and file.is_file():
                return r.fulfill(body=file.read_bytes(), content_type='text/html' if file.suffix == '.html' else 'text/javascript')
        network.append(r.request.url)
        r.abort()
    context.route('**/*', route)
    page = context.new_page()
    page.on('pageerror', lambda err: errors.append(str(err)))
    def fresh(boot=None):
        page.goto('about:blank')
        page.add_init_script('window.fixtureBoot = '+json.dumps({**(boot or {}), 'baseline':baseline})+';')
        page.goto('http://fixture.invalid/index.html')
        page.wait_for_function('typeof states === "function"')
        page.wait_for_timeout(60)
    def state(path=LIST):
        return page.evaluate('(path)=>states().find(q=>q.key[0].join(".")===path && q.key[1].input.estabelecimentoId===Number(document.querySelector("[data-hospital]").textContent))', path)
    def has_guide(hospital):
        return page.get_by_text(f'GUIA-FICTICIA-{hospital}', exact=True).count() == 1
    def ready(hospital=7):
        page.get_by_text(f'GUIA-FICTICIA-{hospital}', exact=True).wait_for()
    fresh({'hold':OPT})
    page.wait_for_function('(path)=>fixture.operations.some(op=>op.path===path && op.settled)', arg=LIST)
    if baseline:
        assert not has_guide(7)
        assert page.get_by_text('Carregando...', exact=True).count() == 1
        assert page.locator('[data-glosa-acatada-valor]').inner_text() == 'Indisponível'
        assert state()['status'] == 'pending' and state()['fetchStatus'] == 'fetching'
        assert any(LIST in batch and OPT in batch for batch in page.evaluate('fixture.requests'))
        page.screenshot(path=str(evidence/'baseline-loading-batch.png'), full_page=True)
        passed('baseline_lista_concluida_bloqueada_por_opcoes_batch_reproduz_captura')
    else:
        ready()
        assert state()['status'] == 'success'
        assert page.locator('[data-glosa-acatada-valor]').inner_text() == 'R$ 12,34'
        assert state(OPT)['status'] == 'pending' and state(OPT)['fetchStatus'] == 'fetching'
        assert all(not (LIST in batch and OPT in batch) for batch in page.evaluate('fixture.requests'))
        page.screenshot(path=str(evidence/'fixed-lista-opcoes-pendentes.png'), full_page=True)
        passed('corrigido_lista_kpi_disponiveis_sem_esperar_opcoes_pendentes')
    page.evaluate('(path)=>release(path)', OPT)
    ready()
    assert page.get_by_text('Carregando...', exact=True).count() == 0
    assert page.locator('[data-glosa-acatada-valor]').inner_text() == 'R$ 12,34'
    passed('pending_resposta_real_exibe_itens_sem_loop_referencias')
    # Refetch não mostra cache financeiro antigo durante o transporte pendente.
    page.evaluate('(path)=>{hold(path);refresh()}', LIST)
    page.wait_for_function('(path)=>states().some(q=>q.key[0].join(".")===path && q.fetchStatus==="fetching")', arg=LIST)
    assert not has_guide(7)
    assert page.locator('[data-glosa-acatada-valor]').inner_text() == 'Indisponível'
    passed('refetch_bloqueia_cache_antigo_com_query_real')
    page.evaluate('(path)=>release(path)', LIST)
    ready()
    # Falha transitória: retry real, não flags fixas.
    page.evaluate('(path)=>{hold(path);fail(path,1);refresh()}', LIST)
    page.wait_for_function('(path)=>fixture.operations.some(op=>op.path===path&&!op.settled)', arg=LIST)
    page.evaluate('(path)=>release(path)', LIST)
    ready()
    assert state()['status'] == 'success'
    passed('falha_transitoria_retry_real_recupera_itens')
    # Erro definitivo e recuperação explícita pelo refetch usado pela página.
    page.evaluate('(path)=>{fail(path,2);refresh()}', LIST)
    page.get_by_role('alert').filter(has_text='Não foi possível carregar o recorte atual').wait_for()
    assert not has_guide(7)
    assert page.locator('[data-glosa-acatada-valor]').inner_text() == 'Indisponível'
    assert page.get_by_text('Carregando...', exact=True).count() == 0
    passed('falha_final_sai_loading_bloqueia_cache_e_nao_finge_lista_vazia_sucesso')
    if baseline:
        page.evaluate('refresh()')
    else:
        page.get_by_role('button', name='Tentar carregar novamente', exact=True).click()
    ready()
    passed('refetch_apos_falha_final_recupera' if baseline else 'botao_real_retry_apos_falha_final_recupera')
    # ID virtual zero não dispara a lista nem reproduz o loading da captura.
    before = page.evaluate('(path)=>fixture.operations.filter(op=>op.path===path).length', LIST)
    page.evaluate('changeHospital(0)')
    page.wait_for_timeout(80)
    assert not has_guide(7)
    assert page.get_by_text('Carregando...', exact=True).count() == 0
    assert page.evaluate('(path)=>fixture.operations.filter(op=>op.path===path).length', LIST) == before
    assert any(q['status']=='pending' and q['fetchStatus']=='idle' for q in page.evaluate('states()') if q['key'][0]==LIST.split('.'))
    passed('todos_id_zero_disabled_idle_nao_e_carregando')
    page.evaluate('changeHospital(7)')
    ready()
    # A tardia da origem não pode tornar hospital9 exibível enquanto destino pende.
    page.evaluate('(path)=>{hold(path);refresh()}', LIST)
    page.wait_for_function('(path)=>fixture.operations.some(op=>op.path===path&&!op.settled)', arg=LIST)
    page.evaluate('changeHospital(9)')
    page.wait_for_function('(path)=>fixture.operations.some(op=>op.path===path&&op.input.estabelecimentoId===9&&!op.settled)', arg=LIST)
    page.evaluate('(path)=>fixture.operations.filter(op=>op.path===path&&op.input.estabelecimentoId===7&&!op.settled).forEach(op=>op.resolve())', LIST)
    page.wait_for_timeout(60)
    assert not has_guide(7) and not has_guide(9)
    assert page.locator('[data-glosa-acatada-valor]').inner_text() == 'Indisponível'
    page.evaluate('(path)=>release(path)', LIST)
    ready(9)
    assert not has_guide(7)
    passed('hospital_trocado_resposta_tardia_nao_mostra_origem')
    assert page.evaluate('fixture.mutations') == []
    assert errors == [], errors
    assert network == [], network
    (evidence/'states-final.json').write_text(json.dumps(page.evaluate('states()'),ensure_ascii=False,indent=2))
    (evidence/'requests.json').write_text(json.dumps(page.evaluate('fixture.requests'),ensure_ascii=False,indent=2))
    (evidence/'dom-results.json').write_text(json.dumps({'results':results,'errors':errors,'externalNetwork':network,'mutations':[]},ensure_ascii=False,indent=2))
    passed('zero_mutacoes_erros_react_rede_externa')
    browser.close()
print('RESULT GREEN', flush=True)
