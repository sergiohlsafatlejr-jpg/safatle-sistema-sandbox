"""Regressão DOM offline; App/Panel/Wouter/NotFound reais, destino lazy probe.
Não inicia HTTP server, backend, banco, importação XML ou mutação. Recursos estáticos
são fulfilled por Playwright e toda outra requisição é abortada. Não relaxa
assertivas quando --root usa o baseline: as mesmas regressões devem falhar.
"""
from pathlib import Path
from urllib.parse import urlsplit, parse_qsl, quote
import argparse
import json
import traceback
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--dir', required=True)
parser.add_argument('--preview')
args = parser.parse_args()
output = Path(args.dir).resolve()
assert str(output).startswith('/home/ubuntu/private/ambulatorial-itens-404/') and output.name == 'dom'
manifest = json.loads((output / 'manifest.json').read_text())
origin = 'http://fixture.invalid'
factory_url = origin + '/fabrica-faturamento'
results = []
errors = []
blocked_requests = []
static_requests = []
snapshots = []
baseline_observation = {}
harness_failure = None

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=[
        '--no-sandbox', '--disable-background-networking', '--disable-component-update',
        '--disable-sync', '--no-first-run', '--disable-default-apps',
        '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-breakpad'])
    context = browser.new_context(viewport={'width': 1680, 'height': 1050}, offline=True, service_workers='block')

    def intercept(route):
        request = route.request
        parsed = urlsplit(request.url)
        same_origin = parsed.scheme == 'http' and parsed.netloc == 'fixture.invalid'
        if same_origin and request.method == 'GET':
            resource = parsed.path.lstrip('/')
            if resource in ['fixture.js', 'fixture.css']:
                file = output / resource
                static_requests.append(request.url)
                return route.fulfill(body=file.read_bytes(), content_type='text/javascript' if resource.endswith('.js') else 'text/css')
            if request.resource_type == 'document' and not parsed.path.startswith('/api'):
                static_requests.append(request.url)
                return route.fulfill(body=(output / 'index.html').read_bytes(), content_type='text/html')
        blocked_requests.append({'url': request.url, 'method': request.method, 'type': request.resource_type})
        return route.abort()

    context.route('**/*', intercept)
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(5000)

    def archive():
        if page.evaluate('typeof fixture !== "undefined"'):
            snapshots.append(page.evaluate('({mutations:fixture.mutations,blockedApis:fixture.blockedApis,queries:fixture.queries,authReads:fixture.authReads,selectionReads:fixture.selectionReads})'))

    def reset():
        archive()
        page.goto(factory_url)
        page.locator('[data-offline-factory]').wait_for()
        page.get_by_role('button', name='Itens', exact=True).first.wait_for()

    def row(name):
        return page.get_by_role('row').filter(has=page.get_by_text(name, exact=True))

    def click_row(name):
        button = row(name).get_by_role('button', name='Itens', exact=True)
        assert button.count() == 1, 'Botão Itens esperado na linha fictícia'
        assert button.is_enabled(), 'Itens válido não pode estar desabilitado'
        button.click()
        page.wait_for_function('location.pathname !== "/fabrica-faturamento"')

    def expected(g):
        params = {'numeroConta': g['numeroGuia'], 'estabelecimentoId': str(g['hospitalEstabelecimentoId']),
                  'sourceHospitalId': str(g['hospitalEstabelecimentoId']), 'origem': 'XML'}
        for source, dest in [('numeroLote', 'numeroLote'), ('competencia', 'competencia')]:
            if g.get(source) not in [None, '']:
                params[dest] = str(g[source])
        arquivo = g.get('arquivoXmlFinalId')
        if arquivo in [None, '']:
            arquivo = g.get('arquivoXmlFaturamentoId')
        if arquivo not in [None, '']:
            params['arquivoId'] = str(arquivo)
        return params

    def assert_destination(g):
        current = urlsplit(page.url)
        assert current.path == '/conta-convenio-detalhes', f'Rota canônica esperada, observada {current.path}'
        assert current.fragment == '', 'Caracteres especiais não podem escapar para fragmento'
        pairs = parse_qsl(current.query, keep_blank_values=True)
        assert len(pairs) == len(dict(pairs)), 'Parâmetros duplicados inesperados'
        assert 'fabricaContaId' not in dict(pairs) and 'resumoId' not in dict(pairs), 'IDs operacionais não são seletores XML e bloqueiam o aviso'
        assert dict(pairs) == expected(g), f'Parâmetros observados: {dict(pairs)!r}; esperados {expected(g)!r}'
        probe = page.locator('[data-destination="ContaConvenioDetalhes"]')
        probe.wait_for()
        assert page.get_by_role('heading', name='404', exact=True).count() == 0
        snapshot = json.loads(page.locator('[data-probe]').inner_text())
        assert snapshot['location'] == '/conta-convenio-detalhes'
        assert snapshot['params'] == expected(g)
        assert 'fabricaContaId' not in snapshot['params'] and 'resumoId' not in snapshot['params'], 'Probe não deve receber IDs operacionais'

    def check(name, action):
        try:
            reset()
            action()
            results.append({'name': name, 'passed': True, 'observedUrl': page.url})
            print('PASS', name, flush=True)
        except Exception as error:
            results.append({'name': name, 'passed': False, 'error': str(error), 'observedUrl': page.url})
            print('FAIL', name, str(error), flush=True)

    def routes_exist():
        for route_name in ['conta-convenio', 'conta-convenio-detalhes']:
            page.goto(origin + '/' + route_name + '?numeroConta=000-FICTICIA&estabelecimentoId=701&origem=XML')
            page.locator('[data-destination]').wait_for()
            assert page.get_by_role('heading', name='404', exact=True).count() == 0
        page.goto(origin + '/conta-convenio/GUIA-FICTICIA?estabelecimentoId=701&origem=XML')
        page.get_by_role('heading', name='404', exact=True).wait_for()
        assert page.get_by_role('heading', name='Page Not Found', exact=True).count() == 1
        assert page.locator('[data-destination]').count() == 0

    def special_characters():
        g = page.evaluate('fixture.rows[0]')
        click_row(g['nomePaciente'])
        baseline_observation.update({'clickedUrl': page.url, 'path': urlsplit(page.url).path,
                                     'realNotFoundRendered': page.get_by_role('heading', name='404', exact=True).count() == 1,
                                     'source': manifest['head']})
        (output / 'first-click-observation.json').write_text(json.dumps(baseline_observation, ensure_ascii=False, indent=2) + '\n')
        assert_destination(g)
        assert dict(parse_qsl(urlsplit(page.url).query))['numeroConta'].startswith('00007')
        assert '%26' in page.url and '%23' in page.url and '%2B' in page.url and '%2F' in page.url

    def second_hospital():
        guias = page.evaluate('fixture.rows')
        assert guias[0]['numeroGuia'] == guias[1]['numeroGuia']
        assert guias[0]['hospitalEstabelecimentoId'] != guias[1]['hospitalEstabelecimentoId']
        assert guias[0]['arquivoXmlFinalId'] != guias[1]['arquivoXmlFinalId']
        click_row(guias[1]['nomePaciente'])
        assert_destination(guias[1])
        params = dict(parse_qsl(urlsplit(page.url).query))
        assert params['estabelecimentoId'] == '702' and params['sourceHospitalId'] == '702'
        assert params['estabelecimentoId'] != '990', 'Hospital global não pode substituir linha'
        assert 'competencia' not in params, 'Não inventar competência ausente na linha'

    def after_update():
        page.get_by_role('button', name='Atualizar', exact=True).click()
        assert sorted(page.evaluate('fixture.refetches')) == ['listarContas', 'resumoLotesAmbulatoriais']
        page.evaluate('''setFixture({rows: [ {...initialRows[0], hospitalEstabelecimentoId:702,
          hospitalNome:"Hospital Fictício Horizonte", arquivoXmlFinalId:4199,
          contaConvenioResumoId:5199, numeroLote:"000-ATUAL / &+ç", competencia:"2026-08"} ]})''')
        row('Pessoa Fictícia Aurora').get_by_text('Lote #000-ATUAL / &+ç', exact=True).wait_for()
        g = page.evaluate('fixture.rows[0]')
        click_row(g['nomePaciente'])
        assert_destination(g)

    def absent_metadata():
        page.evaluate('''setFixture({rows:[{...initialRows[0], id:null, numeroLote:null,
          arquivoXmlFinalId:null, arquivoXmlFaturamentoId:null, contaConvenioResumoId:null,competencia:null}]})''')
        g = page.evaluate('fixture.rows[0]')
        click_row(g['nomePaciente'])
        assert_destination(g)
        assert set(dict(parse_qsl(urlsplit(page.url).query))) == {'numeroConta','estabelecimentoId','sourceHospitalId','origem'}

    def fallback():
        for update, wanted in [({'arquivoXmlFinalId': None}, 4401),
                               ({'arquivoXmlFinalId': ''}, 4401),
                               ({'arquivoXmlFinalId': 4101}, 4101)]:
            reset()
            page.evaluate('''update => setFixture({rows:[{...initialRows[0], ...update,
              arquivoXmlFaturamentoId:4401}]})''', update)
            g = page.evaluate('fixture.rows[0]')
            click_row(g['nomePaciente'])
            assert_destination(g)
            assert dict(parse_qsl(urlsplit(page.url).query))['arquivoId'] == str(wanted)
        reset()
        page.evaluate('''(() => { const row = {...initialRows[0], arquivoXmlFaturamentoId:4401};
          delete row.arquivoXmlFinalId; setFixture({rows:[row]}); })()''')
        g = page.evaluate('fixture.rows[0]')
        click_row(g['nomePaciente'])
        assert_destination(g)
        assert dict(parse_qsl(urlsplit(page.url).query))['arquivoId'] == '4401'

    def invalid_identity():
        invalid = [
            {'hospitalEstabelecimentoId': 0}, {'hospitalEstabelecimentoId': -701},
            {'hospitalEstabelecimentoId': '701e0'}, {'hospitalEstabelecimentoId': None},
            {'numeroGuia': '   '}, {'numeroGuia': None}, {'numeroGuia': ''},
            {'arquivoXmlFinalId': 0, 'arquivoXmlFaturamentoId': 4401},
            {'arquivoXmlFinalId': 'inválido', 'arquivoXmlFaturamentoId': 4401},
            {'arquivoXmlFinalId': None, 'arquivoXmlFaturamentoId': -4401},
        ]
        for values in invalid:
            page.evaluate('values => setFixture({rows:[{...initialRows[0], ...values}]})', values)
            button = row('Pessoa Fictícia Aurora').get_by_role('button', name='Itens', exact=True)
            assert button.count() == 1, f'Identidade inválida deve manter Itens desabilitado: {values!r}'
            assert button.is_disabled(), f'Fail-closed esperado para {values!r}'
            before = page.url
            # Native DOM click on disabled button cannot dispatch its React navigation.
            button.evaluate('(element) => element.click()')
            assert page.url == before == factory_url, f'Navegação indevida: {values!r}'
        assert page.evaluate('fixture.mutations.length') == 0

    def operational_ids_and_real_notice_condition():
        proof = json.loads((output / 'real-notice-condition.json').read_text())
        assert proof['extractedFromRealDestination'] and proof['staticContractVerified']
        observations = []
        for values in [{}, {'contaConvenioResumoId': 0}, {'id': 'inválido'},
                       {'contaConvenioResumoId': 0, 'id': 'inválido'}]:
            reset()
            page.evaluate('values => setFixture({rows:[{...initialRows[0], ...values}]})', values)
            g = page.evaluate('fixture.rows[0]')
            click_row(g['nomePaciente'])
            assert_destination(g)
            # Only evaluates the ACTUAL extracted JSX gate and ID initializers.
            # isLoading/items are synthetic inputs; this is NOT a mounted destination.
            observed = page.evaluate('''proof => {
              const snapshot = JSON.parse(document.querySelector('[data-probe]').textContent);
              const evaluateGate = new Function('params', 'isLoading', 'itensData',
                `const fabricaContaIdUrl = ${proof.initializers.fabricaContaIdUrl};
                 const resumoIdUrl = ${proof.initializers.resumoIdUrl};
                 return Boolean(${proof.condition});`);
              const params = new URLSearchParams(snapshot.search);
              const items = {items:[{synthetic:true}]};
              const suppressedByIds = {};
              for (const key of ['fabricaContaId','resumoId']) {
                const withId = new URLSearchParams(params);
                withId.set(key, key === 'fabricaContaId' ? '6101' : '5101');
                suppressedByIds[key] = evaluateGate(withId, false, items);
              }
              return {observedUrl:location.href, probeParams:snapshot.params,
                eligible:evaluateGate(params,false,items),
                loading:evaluateGate(params,true,items),
                empty:evaluateGate(params,false,{items:[]}), suppressedByIds};
            }''', proof)
            assert observed['eligible'] is True, 'URL XML válida deve preservar elegibilidade do gate real com itens carregados'
            assert observed['loading'] is False and observed['empty'] is False
            assert observed['suppressedByIds'] == {'fabricaContaId': False, 'resumoId': False}, 'Cada ID operacional suprime o gate real'
            observations.append({'sourceOperationalIds': values, **observed})
        (output / 'operational-ids-notice-observations.json').write_text(json.dumps(observations, ensure_ascii=False, indent=2) + '\n')

    def flags():
        pure = page.get_by_role('checkbox', name='Entrada XML puro (sem comparativos):', exact=False)
        fast = page.get_by_role('checkbox', name='Fast-Track:', exact=False)
        password = page.get_by_role('checkbox', name='Exigir senha de autorização em todas as guias SADT', exact=True)
        reading = page.get_by_role('combobox', name='Modo de leitura da listagem', exact=True)
        assert not pure.is_checked() and fast.is_checked() and not password.is_checked()
        assert reading.input_value() == 'xml_puro'
        password.check()
        pure.check()
        assert pure.is_checked() and fast.is_disabled() and not fast.is_checked()
        assert password.is_disabled() and not password.is_checked()
        assert reading.input_value() == 'xml_puro'
        assert page.evaluate('fixture.queries.filter(q=>q.name==="listarContas").at(-1).input.incluirComparativoContratual ?? null') is None
        reading.select_option('aviso_contratual')
        page.get_by_text('Aviso somente leitura, por guia e snapshot XML vigente;', exact=False).wait_for()
        assert page.locator('[aria-label="Aviso agregado XML x Contrato"]').count() == 2
        assert page.evaluate('fixture.queries.filter(q=>q.name==="listarContas").at(-1).input.incluirComparativoContratual') is True
        assert pure.is_checked() and fast.is_disabled() and password.is_disabled()
        assert page.get_by_text('Pendente — não validada', exact=True).count() == 2
        pure.uncheck()
        assert fast.is_enabled() and fast.is_checked() and password.is_enabled() and password.is_checked()
        assert reading.input_value() == 'aviso_contratual'
        reading.select_option('xml_puro')
        assert page.locator('[aria-label="Aviso agregado XML x Contrato"]').count() == 0
        assert page.evaluate('fixture.mutations.length') == 0

    def flags_url():
        page.get_by_role('checkbox', name='Entrada XML puro (sem comparativos):', exact=False).check()
        page.get_by_role('combobox', name='Modo de leitura da listagem', exact=True).select_option('aviso_contratual')
        g = page.evaluate('fixture.rows[0]')
        click_row(g['nomePaciente'])
        assert_destination(g)
        assert not any(key in dict(parse_qsl(urlsplit(page.url).query)) for key in ['incluirComparativoContratual', 'entradaPuraSemComparativos', 'enviarDiretoSeConforme'])

    def back():
        guias = page.evaluate('fixture.rows')
        click_row(guias[0]['nomePaciente'])
        assert_destination(guias[0])
        page.go_back()
        page.locator('[data-offline-factory]').wait_for()
        assert page.url == factory_url
        assert page.get_by_role('button', name='Itens', exact=True).count() == 2
        click_row(guias[1]['nomePaciente'])
        assert_destination(guias[1])
        page.go_back()
        page.locator('[data-offline-factory]').wait_for()
        assert page.url == factory_url

    def validity_update():
        page.evaluate('setFixture({rows:[{...initialRows[0], hospitalEstabelecimentoId:0}]})')
        button = row('Pessoa Fictícia Aurora').get_by_role('button', name='Itens', exact=True)
        assert button.count() == 1 and button.is_disabled()
        page.evaluate('setFixture({rows:[{...initialRows[0], hospitalEstabelecimentoId:702,arquivoXmlFinalId:4198}]})')
        assert button.is_enabled()
        g = page.evaluate('fixture.rows[0]')
        click_row(g['nomePaciente'])
        assert_destination(g)

    def safety():
        all_snapshots = snapshots + [page.evaluate('({mutations:fixture.mutations,blockedApis:fixture.blockedApis,authReads:fixture.authReads,selectionReads:fixture.selectionReads})')]
        assert sum(len(s['mutations']) for s in all_snapshots) == 0, 'Mutação disparada'
        assert sum(len(s['blockedApis']) for s in all_snapshots) == 0, 'Tentativa de API/rede'
        assert blocked_requests == [], blocked_requests
        assert errors == [], errors
        assert sum(s['authReads'] for s in all_snapshots) > 0
        assert sum(s['selectionReads'] for s in all_snapshots) > 0
        assert manifest['realWouter'] and manifest['realNotFound']
        inputs = json.loads((output / 'bundle-inputs.json').read_text())
        assert not any('/server/' in path for path in inputs)

    try:
        page.goto(factory_url)
        page.locator('[data-offline-factory]').wait_for()
        page.get_by_role('button', name='Itens', exact=True).first.wait_for()
        page.screenshot(path=str(output / 'itens-navegacao-ficticia.png'), full_page=True)
        actions = [
            ('rotas-existentes-e-notfound-real', routes_exist),
            ('clique-canonico-caracteres-e-zeros', special_characters),
            ('mesma-guia-segundo-hospital-xml', second_hospital),
            ('clique-apos-atualizar-linha', after_update),
            ('metadata-opcional-ausente', absent_metadata),
            ('fallback-xml-somente-final-ausente', fallback),
            ('identidade-invalida-fail-closed', invalid_identity),
            ('ids-operacionais-ignorados-e-gate-real-aviso', operational_ids_and_real_notice_condition),
            ('xml-puro-aviso-independentes', flags),
            ('flags-nao-contaminam-url', flags_url),
            ('browser-back-real', back),
            ('atualizacao-validade-sem-handler-stale', validity_update),
            ('zero-mutacao-backend-rede-erros', safety),
        ]
        for name, action in actions:
            check(name, action)
        archive()
        if args.preview:
            preview = Path(args.preview).resolve()
            assert str(preview) == '/home/ubuntu/reports/ambulatorial-itens-404/previa/itens-navegacao-ficticia.png'
            preview.parent.mkdir(parents=True, exist_ok=True)
            reset()
            page.screenshot(path=str(preview), full_page=True)
    except Exception as error:
        harness_failure = str(error)
        traceback.print_exc()
    finally:
        browser.close()

passed = sum(entry['passed'] for entry in results)
report = {
    'passed': passed, 'failed': len(results) - passed, 'total': len(results), 'cases': results,
    'harnessFailure': harness_failure, 'pageErrors': errors, 'blockedRequests': blocked_requests,
    'mutations': sum(len(s['mutations']) for s in snapshots),
    'apiAttempts': sum(len(s['blockedApis']) for s in snapshots),
    'staticInterceptedRequests': len(static_requests), 'browser': '/usr/bin/chromium',
    'mode': 'offline=True; service_workers=block; resources fulfilled from local files; no server',
    'source': manifest, 'firstClick': baseline_observation,
    'limitation': 'Clique/rota/parâmetros no App/Wouter/Panel reais; destino probe lazy, sem hooks de negócio/backend/tela inteira.',
}
(output / 'dom-results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(f'DOM Chromium: {passed}/{len(results)} passaram; falhas {len(results) - passed}.', flush=True)
raise SystemExit(0 if not harness_failure and passed == len(results) else 1)
