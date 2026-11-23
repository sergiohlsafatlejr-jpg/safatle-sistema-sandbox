import { mkdir, mkdtemp, writeFile, copyFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const runId = process.env.PR226_FRONTEND_RUN_ID || new Date().toISOString().replace(/[^0-9A-Za-z]/g, '-');
if (!/^[0-9A-Za-z_-]+$/.test(runId)) throw new Error('Identificador de tentativa inválido');
const dir = '/home/ubuntu/private/pr226-corretiva-20261123/frontend/' + runId;
const reports = '/home/ubuntu/reports/pr226-corretiva-20261123/frontend/' + runId;
const preview = path.join(reports, 'previa-ficticia-offline.png');
await mkdir(dir, {mode:0o700});
await mkdir(reports, {recursive:true, mode:0o700});
for (const name of ['dom', 'tmp', 'env-empty']) await mkdir(path.join(dir, name), {mode:0o700});
// Unix sockets require a short path. mkdtemp creates a unique private 0700 directory.
const browserTmp = await mkdtemp('/tmp/pr226-dom-');
await writeFile(path.join(dir, 'tmp-directory.txt'), browserTmp + '\n', {flag:'wx'});
// This entrypoint never inherits proxy/credentials/database/environment files.
const env = { PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', HOME: dir, LANG: 'C.UTF-8',
  TMPDIR: browserTmp, XDG_CACHE_HOME: path.join(dir,'tmp'), NODE_ENV:'test',
  DATABASE_URL:'', DATABASE_URL_READONLY:'', DB_HOST:'', DB_USER:'', DB_PASSWORD:'', DB_NAME:'',
  NODE_OPTIONS:'--require=' + path.join(root,'tests/pr226-esteiras-offline/network-guard.cjs'),
  PR226_FRONTEND_DOM_DIR:path.join(dir,'dom'), PYTHONDONTWRITEBYTECODE:'1' };
for (const [cmd, args, log] of [
  [process.execPath, ['tests/pr226-esteiras-offline/build.mjs'], 'esbuild.log'],
  ['/usr/bin/python3', ['tests/pr226-esteiras-offline/dom.py', '--dir', path.join(dir,'dom'), '--preview', preview], 'dom.log'],
]) {
  const result = spawnSync(cmd, args, {cwd:root, env, encoding:'utf8', timeout:180000, maxBuffer:8*1024*1024});
  const text = (result.stdout || '') + (result.stderr || '');
  await writeFile(path.join(dir,log), text, {flag:'wx'}); process.stdout.write(text);
  if (result.status !== 0 || result.error) { console.error(result.error || `Exit ${result.status}`); process.exit(1); }
}
await copyFile(path.join(dir,'dom/dom-results.json'), path.join(reports, 'dom-results.json'));
console.log('DOM frontend concluído. Prévia privada fictícia, não homologação: ' + preview);
