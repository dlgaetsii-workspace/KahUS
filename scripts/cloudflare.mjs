import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkEnvironment } from './env-check.mjs';

checkEnvironment();
await mkdir('.wrangler/logs', { recursive: true });
process.env.WRANGLER_SEND_METRICS = 'false';
process.env.WRANGLER_LOG_PATH = resolve('.wrangler/logs/cli.log');

const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env,
  windowsHide: true,
});
child.on('exit', code => { process.exitCode = code ?? 1; });
