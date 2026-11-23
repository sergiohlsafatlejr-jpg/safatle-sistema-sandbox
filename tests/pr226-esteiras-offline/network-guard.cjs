'use strict';
// Guard de testes: nenhum endpoint externo nem banco real. Loopback serve apenas fixtures/DOM locais.
const net = require('node:net');
const tls = require('node:tls');
const dns = require('node:dns');
const isLocal = value => value === undefined || value === null || ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(value).toLowerCase());
function checkHost(host) { if (!isLocal(host)) throw new Error('OFFLINE_NETWORK_BLOCKED'); }
function checkArgs(args) {
  const a = args[0];
  if (a && typeof a === 'object') {
    if (a.path && !a.host && !a.hostname) return;
    checkHost(a.host ?? a.hostname);
  } else if (typeof a === 'number') checkHost(typeof args[1] === 'string' ? args[1] : undefined);
  else if (typeof a === 'string') {
    if (!a.startsWith('/')) checkHost(a);
  }
}
for (const [owner, key] of [[net, 'connect'], [net, 'createConnection'], [net.Socket.prototype, 'connect'], [tls, 'connect']]) {
  const original = owner[key];
  owner[key] = function (...args) { checkArgs(args); return original.apply(this, args); };
}
for (const key of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse']) {
  if (typeof dns[key] === 'function') {
    const original = dns[key];
    dns[key] = function (host, ...args) { checkHost(host); return original.call(this, host, ...args); };
  }
  if (typeof dns.promises[key] === 'function') {
    const original = dns.promises[key];
    dns.promises[key] = async function (host, ...args) { checkHost(host); return original.call(this, host, ...args); };
  }
}
if (typeof globalThis.fetch === 'function') {
  const original = globalThis.fetch;
  globalThis.fetch = async function (input, ...args) {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    checkHost(url.hostname);
    return original.call(this, input, ...args);
  };
}
