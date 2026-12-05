import { createInterface } from 'node:readline/promises';
import { readFile, writeFile } from 'node:fs/promises';
import { stdin, stdout } from 'node:process';
try {
  if (process.argv.includes('--reset')) { const err = new Error(); err.code = 'ENOENT'; throw err; }
  await readFile('.dev.vars');
  console.log('Ya existe .dev.vars. Edítalo para cambiar la contraseña local.');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const rl = createInterface({ input: stdin, output: stdout });
  console.log('Configuración LOCAL. La contraseña se verá mientras la escribes.');
  const password = await rl.question('Contraseña de administración (mínimo 12 caracteres): ');
  rl.close();
  if (password.length < 12 || /[\r\n]/.test(password)) throw new Error('Usa al menos 12 caracteres.');
  await writeFile('.dev.vars', `ADMIN_PASSWORD=${JSON.stringify(password)}\n`, { flag: process.argv.includes('--reset') ? 'w' : 'wx' });
  console.log('Acceso local configurado. Ejecuta npm run dev.');
}
