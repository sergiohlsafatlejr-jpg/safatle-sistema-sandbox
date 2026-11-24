import http.server,socketserver,threading,subprocess,pathlib,functools,json,os,html,re,sys
P=pathlib.Path(sys.argv[1]).resolve();O=pathlib.Path(sys.argv[2]).resolve();name=sys.argv[3]
if os.environ.get('DATABASE_URL') or os.environ.get('APP_DATABASE_URL'):raise SystemExit('DOM requires blank DB URLs')
if len(pathlib.Path('/proc/net/route').read_text().splitlines())>2:raise SystemExit('DOM requires isolated network namespace')
(O/'logs').mkdir(parents=True,exist_ok=True)
handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(P/'dom'))
with socketserver.TCPServer(('127.0.0.1',0),handler) as server:
 port=server.server_address[1];(O/'logs'/f'{name}-port.txt').write_text(f'loopback harness static only; namespace isolated port={port}\n')
 t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
 try:
  cmd=['chromium','--headless','--no-sandbox','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',f'--user-data-dir={P}/dom/chromium-{name}','--virtual-time-budget=12000','--dump-dom',f'http://127.0.0.1:{port}/dom.html']
  p=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=65)
  (O/'logs'/f'{name}.html').write_bytes(p.stdout);(O/'logs'/f'{name}-stderr.log').write_bytes(p.stderr)
  text=p.stdout.decode();e=[json.loads(html.unescape(s)) for s in re.findall(r'<pre class="evidence">(.*?)</pre>',text,re.S)]
  summary={'exitCode':p.returncode,'done':'data-done="yes"' in text,'evidence':e,'errors':[x for x in e if x['name']=='HARNESS_ERROR']}
  (O/'logs'/f'{name}-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2))
  print(json.dumps({'DOM_exit':p.returncode,'done':summary['done'],'phases':[x['name'] for x in e],'errors':summary['errors']},ensure_ascii=False),flush=True)
 finally:server.shutdown();t.join()
sys.exit(0 if summary['done'] and p.returncode==0 else 1)
