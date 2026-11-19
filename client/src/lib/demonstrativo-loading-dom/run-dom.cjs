#!/usr/bin/env node
'use strict';
const guard = '/home/ubuntu/reports/issue168/network-guard.cjs';
require(guard);
const { execFileSync } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const { homedir } = require('node:os');
const { resolve, join, isAbsolute } = require('node:path');
const root = resolve(__dirname, '../../../..');
const evidence = process.env.DEMONSTRATIVO_LOADING_EVIDENCE_DIR;
if (!evidence || !isAbsolute(evidence) || process.env.DATABASE_URL !== '') throw new Error('DEMONSTRATIVO_LOADING_EVIDENCE_DIR absoluto e DATABASE_URL vazio obrigatórios');
mkdirSync(evidence, { recursive: true });
const env = { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || homedir(), LANG: 'C.UTF-8', DATABASE_URL: '', NODE_OPTIONS: `--require=${guard}` };
const fixture = join(evidence, 'fixture');
process.stdout.write(execFileSync(process.execPath, [join(__dirname,'build.js'),fixture], { cwd: root, env, encoding:'utf8', timeout:60000 }));
const { NODE_OPTIONS, ...pythonEnv } = env;
process.stdout.write(execFileSync('/usr/bin/python3', [join(__dirname,'dom.py'),fixture], { cwd:root, env:pythonEnv, encoding:'utf8', timeout:120000, maxBuffer:4000000 }));
