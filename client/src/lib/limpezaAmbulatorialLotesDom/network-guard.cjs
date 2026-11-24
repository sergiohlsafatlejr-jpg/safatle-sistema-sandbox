"use strict";
// Chromium comunica exclusivamente via pipe. Nenhuma conexão TCP/TLS/DNS é permitida.
const fail = () => {
  throw new Error("OFFLINE_NETWORK_BLOCKED");
};
const net = require("node:net");
const tls = require("node:tls");
const dns = require("node:dns");
for (const [owner, name] of [
  [net, "connect"],
  [net, "createConnection"],
  [net.Socket.prototype, "connect"],
  [tls, "connect"],
])
  owner[name] = fail;
for (const owner of [dns, dns.promises])
  for (const name of [
    "lookup",
    "resolve",
    "resolve4",
    "resolve6",
    "resolveAny",
    "resolveCname",
    "resolveMx",
    "resolveNaptr",
    "resolveNs",
    "resolvePtr",
    "resolveSoa",
    "resolveSrv",
    "resolveTxt",
    "reverse",
  ])
    if (typeof owner[name] === "function") owner[name] = fail;
globalThis.fetch = fail;
