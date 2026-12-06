import { existsSync } from 'node:fs';

export function checkEnvironment({ requireModules = true } = {}) {
  const major = Number(process.versions.node.split('.')[0]);
  if (!Number.isFinite(major) || major < 22) {
    console.error(`Se requiere Node.js 22 o superior (tienes ${process.versions.node}). Descárgalo gratis desde https://nodejs.org/`);
    process.exit(1);
  }
  if (requireModules && (!existsSync('node_modules') || !existsSync('node_modules/wrangler/bin/wrangler.js'))) {
    console.error('Faltan las dependencias del proyecto. Ejecuta primero "npm install" en esta carpeta.');
    process.exit(1);
  }
}
