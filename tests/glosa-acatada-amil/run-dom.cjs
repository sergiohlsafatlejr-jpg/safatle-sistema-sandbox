#!/usr/bin/env node
'use strict';
const guard = '/home/ubuntu/reports/issue168/network-guard.cjs';
require(guard);
const { execFileSync } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const { homedir } = require('node:os');
const { join, resolve, isAbsolute } = require('node:path');
const root = resolve(__dirname, '../..');
const evidence = process.env.GLOSA_ACATADA_AMIL_EVIDENCE_DIR;
if (!evidence || !isAbsolute(evidence)) throw new Error('GLOSA_ACATADA_AMIL_EVIDENCE_DIR deve ser diretório privado absoluto explícito');
if (process.env.DATABASE_URL !== '') throw new Error('DATABASE_URL deve estar explicitamente vazio');
mkdirSync(evidence, { recursive: true });
const env = { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || homedir(), LANG: 'C.UTF-8', DATABASE_URL: '', NODE_OPTIONS: `--require=${guard}` };
const fixture = join(evidence, 'fixture');
for (const [file, timeout] of [['build.mjs', 60000], ['dom.mjs', 180000]]) process.stdout.write(execFileSync(process.execPath, [join(__dirname, file), fixture], { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 4000000 }));
console.log(`Evidências privadas: ${evidence}`);
