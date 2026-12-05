
// Comprobaciones HTTP contra el servidor de QA local ya arrancado.
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:8787';
for (const path of ['/', '/admin', '/pantalla', '/jugar']) {
  const r = await fetch(origin+path,{redirect:'manual'});
  assert.equal(r.status,200,path);
  assert.ok((await r.text()).includes('id="app"'));
  assert.ok(r.headers.get('Content-Security-Policy').includes("frame-ancestors 'none'"));
}
for (const path of ['/app.js','/styles.css','/vendor/qrcode.js','/favicon.svg']) {
  const r = await fetch(origin+path,{redirect:'manual'});assert.equal(r.status,200,path);
}
assert.equal((await fetch(origin+'/src/worker.js')).status,404);
assert.equal((await fetch(origin+'/.dev.vars')).status,404);
const login = await fetch(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password:'preview-local-only-2026'})});
assert.equal(login.status,200);
const cookie = login.headers.get('Set-Cookie').split(';')[0];
const headers = {Origin:origin,Cookie:cookie,'Content-Type':'application/json'};
const state = (await (await fetch(origin+'/api/state?role=admin',{headers})).json()).room;
if (state?.title === 'Prueba de la sala') {
  assert.equal((await fetch(origin+'/api/admin/action',{method:'POST',headers,body:JSON.stringify({action:'end',roomId:state.id,round:state.round})})).status,200);
}
const quizzes = (await (await fetch(origin+'/api/admin/quizzes',{headers})).json()).quizzes;
for (const q of quizzes.filter(q => q.title === 'Prueba de la sala')) {
  assert.equal((await fetch(origin+'/api/admin/delete',{method:'POST',headers,body:JSON.stringify({id:q.id})})).status,200);
}
console.log('Rutas, recursos, cabeceras y limpieza de los datos de QA: correctos.');
