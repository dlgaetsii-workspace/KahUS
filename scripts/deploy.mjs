import { createInterface } from 'node:readline/promises';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkEnvironment } from './env-check.mjs';

checkEnvironment();
await mkdir('.wrangler/logs', { recursive: true });
process.env.WRANGLER_SEND_METRICS = 'false';
process.env.WRANGLER_LOG_PATH = resolve('.wrangler/logs/deploy.log');

function run(args, options = false) {
  const { capture = false, input = undefined } =
    typeof options === 'boolean' ? { capture: options } : options;
  return new Promise(res => {
    const stdio = capture
      ? ['ignore', 'pipe', 'pipe']
      : input !== undefined
        ? ['pipe', 'inherit', 'inherit']
        : 'inherit';
    const p = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], {
      stdio,
      windowsHide: true,
      env: process.env,
    });
    let out = '';
    if (capture) {
      p.stdout.on('data', chunk => { out += chunk.toString(); });
    }
    if (input !== undefined && p.stdin) {
      p.stdin.on('error', () => {});
      p.stdin.end(input, 'utf8');
    }
    p.on('exit', code => res({ code: code ?? 1, out }));
    p.on('error', () => res({ code: 1, out }));
  });
}

async function readHiddenPassword(promptText) {
  process.stdout.write(promptText);
  const chars = [];
  let onData;
  let result;
  try {
    result = await new Promise(resolve => {
      onData = chunk => {
        // Ignora secuencias de escape ANSI y teclas especiales.
        const clean = chunk.replace(/\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O[A-Z]|[\s\S])?/g, '');
        for (const ch of clean) {
          if (ch === '\u0003') {
            process.stdout.write('\n');
            resolve({ cancelled: true, value: '' });
            return;
          }
          if (ch === '\r' || ch === '\n') {
            process.stdout.write('\n');
            resolve({ cancelled: false, value: chars.join('') });
            return;
          }
          if (ch === '\u007f' || ch === '\b') {
            chars.pop();
            continue;
          }
          if ((ch.codePointAt(0) ?? 0) < 32) {
            continue;
          }
          chars.push(ch);
        }
      };
      process.stdin.setEncoding('utf8');
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.on('data', onData);
    });
  } finally {
    if (onData) process.stdin.off('data', onData);
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
      process.stdin.setRawMode(false);
    }
    process.stdin.pause();
  }
  if (result.cancelled) {
    process.exit(130);
  }
  return result.value;
}

async function hasRemoteAdminPassword() {
  const { code, out } = await run(['secret', 'list', '--format', 'json'], true);
  if (code !== 0 || !out.trim()) return false;
  try {
    const list = JSON.parse(out);
    return Array.isArray(list) && list.some(s => s?.name === 'ADMIN_PASSWORD');
  } catch {
    return false;
  }
}

console.log('KahUS no necesita servicios ni dominios de pago.');
console.log('Abre Cloudflare → Workers y Pages → Planes y confirma que tu cuenta usa Workers Free.');
console.log('Si figura Workers Paid o no puedes verificarlo, cancela aquí. Este script no cambia tu plan.');

let shouldPutSecret = true;
const rl = createInterface({ input: process.stdin, output: process.stdout });
try {
  const confirmation = await rl.question('Escribe FREE para confirmar el plan gratuito y desplegar: ');
  if (confirmation.trim().toUpperCase() !== 'FREE') {
    console.log('Despliegue cancelado.');
    process.exit(0);
  }
  if ((await run(['whoami'])).code !== 0) {
    console.error('Inicia sesión con "node scripts/cloudflare.mjs login" y vuelve a intentarlo.');
    process.exit(1);
  }

  if (await hasRemoteAdminPassword()) {
    const answer = await rl.question('Ya existe una contraseña ADMIN_PASSWORD en Cloudflare. ¿Quieres cambiarla? (s/N): ');
    shouldPutSecret = ['s', 'si', 'sí', 'y', 'yes'].includes(answer.trim().toLowerCase());
  }
} finally {
  rl.close();
}

if (shouldPutSecret) {
  console.log('Define la contraseña del administrador (mínimo 12 caracteres; no se verán letras al escribir).');
  console.log('Wrangler la guardará cifrada como secreto remoto en Cloudflare.');
  if (process.stdin.isTTY) {
    let password = '';
    while (true) {
      password = await readHiddenPassword('Contraseña de administrador: ');
      if (password.length >= 12 && !/[\r\n]/.test(password)) break;
      console.log('La contraseña debe tener al menos 12 caracteres sin saltos de línea.');
    }
    if ((await run(['secret', 'put', 'ADMIN_PASSWORD'], { input: `${password}\n` })).code !== 0) {
      process.exit(1);
    }
  } else {
    if ((await run(['secret', 'put', 'ADMIN_PASSWORD'])).code !== 0) {
      process.exit(1);
    }
  }
}

process.exitCode = (await run(['deploy'])).code;
