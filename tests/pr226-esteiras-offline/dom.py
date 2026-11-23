"""App/Wouter/Layout/páginas/Panel/TV reais. DTOs tRPC/auth/contexto fictícios.
Sem servidor ou conexão: Playwright offline, todos os recursos interceptados locais.
Mutações são callbacks em memória do harness, não transporte/backend/banco.
"""
from pathlib import Path
from urllib.parse import urlsplit, parse_qsl
import argparse, json, traceback
from playwright.sync_api import sync_playwright
parser=argparse.ArgumentParser();parser.add_argument('--dir', required=True);parser.add_argument('--preview', required=True);args=parser.parse_args()
out=Path(args.dir).resolve();assert str(out).startswith('/home/ubuntu/private/pr226-corretiva-20261123/frontend/') and out.name=='dom'
preview=Path(args.preview).resolve();assert str(preview).startswith('/home/ubuntu/reports/pr226-corretiva-20261123/frontend/')
origin='https://fixture.invalid';results=[];errors=[];blocked=[];static=[];snapshots=[];failure=None
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND','--disable-breakpad'])
 context=browser.new_context(viewport={'width':1680,'height':1050},offline=True,service_workers='block')
 def intercept(route):
  request=route.request;parsed=urlsplit(request.url)
  if parsed.netloc=='fixture.invalid' and request.method=='GET':
   name=parsed.path.lstrip('/')
   if name in ['fixture.js','fixture.css']:
    static.append(request.url);return route.fulfill(body=(out/name).read_bytes(),content_type='text/javascript' if name.endswith('.js') else 'text/css')
   if request.resource_type=='document':
    static.append(request.url);return route.fulfill(body=(out/'index.html').read_bytes(),content_type='text/html')
  if request.resource_type=='image':
   # Layout real contém logo externo. Substituição local explícita; não baixa imagem.
   static.append({'syntheticImageReplacement':request.url});return route.fulfill(body='<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#1e3a8a"/></svg>',content_type='image/svg+xml')
  blocked.append({'url':request.url,'method':request.method});route.abort()
 context.route('**/*',intercept);page=context.new_page();page.set_default_timeout(6000);page.on('pageerror',lambda e:errors.append(str(e)))
 def archive():
  if page.evaluate('typeof fixture!=="undefined"'): snapshots.append(page.evaluate('({queries:fixture.queries,mutations:fixture.mutations,apiAttempts:fixture.apiAttempts})'))
 def goto(path='/fabrica-faturamento'):
  archive();page.goto(origin+path);page.wait_for_function('typeof fixture!=="undefined"');page.locator('[data-sidebar=menu-button]').first.wait_for()
 def row(name):return page.get_by_role('row').filter(has=page.get_by_text(name,exact=True))
 def lastquery(name):return page.evaluate('name=>fixture.queries.filter(q=>q.name===name&&q.enabled).at(-1)',name)
 def check(name,action):
  try:goto();action();results.append({'name':name,'passed':True,'url':page.url});print('PASS',name,flush=True)
  except Exception as e:results.append({'name':name,'passed':False,'error':str(e),'url':page.url});print('FAIL',name,str(e),flush=True);(out/(name+'.html')).write_text(page.content())
 def hospital_scope():
  page.get_by_role('heading',name='Esteira de Faturamento Hospitalar',exact=True).wait_for()
  assert row('Pessoa Hospitalar Fictícia A').count()==1 and row('Pessoa Hospitalar Fictícia B').count()==1
  assert page.get_by_text('Pessoa SADT Fictícia',exact=True).count()==0 and page.get_by_text('Pessoa PS Fictícia',exact=True).count()==0
  queries=page.evaluate('fixture.queries');targets={'listarContas','resumoSetores','relatoriosGerenciais','meuDesempenhoSetor'}
  assert all(q['input']['escopoAtendimento']=='hospitalar' for q in queries if q['name'] in targets)
  assert not any(q['name']=='resumoLotesAmbulatoriais' for q in queries)
  goto('/fabrica-faturamento?aba=ambulatorial');page.get_by_role('heading',name='Esteira de Faturamento Hospitalar').wait_for()
  assert not any(q['name']=='resumoLotesAmbulatoriais' for q in page.evaluate('fixture.queries'))
 def navigation():
  page.get_by_role('button',name='Esteira Ambulatorial & PS ↗',exact=True).click();page.get_by_role('heading',name='Esteira Ambulatorial & Pronto Socorro',exact=True).wait_for();assert urlsplit(page.url).path=='/esteira-ambulatorial'
  assert page.get_by_role('button',name='Esteira Ambulatorial & PS',exact=True).count()==1
  page.get_by_role('button',name='Ir para Esteira Hospitalar (Internação)',exact=False).click();page.get_by_role('heading',name='Esteira de Faturamento Hospitalar',exact=True).wait_for()
  page.get_by_role('button',name='Esteira Ambulatorial & PS',exact=True).click();page.get_by_role('heading',name='Esteira Ambulatorial & Pronto Socorro',exact=True).wait_for()
 def type_filters():
  goto('/esteira-ambulatorial');assert row('Pessoa SADT Fictícia').count()==1 and row('Pessoa PS Fictícia').count()==1
  assert row('Pessoa Hospitalar Fictícia A').count()==0
  assert lastquery('listarContas')['input']['escopoAtendimento']=='ambulatorial_ps'
  assert lastquery('resumoLotesAmbulatoriais')['input']['tipoAtendimento']=='todos'
  assert row('Pessoa PS Fictícia').get_by_text('PS',exact=True).count()==1
  assert row('Pessoa SADT Fictícia').get_by_text('SADT',exact=True).count()==1
  page.get_by_role('button',name='Pronto Socorro (PS)',exact=True).click();assert row('Pessoa PS Fictícia').count()==1 and row('Pessoa SADT Fictícia').count()==0
  assert lastquery('listarContas')['input']['tipoAtendimento']=='pronto_socorro'
  assert lastquery('resumoLotesAmbulatoriais')['input']['tipoAtendimento']=='pronto_socorro'
  page.get_by_text('Lote #LOTE-PS',exact=True).first.click();assert lastquery('listarContas')['input']['arquivoXmlFinalId']==4102
  page.get_by_role('button',name='SADT / Exames',exact=True).click();page.wait_for_function('fixture.queries.filter(q=>q.name==="listarContas").at(-1).input.numeroLote===undefined')
  assert row('Pessoa SADT Fictícia').count()==1 and row('Pessoa PS Fictícia').count()==0
  page.get_by_role('button',name='Todos',exact=True).click();assert row('Pessoa PS Fictícia').count()==1
 def ps_lot_identity_release():
  goto('/esteira-ambulatorial')
  page.evaluate('setFixture({rows:initialRows.filter(r=>["ambulatorio_sadt","pronto_socorro"].includes(r.tipoAtendimento)).map(r=>({...r,numeroLote:"LOTE-COMPARTILHADO",arquivoXmlFinalId:4101,statusAuditoriaRegras:"conforme"}))})')
  cards=page.locator('div.cursor-pointer.rounded-xl');assert cards.count()==2
  ps=cards.filter(has=page.get_by_text('PS',exact=True));sadt=cards.filter(has=page.get_by_text('SADT',exact=True))
  assert ps.count()==1 and sadt.count()==1
  ps.click();assert lastquery('listarContas')['input']['tipoAtendimento']=='pronto_socorro'
  assert row('Pessoa PS Fictícia').count()==1 and row('Pessoa SADT Fictícia').count()==0
  sadt.click();assert lastquery('listarContas')['input']['tipoAtendimento']=='ambulatorio_sadt'
  assert row('Pessoa SADT Fictícia').count()==1 and row('Pessoa PS Fictícia').count()==0
  ps.get_by_role('button',name='Registrar envio assistido do lote',exact=True).click();assert page.evaluate('fixture.mutations.length')==0
  page.get_by_placeholder('Protocolo confirmado no portal do convênio',exact=True).fill('PROTOCOLO-FICTICIO-PS')
  ps.get_by_role('button',name='Registrar envio assistido do lote',exact=True).click();page.wait_for_function('fixture.mutations.length===1')
  call=page.evaluate('fixture.mutations[0]');assert call['name']=='liberarLoteAmbulatorialEnvio'
  assert call['input']=={'hospitalEstabelecimentoId':701,'convenioId':801,'numeroLote':'LOTE-COMPARTILHADO','competencia':'2026/11','arquivoXmlFinalId':4101,'tipoAtendimento':'pronto_socorro','metodoEnvioConvenio':'manual','protocoloEnvio':'PROTOCOLO-FICTICIO-PS'}
 def pending():
  goto('/esteira-ambulatorial')
  assert page.get_by_text('Pendente — não validada',exact=True).count()==2
  assert page.get_by_text('Pronta p/ Envio',exact=True).count()==0 and page.get_by_text('100% Conforme Regras',exact=True).count()==0
  assert page.get_by_role('button',name='Registrar envio assistido do lote',exact=True).count()==0
  assert page.get_by_role('button',name='Justificar',exact=True).count()==0
  page.get_by_role('button',name='Pendentes',exact=True).click();assert lastquery('listarContas')['input']['statusAuditoriaRegras']=='pendente'
 def items():
  for name in ['Pessoa SADT Fictícia','Pessoa PS Fictícia']:
   goto('/esteira-ambulatorial');g=page.evaluate('name=>fixture.rows.find(r=>r.nomePaciente===name)',name)
   row(name).get_by_role('button',name='Itens',exact=True).click();page.locator('[data-destination="ContaConvenioDetalhes"]').wait_for()
   params=dict(parse_qsl(urlsplit(page.url).query));assert urlsplit(page.url).path=='/conta-convenio-detalhes'
   assert params=={'numeroConta':g['numeroGuia'],'estabelecimentoId':'701','sourceHospitalId':'701','origem':'XML','numeroLote':g['numeroLote'],'competencia':'2026/11','arquivoId':str(g['arquivoXmlFinalId'])}
  goto('/esteira-ambulatorial');page.evaluate('setFixture({rows:[{...initialRows[2],hospitalEstabelecimentoId:0}]})');assert row('Pessoa SADT Fictícia').get_by_role('button',name='Itens',exact=True).is_disabled()
 def pure_flags_and_import_ps():
  goto('/esteira-ambulatorial');pure=page.get_by_role('checkbox',name='Entrada XML puro (sem comparativos):',exact=False);assist=page.get_by_role('checkbox',name='Envio assistido:',exact=False)
  assert not assist.is_checked();pure.check();assert assist.is_disabled() and not assist.is_checked()
  page.get_by_role('combobox',name='Tipo do Lote',exact=True).click();page.get_by_role('option',name='Pronto Socorro / Urgência',exact=True).click()
  page.locator('input[type=file]').set_input_files({'name':'PS-FICTICIO.xml','mimeType':'text/xml','buffer':b'<fixture synthetic="true" />'})
  page.get_by_role('button',name='Importar XML Puro (Sem Comparativos)',exact=True).click();page.wait_for_function('fixture.mutations.length===1')
  call=page.evaluate('fixture.mutations[0]');assert call['name']=='importarLoteAmbulatorialXml' and call['input']['tipoAtendimento']=='pronto_socorro'
  assert call['input']['entradaPuraSemComparativos'] and not call['input']['enviarDiretoSeConforme']
  page.evaluate('resolveRequest(0,null,"PS XML limpo recusado no pipeline legado SADT")')
  assert page.get_by_text('Último Lote:',exact=False).count()==0
  assert page.get_by_text('Fast-Track Automático',exact=True).count()==0
 def stale_bank():
  page.evaluate('setFixture({rows:initialRows.map(r=>({...r,totalItensXml:0,arquivoXmlFinalId:null,contaConvenioResumoId:null}))})')
  row('Pessoa Hospitalar Fictícia A').get_by_role('button',name='Buscar Conta no Banco',exact=True).click();dialog=page.get_by_role('dialog');dialog.wait_for();assert page.evaluate('fixture.mutations.length')==0
  dialog.get_by_role('button',name='Localizar pelo Atendimento',exact=False).click();assert page.evaluate('fixture.mutations.length')==1
  dialog.get_by_role('button',name='Cancelar',exact=True).click()
  row('Pessoa Hospitalar Fictícia B').get_by_role('button',name='Buscar Conta no Banco',exact=True).click();dialog.wait_for()
  page.evaluate('resolveRequest(0,{encontrada:true,cabecalho:{numeroContaHospital:"CONTA-ANTIGA-A"},mensagem:"Fictício"})')
  assert dialog.locator('input').input_value()=='' and dialog.get_by_text('CONTA-ANTIGA-A',exact=False).count()==0
  dialog.locator('input').fill('CONTA-B');dialog.get_by_role('button',name='Vincular e Importar Itens',exact=False).click()
  assert page.evaluate('fixture.mutations.at(-1).input.fabricaContaId')==6102
  dialog.get_by_role('button',name='Cancelar',exact=True).click();row('Pessoa Hospitalar Fictícia A').get_by_role('button',name='Buscar Conta no Banco',exact=True).click();dialog.wait_for()
  page.evaluate('resolveRequest(1,{fabricaContaId:6102,possuiItensBaixados:true,mensagem:"Sync antiga B"})');assert dialog.is_visible() and dialog.locator('input').input_value()==''
 def reception():
  goto('/fabrica-faturamento?aba=recepcao');consent=page.get_by_role('checkbox',name='Importar itens do banco ao cadastrar',exact=False);assert consent.is_visible() and consent.is_disabled() and not consent.is_checked()
  form=page.locator('form').first;form.get_by_role('combobox').first.click();page.get_by_role('option',name='Hospital Fictício Aurora',exact=False).click()
  form.get_by_placeholder('Ex: 3267455 ou 147314',exact=True).fill('CONTA-MANUAL')
  form.get_by_placeholder('Digite o nome do paciente ou escolha uma sugestão de nome...',exact=True).fill('Pessoa Manual Fictícia')
  assert page.evaluate('fixture.mutations.length')==0
  form.locator('input[type=date]').nth(0).fill('2026-11-01');form.locator('input[type=date]').nth(1).fill('2026-11-02')
  form.evaluate('(el)=>el.requestSubmit()');page.wait_for_function('fixture.mutations.some(m=>m.name==="cadastrarContaRecepcao")')
  assert page.evaluate('fixture.mutations.at(-1).input.sincronizarItensDoBanco') is False
 def reception_preview():
  goto('/fabrica-faturamento?aba=recepcao');form=page.locator('form').first
  form.get_by_role('combobox').first.click();page.get_by_role('option',name='Hospital Fictício Aurora',exact=False).click();form.get_by_placeholder('Ex: 3267455 ou 147314',exact=True).fill('CONTA-BUSCA')
  form.get_by_role('button',name='Buscar Conta',exact=True).click()
  page.evaluate('resolveRequest(0,{encontrada:true,cabecalho:{numeroContaHospital:"CONTA-BUSCA",numeroGuia:"GUIA-BUSCA",numeroAtendimento:"AT-BUSCA",nomePaciente:"Pessoa Busca Fictícia",convenioId:801,convenioNome:"Convênio Fictício Violeta",tipoAtendimento:"internacao",dataEntrada:"2026-11-01",dataAlta:"2026-11-02"},itensInfo:{possuiItensBaixados:true,totalItens:2,valorTotal:100},configSource:"Fixture em memória"})')
  consent=page.get_by_role('checkbox',name='Importar itens do banco ao cadastrar',exact=False);assert consent.is_enabled() and not consent.is_checked();consent.check()
  form.get_by_placeholder('Digite o nome do paciente ou escolha uma sugestão de nome...',exact=True).fill('Pessoa Editada Fictícia');assert not consent.is_checked() and consent.is_disabled()
  form.evaluate('(el)=>el.requestSubmit()');page.wait_for_function('fixture.mutations.some(m=>m.name==="cadastrarContaRecepcao")');assert page.evaluate('fixture.mutations.at(-1).input.sincronizarItensDoBanco') is False
 def tv():
  goto('/fabrica-faturamento?aba=relatorios');page.get_by_role('combobox').last.click();page.get_by_role('option',name='Hospital Fictício Aurora',exact=True).click()
  page.get_by_role('button',name='Abrir Painel TV (Tela Cheia)',exact=True).click();page.get_by_role('button',name='Link TV sem login',exact=True).wait_for()
  query=lastquery('listarContas');assert query['input']['escopoAtendimento']=='hospitalar' and query['input']['hospitalEstabelecimentoId']==701 and query['input']['pageSize']==500
  assert lastquery('resumoSetores')['input']['escopoAtendimento']=='hospitalar'
  page.get_by_role('button',name='Link TV sem login',exact=True).click();dialog=page.get_by_role('dialog');dialog.wait_for()
  assert dialog.get_by_text('TV local Hospitalar',exact=False).count()>=1
  assert dialog.get_by_text('Link público: consolidado legado (inclui SADT/PS)',exact=False).count()>=1
  assert dialog.get_by_text('Qualquer pessoa com este link verá os indicadores agregados deste hospital.',exact=False).count()==1
  assert page.evaluate('fixture.mutations.length')==0
 def tv_nonadmin():
  goto('/fabrica-faturamento?tv=1');page.evaluate('setFixture({role:"user"})');assert page.get_by_role('button',name='Link TV sem login',exact=True).count()==0
 def glosa_layout_guard():
  goto('/recurso-glosa-demonstrativo');page.locator('[data-irrelevant-page]').wait_for();assert page.get_by_role('button',name='Esteira Ambulatorial & PS',exact=True).count()==1
  page.evaluate('setFixture({allowModule:false,role:"user"})');page.get_by_role('heading',name='Acesso Não Autorizado',exact=True).wait_for();assert page.locator('[data-irrelevant-page]').count()==0
 def safety():
  assert errors==[],errors;assert blocked==[],blocked
  assert all(not s['apiAttempts'] for s in snapshots)
  manifest=json.loads((out/'manifest.json').read_text());assert len(manifest['realComponents'])>=9
  inputs=json.loads((out/'bundle-inputs.json').read_text());assert not any('/server/' in f for f in inputs)
 try:
  actions=[('hospitalar-queryescopo-sem-embed',hospital_scope),('rotas-sidebar-atalhos',navigation),('filtros-sadt-ps-lote-reset',type_filters),('pendentes-guards-failclosed',pending),('itens-canonicos-sadt-ps',items),('xml-puro-ps-rejeicao-nao-sucesso',pure_flags_and_import_ps),('banco-stale-consulta-sync-modal',stale_bank),('recepcao-manual-consentimento-false',reception),('recepcao-preview-identidade-invalida',reception_preview),('tv-local-escopo-admin-link-props',tv),('tv-link-hidden-nonadmin',tv_nonadmin),('glosa-layout-e-guard-modulo',glosa_layout_guard),('isolamento-zero-rede-backend-erros',safety)]
  actions.insert(3,('lotes-homonimos-identidade-e-liberacao-ps',ps_lot_identity_release))
  for name,action in actions:check(name,action)
  goto('/esteira-ambulatorial');page.get_by_role('heading',name='Esteira Ambulatorial & Pronto Socorro',exact=True).wait_for();preview.parent.mkdir(parents=True,exist_ok=True);page.screenshot(path=str(preview),full_page=True);archive()
 except Exception as e:failure=str(e);traceback.print_exc()
 finally:browser.close()
passed=sum(r['passed'] for r in results)
report={'passed':passed,'failed':len(results)-passed,'cases':results,'harnessFailure':failure,'pageErrors':errors,'blockedRequests':blocked,'mockCalls':sum(len(s['mutations']) for s in snapshots),'apiAttempts':sum(len(s['apiAttempts']) for s in snapshots),'staticFulfilled':len(static),'mode':'headless Chromium privado offline; arquivos locais fulfilled; sem servidor; mock callbacks em memória','limitation':'Não prova backend, banco, XML real, transmissão, homologação ou produção. Destino Itens é probe.'}
(out/'dom-results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');(out/'query-mutation-snapshots.json').write_text(json.dumps(snapshots,ensure_ascii=False,indent=2)+'\n');print(f'DOM {passed}/{len(results)}',flush=True);raise SystemExit(0 if passed==len(results) and not failure else 1)
