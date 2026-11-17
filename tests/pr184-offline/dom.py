"""DOM real da página React; URLs atendidas de arquivos locais, demais abortadas.
Executar sob env -i com DATABASE_URL vazio e NODE_OPTIONS network-guard.
Nenhum servidor HTTP/backend/banco é iniciado.
"""
from pathlib import Path
import json, sys
from playwright.sync_api import sync_playwright
preview = Path(sys.argv[1]).resolve()
results = []
errors = []
network = []
def passed(name):
    results.append(name)
    print('PASS', name, flush=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND'])
    context = browser.new_context(viewport={ 'width': 1680, 'height': 1050 }, offline=True, service_workers='block')
    def route(r):
        url = r.request.url
        if url.startswith('http://fixture.invalid/'):
            file = preview / url.split('http://fixture.invalid/')[1].split('?')[0]
            if file.name in ['index.html','fixture.js','fixture.css'] and file.is_file():
                kind = {'.html':'text/html','.js':'text/javascript','.css':'text/css'}[file.suffix]
                return r.fulfill(body=file.read_bytes(), content_type=kind)
        network.append(url)
        r.abort()
    context.route('**/*', route)
    page = context.new_page()
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto('http://fixture.invalid/index.html')
    page.wait_for_timeout(200)
    print('Initial React errors:', errors, 'blocked requests:', network, flush=True)
    if errors:
        raise RuntimeError('Fixture failed: ' + repr(errors))
    page.get_by_text('GUIA-FICTICIA', exact=True).click()
    page.get_by_text('Comparativo contratual', exact=True).wait_for()
    assert page.locator('[data-detalhe-id]').count() == 5
    assert page.get_by_role('columnheader', name='Contratado', exact=True).count() == 1
    assert page.get_by_role('button', name='Fundamentar R$ 50,00', exact=True).count() == 2
    passed('colunas históricas, badge e ações apenas nas duas origens elegíveis')
    accepted = page.locator('[data-detalhe-id="13"] [data-valor-recurso-exibicao]')
    assert accepted.inner_text().strip() == 'R$ 0,00'
    assert page.locator('[data-detalhe-id="13"]').get_by_role('button', name='Fundamentar R$ 50,00').count() == 0
    passed('aceita pela decisão preserva potencial zero, sem recuperação contratual')
    page.screenshot(path=str(preview.parent/'preview-desktop.png'), full_page=True)
    bulk = page.get_by_role('button', name='Aplicar fundamentação contratual (2)', exact=True)
    bulk.click()
    call = page.evaluate('fixture.calls.at(-1)')
    assert call[0] == 'aplicarSugestaoContratualDemonstrativo'
    assert call[1]['recebimentoIds'] == [11,12] and call[1]['estabelecimentoId'] == 7 and call[1]['guia'] == 'GUIA-FICTICIA'
    assert call[1]['sobrescreverJustificativa'] is False
    assert call[1]['decisao'] == 'todos'
    assert bulk.is_disabled()
    passed('um clique envia somente IDs visíveis e recorte, sem valor/preço/decisão do cliente')
    page.evaluate('finishMutation()')
    page.wait_for_timeout(50)
    assert page.evaluate('fixture.refetches') == 4
    passed('sucesso corrente atualiza quatro consultas sem criar/enviar recurso')
    manual = page.locator('[data-detalhe-id="12"]').get_by_role('button', name='Fundamentar R$ 50,00')
    page.once('dialog', lambda d: d.dismiss())
    old = page.evaluate('fixture.calls.length')
    manual.click()
    assert page.evaluate('fixture.calls.length') == old
    page.once('dialog', lambda d: d.accept())
    manual.click()
    assert page.evaluate('fixture.calls.at(-1)[1].sobrescreverJustificativa') is True
    assert page.evaluate('fixture.calls.at(-1)[1].recebimentoIds') == [12]
    page.evaluate('finishMutation()')
    passed('justificativa manual preservada sem confirmação; substituição explícita por item')
    page.evaluate('setFixture({fetching:true})')
    page.get_by_text('Carregando detalhes...', exact=True).wait_for()
    assert page.get_by_role('button', name='Fundamentar R$ 50,00').count() == 0
    page.evaluate('setFixture({fetching:false,error:true})')
    page.get_by_role('alert').filter(has_text='Não foi possível carregar').wait_for()
    page.evaluate('setFixture({error:false})')
    passed('refetch e erro retiram comparativo e ações stale do DOM')
    page.get_by_role('checkbox', name='Selecionar item FICT-11', exact=True).click()
    one = page.get_by_role('button', name='Aplicar fundamentação contratual (1)', exact=True)
    one.click()
    assert page.evaluate('fixture.calls.at(-1)[1].recebimentoIds') == [11]
    page.evaluate('finishMutation()')
    passed('seleção contratual respeita somente o item marcado')
    page.get_by_role('button', name='Aplicar fundamentação contratual (2)', exact=True).click()
    before = page.evaluate('({toasts:fixture.toasts.length,refetches:fixture.refetches})')
    page.evaluate('setFixture({hospital:9})')
    page.wait_for_timeout(75)
    assert page.get_by_role('button', name='Fundamentar R$ 50,00').count() == 0
    page.evaluate('finishMutation()')
    page.wait_for_timeout(50)
    after = page.evaluate('({toasts:fixture.toasts.length,refetches:fixture.refetches})')
    assert before == after
    passed('troca hospital descarta sucesso antigo sem toast/refetch nem ação stale')
    page.evaluate('setFixture({hospital:7})')
    page.wait_for_timeout(50)
    page.get_by_text('GUIA-FICTICIA', exact=True).click()
    page.get_by_role('button', name='Aplicar fundamentação contratual (2)', exact=True).click()
    before = page.evaluate('({toasts:fixture.toasts.length,refetches:fixture.refetches})')
    page.get_by_text('GUIA-FICTICIA', exact=True).first.click()
    page.get_by_text('GUIA-FICTICIA', exact=True).first.click()
    page.evaluate('finishMutation(true)')
    page.wait_for_timeout(50)
    assert before == page.evaluate('({toasts:fixture.toasts.length,refetches:fixture.refetches})')
    passed('fechar/reabrir mesmo detalhe descarta erro de geração antiga')
    page.evaluate('setFixture({search:"?hospital=7&convenio=8&decisaoAnalise=aceitar"})')
    page.wait_for_timeout(75)
    page.get_by_text('GUIA-FICTICIA', exact=True).click()
    page.wait_for_timeout(50)
    buttons = page.get_by_role('button', name='Fundamentar R$ 50,00')
    assert buttons.count() == 2 and all(buttons.nth(i).is_disabled() for i in range(2))
    assert page.get_by_role('button', name='Aplicar fundamentação contratual (2)', exact=True).is_disabled()
    passed('modo conferência #195/#196 bloqueia botões individuais e lote contratual')
    page.evaluate('setFixture({search:""})')
    page.wait_for_timeout(75)
    page.get_by_text('GUIA-FICTICIA', exact=True).click()
    page.set_viewport_size({'width':390,'height':844})
    page.screenshot(path=str(preview.parent/'preview-mobile.png'), full_page=True)
    passed('prévia fictícia mobile e desktop privadas geradas')
    assert errors == [], errors
    assert network == [], network
    passed('zero erros React, zero requisições externas/backend; Chromium offline interceptado')
    browser.close()
(preview.parent/'dom-results.json').write_text(json.dumps({'passed':len(results),'checks':results,'pageErrors':len(errors),'externalOrBackendRequests':len(network),'mode':'offline intercepted static fixture; no server'},ensure_ascii=False,indent=2)+'\n')
print(f'DOM: {len(results)} checks passed', flush=True)
