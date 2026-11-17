import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
it('DOM real offline: decisões gravadas/contagens, operação divergente, zero mutations e escopo tardio', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const output = execFileSync(process.execPath, [resolve(import.meta.dirname, 'status-display-dom/run-dom.cjs')], {
    cwd: root,
    env: {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: process.env.HOME || homedir(), LANG: 'C.UTF-8', DATABASE_URL: '',
      NODE_OPTIONS: `--require ${resolve(import.meta.dirname, 'decision-bridge-dom/network-guard.cjs')}`,
      ...(process.env.STATUS_DISPLAY_CHROMIUM ? { STATUS_DISPLAY_CHROMIUM: process.env.STATUS_DISPLAY_CHROMIUM } : {}),
      ...(process.env.STATUS_DISPLAY_EVIDENCE_DIR ? { STATUS_DISPLAY_EVIDENCE_DIR: process.env.STATUS_DISPLAY_EVIDENCE_DIR } : {}),
    },
    encoding: 'utf8', timeout: 180_000, maxBuffer: 4_000_000,
  });
  expect(output).toContain('RESULT GREEN');
  expect(output).toContain('PASS decision_counts_not_url_or_operational_status');
  expect(output).toContain('PASS hospital_switch_late_details_no_leak');
  expect(output).toContain('PASS totals_and_raw_flags_preserved');
  for (const tab of ['guia', 'item', 'motivo']) {
    expect(output).toContain(`PASS accepted_zero_already_imported_mixed_${tab}_legacy_no_new_import`);
  }
  expect(output).toContain('PASS accepted_zero_not_inferred_from_url_accept_filter');
  expect(output).toContain('PASS accepted_zero_invalid_hospital_url_never_opens_details');
  expect(output).toContain('PASS accepted_zero_late_old_hospital_response_not_displayed');
  expect(output).toContain('PASS accepted_zero_late_old_url_response_not_displayed');
  expect(output).not.toContain('FAIL ');
}, 190_000);
