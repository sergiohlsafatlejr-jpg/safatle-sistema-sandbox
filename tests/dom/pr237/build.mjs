import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const R=process.cwd(),P=path.resolve(process.argv[2]);
if(!process.argv[2] || process.env.DATABASE_URL || process.env.APP_DATABASE_URL)throw Error('DOM offline requires explicit private output and empty DB URLs');
fs.mkdirSync(P+'/dom',{recursive:true});
const plugin={name:'private-dom-boundaries',setup(b){
const full=p=>[p,p+'.ts',p+'.tsx',p+'/index.ts',p+'/index.tsx'].find(p=>fs.existsSync(p));
b.onResolve({filter:/^@\//},a=>({path:full(R+'/client/src/'+a.path.slice(2))}));
b.onResolve({filter:/^@shared\//},a=>({path:full(R+'/shared/'+a.path.slice(8))}));
b.onLoad({filter:/\/(MotorRegrasNotificationBell|DisplayScaleControl|SettingsMenu)(?:\.tsx)?$/},a=>({contents:`import React from 'react';export const ${a.path.split('/').at(-1).replace('.tsx','')}=()=>null;`,loader:'js'}));
b.onLoad({filter:/\/contexts\/DisplayScaleContext(?:\.tsx)?$/},()=>({contents:`export const useDisplayScale=()=>({viewport:{width:1280,height:900},scale:1});`,loader:'js'}));
b.onLoad({filter:/\/contexts\/ThemeContext(?:\.tsx)?$/},()=>({contents:`export const useTheme=()=>({theme:'light'});`,loader:'js'}));
b.onLoad({filter:/\/(FabricaPainelTvModal|FabricaReuniaoMatinalPanel|PainelLotesSadtLimpeza)(?:\.tsx)?$/},()=>({contents:`export default function Peripheral(){return null}`,loader:'js'}));
b.onLoad({filter:/\/client\/src\/const(?:\.ts)?$/},()=>({contents:`export const startLogin=()=>{};`,loader:'js'}));
}};
await esbuild.build({entryPoints:[R+'/tests/dom/pr237/entry.tsx'],outfile:P+'/dom/dom.js',bundle:true,format:'iife',platform:'browser',jsx:'automatic',plugins:[plugin],nodePaths:[R+'/node_modules'],define:{'process.env.NODE_ENV':'"production"'},metafile:true}).then(result=>fs.writeFileSync(P+'/dom/bundle-meta.json',JSON.stringify(result.metafile,null,2)));
fs.writeFileSync(P+'/dom/dom.html',`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'none'; connect-src 'none'"></head><body><div id="root"></div><section id="evidence"></section><script src="/dom.js"></script></body></html>`);
