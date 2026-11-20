const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const dgram = require('node:dgram');
const dns = require('node:dns');

const denied = () => { throw Object.assign(new Error('VALIDATION_EXTERNAL_NETWORK_DISABLED'), { code: 'VALIDATION_EXTERNAL_NETWORK_DISABLED' }); };
const loopback = host => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(host));
const ephemeral = (host, port) => loopback(host) && Number.isInteger(Number(port)) && Number(port) >= 32768 && Number(port) <= 60999;
function allowedRequest(input, options) {
  try {
    const value = typeof input === 'string' || input instanceof URL ? new URL(input) : null;
    if (value) return value.protocol === 'http:' && ephemeral(value.hostname, value.port);
    const config = { ...(input || {}), ...(options || {}) };
    return (config.protocol === undefined || config.protocol === 'http:') && ephemeral(config.hostname || config.host, config.port);
  } catch { return false; }
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof options === 'object' && options && typeof options.fd === 'number') return connect.apply(this, args);
  if (typeof options === 'object' && options && typeof options.path === 'string') return denied();
  const host = typeof options === 'object' ? options?.host : args[1];
  const port = typeof options === 'object' ? options?.port : options;
  if (!ephemeral(host, port)) return denied();
  return connect.apply(this, args);
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const input = args[0];
  if (typeof input === 'object' && input && typeof input.fd === 'number') return listen.apply(this, args);
  if ((typeof input === 'object' && input?.path) || typeof input === 'string') return denied();
  const host = typeof input === 'object' ? input?.host : args[1];
  const port = typeof input === 'object' ? input?.port : input;
  if (!((Number(port) === 0 || ephemeral(host, port)) && loopback(host))) return denied();
  return listen.apply(this, args);
};
for (const name of ['request', 'get']) {
  const original = http[name];
  http[name] = (...args) => allowedRequest(args[0], args[1]) ? original(...args) : denied();
  https[name] = denied;
}
const nativeFetch = globalThis.fetch;
if (nativeFetch) globalThis.fetch = (...args) => allowedRequest(typeof args[0] === 'object' && args[0]?.url ? args[0].url : args[0]) ? nativeFetch(...args) : Promise.reject(Object.assign(new Error('VALIDATION_EXTERNAL_NETWORK_DISABLED'), { code: 'VALIDATION_EXTERNAL_NETWORK_DISABLED' }));
tls.connect = denied;
dgram.createSocket = denied;
const localAddress = host => ({ address: host === 'localhost' ? '127.0.0.1' : host === '[::1]' ? '::1' : host, family: String(host).includes(':') ? 6 : 4 });
dns.lookup = (host, options, callback) => {
  const done = typeof options === 'function' ? options : callback;
  if (!loopback(host) || typeof done !== 'function') return denied();
  const entry = localAddress(host);
  process.nextTick(() => options?.all ? done(null, [entry]) : done(null, entry.address, entry.family));
};
for (const name of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'reverse']) if (typeof dns[name] === 'function') dns[name] = denied;
dns.promises.lookup = async (host, options) => {
  if (!loopback(host)) return denied();
  const entry = localAddress(host);
  return options?.all ? [entry] : entry;
};
for (const name of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'reverse']) if (typeof dns.promises[name] === 'function') dns.promises[name] = async () => denied();
require('node:module').syncBuiltinESMExports();
