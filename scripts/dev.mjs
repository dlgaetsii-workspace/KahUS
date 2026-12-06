import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { checkEnvironment } from './env-check.mjs';

checkEnvironment();
await mkdir('.wrangler/logs', { recursive: true });
process.env.WRANGLER_LOG_PATH = resolve('.wrangler/logs/dev.log');
process.env.WRANGLER_SEND_METRICS = 'false';

const args = ['node_modules/wrangler/bin/wrangler.js', 'dev', '--ip', '127.0.0.1', '--port', '8787'];
if (process.argv.includes('--qa')) {
  // Credencial pública de pruebas: solo se usa en el servidor de QA de loopback.
  // Nunca se guarda en .dev.vars ni se configura en Cloudflare.
  await writeFile('.wrangler/qa.env', 'ADMIN_PASSWORD=preview-local-only-2026\n');
  args.push('--env-file', '.wrangler/qa.env');
} else {
  try {
    await readFile('.dev.vars');
  } catch {
    console.error('Primero configura tu contraseña local: npm run setup');
    process.exit(1);
  }
}

const child = spawn(process.execPath, args, { stdio: 'inherit', windowsHide: true, env: process.env });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
