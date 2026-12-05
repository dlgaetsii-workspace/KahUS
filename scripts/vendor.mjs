import { mkdir, copyFile } from 'node:fs/promises';
await mkdir('public/vendor', { recursive: true });
await copyFile('node_modules/qrcode-generator/dist/qrcode.js', 'public/vendor/qrcode.js');
// La cabecera del archivo conserva el aviso de copyright y la licencia MIT.
