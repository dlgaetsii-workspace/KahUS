import { createInterface } from 'node:readline/promises';
import { readFile, writeFile } from 'node:fs/promises';
import { stdin, stdout } from 'node:process';
import { checkEnvironment } from './env-check.mjs';

checkEnvironment({ requireModules: false });

function formatDevVar(password) {
  if (!password.includes("'")) return `ADMIN_PASSWORD='${password}'\n`;
  if (!/^\s|\s$|#/.test(password)) return `ADMIN_PASSWORD=${password}\n`;
  return `ADMIN_PASSWORD="${password.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"\n`;
}

try {
  if (process.argv.includes('--reset')) {
    const err = new Error();
    err.code = 'ENOENT';
    throw err;
  }
  await readFile('.dev.vars');
  console.log('Ya existe .dev.vars. Ejecuta "npm run setup -- --reset" si quieres cambiar la contraseña local.');
} catch (error) {
  if (error.code !== 'ENOENT') {
    console.error('No se pudo leer .dev.vars:', error.message);
    process.exit(1);
  }
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    console.log('Configuración LOCAL. La contraseña se verá mientras la escribes.');
    let password = '';
    while (true) {
      password = await rl.question('Contraseña de administración (mínimo 12 caracteres): ');
      if (password.length >= 12 && !/[\r\n]/.test(password)) break;
      console.error('Usa al menos 12 caracteres sin saltos de línea.');
    }
    await writeFile('.dev.vars', formatDevVar(password), { flag: process.argv.includes('--reset') ? 'w' : 'wx' });
    console.log('Acceso local configurado. Ejecuta npm run dev.');
  } catch (err) {
    if (err.code === 'ABORT_ERR' || err.name === 'AbortError') {
      console.log('\nConfiguración cancelada.');
      process.exit(0);
    }
    console.error('No se pudo guardar .dev.vars:', err.message);
    process.exit(1);
  } finally {
    rl.close();
  }
}
