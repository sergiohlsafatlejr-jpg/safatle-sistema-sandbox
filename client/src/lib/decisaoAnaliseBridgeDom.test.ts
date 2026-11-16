import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
it('DOM real offline: confirmação, Sim/Não somente leitura, escopo e zero mutações na ponte', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const runner = resolve(import.meta.dirname, 'decision-bridge-dom/run-dom.cjs');
  const output = execFileSync(process.execPath, [runner], {
    cwd: root,
    env: {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
      HOME: process.env.HOME || homedir(), LANG: 'C.UTF-8', DATABASE_URL: '',
      NODE_OPTIONS: `--require ${resolve(import.meta.dirname, 'decision-bridge-dom/network-guard.cjs')}`,
      ...(process.env.DECISION_BRIDGE_CHROMIUM ? { DECISION_BRIDGE_CHROMIUM: process.env.DECISION_BRIDGE_CHROMIUM } : {}),
      ...(process.env.DECISION_BRIDGE_EVIDENCE_DIR ? { DECISION_BRIDGE_EVIDENCE_DIR: process.env.DECISION_BRIDGE_EVIDENCE_DIR } : {}),
    },
    encoding: 'utf8', timeout: 180_000, maxBuffer: 4_000_000,
  });
  expect(output).toContain('RESULT GREEN');
  expect(output).toContain('PASS confirmed_import_invalidate_open_sim_preserves_context_only_reads');
  expect(output).toContain('PASS legacy_retained_edit_accept_and_ia_after_filter_cannot_write');
  expect(output).toContain('PASS nao_remains_existing_analysis_accepted_tab');
  expect(output).not.toContain('FAIL ');
}, 190_000);
