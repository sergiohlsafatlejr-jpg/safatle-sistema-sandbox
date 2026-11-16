'use strict';
// Nenhum servidor ou loopback. Pré-carregar também no processo Vitest/esbuild.
const deny=()=>{throw Object.assign(new Error('OCR_DOM_NETWORK_FORBIDDEN'),{code:'OCR_DOM_NETWORK_FORBIDDEN'});};
const net=require('node:net');net.Socket.prototype.connect=deny;net.Server.prototype.listen=deny;
for(const name of ['node:http','node:https']){const m=require(name);m.request=deny;m.get=deny;}
require('node:tls').connect=deny;require('node:dgram').createSocket=deny;
const dns=require('node:dns');for(const name of ['lookup','resolve','resolve4','resolve6','resolveAny','reverse']){dns[name]=deny;dns.promises[name]=async()=>deny();}
globalThis.fetch=async()=>deny();globalThis.WebSocket=deny;
require('node:module').syncBuiltinESMExports();
