'use strict';
// Executa os 64 cenários antigos INALTERADOS e acrescenta os cenários locais.
// Nenhum backend/router/serviço real é importado; transporte e DTOs sintéticos.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module');
assert.equal(process.env.DATABASE_URL,'');assert.equal(process.env.APP_DATABASE_URL,'');
assert((process.env.NODE_OPTIONS||'').includes('/home/ubuntu/reports/issue168/network-guard.cjs'));
assert.equal(process.env.OCR_LOCAL_DOM_AUTORIZADO,'1','Chromium exige janela explícita liberada pelo parent');
const old=path.join(__dirname,'contratosOcrIssue188Dom.harness.cjs');
let source=fs.readFileSync(old,'utf8');
source=source.replace("require('./contratosOcrIssue188Dom.app.cjs')","require('./contratosOcrLocalDom.app.cjs')");
source=source.replace("const productFiles=[", "const productFiles=['client/src/lib/contratosOcrLocal.ts',");
source=source.replace(" assert.deepEqual(hashes(source),mounted", " await require('./contratosOcrLocalDom.cases.cjs')({test,open,detail,click,getPage:()=>page,settle,calls,toasts,invalidations,noSuccess,disabled,resolve,expectOriginInvalidation});\n assert.deepEqual(hashes(source),mounted");
source=source.replace("console.log('PASS contratosOcrIssue188Dom');", "console.log('PASS contratosOcrIssue188Dom');console.log('PASS contratosOcrLocalDom');");
const compiled=new Module(__filename,module);compiled.filename=__filename;compiled.paths=module.paths;compiled._compile(source,__filename);
