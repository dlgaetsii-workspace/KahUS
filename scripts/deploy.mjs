
import { createInterface } from 'node:readline/promises';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
await mkdir('.wrangler/logs',{recursive:true});
process.env.WRANGLER_SEND_METRICS = 'false';
process.env.WRANGLER_LOG_PATH = resolve('.wrangler/logs/deploy.log');
function run(args) {
  return new Promise(resolve => {
    const p = spawn(process.execPath,['node_modules/wrangler/bin/wrangler.js',...args],{stdio:'inherit',windowsHide:true,env:process.env});
    p.on('exit',code=>resolve(code)); p.on('error',()=>resolve(1));
  });
}
console.log('KahUS no necesita servicios ni dominios de pago.');
console.log('Abre Cloudflare → Workers y Pages → Planes y confirma que tu cuenta usa Workers Free.');
console.log('Si figura Workers Paid o no puedes verificarlo, cancela aquí. Este script no cambia tu plan.');
const rl = createInterface({input:process.stdin,output:process.stdout});
const confirmation = await rl.question('Escribe FREE para confirmar el plan gratuito y desplegar: ');rl.close();
if (confirmation !== 'FREE') { console.log('Despliegue cancelado.'); process.exit(0); }
if (await run(['whoami']) !== 0) { console.error('Inicia sesión con "node scripts/cloudflare.mjs login" y vuelve a intentarlo.'); process.exit(1); }
console.log('Define la contraseña del administrador (mínimo 12 caracteres). Wrangler la guarda como secreto remoto.');
if (await run(['secret','put','ADMIN_PASSWORD']) !== 0) process.exit(1);
process.exitCode = await run(['deploy']);
