#!/usr/bin/env node
'use strict';
require('../../client/src/lib/decision-bridge-dom/network-guard.cjs');
const { execFileSync } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
const { tmpdir, homedir } = require('node:os');
const { join, resolve } = require('node:path');
const root = resolve(__dirname, '../..');
const evidence = process.env.GLOSA_ACATADA_EVIDENCE_DIR || mkdtempSync(join(tmpdir(), 'glosa-acatada-offline-'));
const env = { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || homedir(), LANG: 'C.UTF-8', DATABASE_URL: '', NODE_OPTIONS: `--require ${join(root, 'client/src/lib/decision-bridge-dom/network-guard.cjs')}` };
const fixture = join(evidence, 'fixture');
process.stdout.write(execFileSync(process.execPath, [join(__dirname, 'build.mjs'), fixture], { cwd: root, env, encoding: 'utf8', timeout: 60000 }));
const { NODE_OPTIONS, ...pythonEnv } = env;
process.stdout.write(execFileSync('/usr/bin/python3', [join(__dirname, 'dom.py'), fixture], { cwd: root, env: pythonEnv, encoding: 'utf8', timeout: 150000, maxBuffer: 4000000 }));
console.log(`Evidências privadas: ${evidence}`);
