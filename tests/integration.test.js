
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { build } from 'esbuild';
import { performance } from 'node:perf_hooks';
const origin = 'http://localhost';
const password = 'integration-test-only-password';
await mkdir('.wrangler/test', { recursive:true });
await build({ entryPoints:['src/worker.js'], outfile:'.wrangler/test/worker.mjs', bundle:true, format:'esm', platform:'neutral', external:['cloudflare:workers'] });
function client(mf) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async request(path, data, extra={}) {
      const r = await mf.dispatchFetch(origin+path, { method: data === undefined ? 'GET' : 'POST', headers:{ Origin:origin, Cookie:cookie, ...(data === undefined ? {} : {'Content-Type':'application/json'}), ...extra }, body:data === undefined ? undefined : JSON.stringify(data) });
      const setCookie = r.headers.get('Set-Cookie'); if (setCookie) cookie = setCookie.split(';')[0];
      return { status:r.status, data:await r.json() };
    },
  };
}
test('partida completa con 60 jugadores y 60 WebSockets reales del runtime', { timeout:60000 }, async () => {
  const mf = new Miniflare({ scriptPath:'.wrangler/test/worker.mjs', modules:true, compatibilityDate:'2026-08-01', bindings:{ ADMIN_PASSWORD:password }, durableObjects:{ GAME:{className:'GameRoom',useSQLite:true} } });
  const sockets = [];
  try {
    const host = client(mf), outsider = client(mf);
    assert.equal((await outsider.request('/api/admin/quizzes')).status,401);
    assert.equal((await host.request('/api/login',{ password })).status,200);
    const all = await host.request('/api/admin/quizzes'); assert.equal(all.data.quizzes.length,1);
    const draft = structuredClone(all.data.quizzes[0]); delete draft.id; draft.title = 'Prueba 60 jugadores'; draft.questions = draft.questions.slice(0,2);
    const saved = await host.request('/api/admin/quizzes',draft); assert.equal(saved.status,200);
    const id = saved.data.quiz.id;
    assert.equal((await host.request('/api/admin/start',{id})).status,200);
    assert.equal((await host.request('/api/admin/start',{id})).status,409);
    assert.equal((await outsider.request('/api/join',{ name:'p.u.t.a',animal:'cat' })).status,400);
    const players = Array.from({length:60}, () => client(mf));
    const start = performance.now();
    const joins = await Promise.all(players.map((p,i) => p.request('/api/join',{ name:'Jugador '+(i+1), animal:['fox','frog','panda'][i%3] })));
    assert.ok(joins.every(r => r.status === 200));
    const extra = client(mf); assert.equal((await extra.request('/api/join',{name:'Jugador extra',animal:'bear'})).status,409);
    const snapshots = Array(60).fill(null);
    for (let i = 0; i < players.length; i++) {
      const response = await mf.dispatchFetch(origin+'/api/ws?role=player', { headers:{ Origin:origin, Cookie:players[i].cookie, Upgrade:'websocket' } });
      assert.equal(response.status,101); const ws = response.webSocket; sockets.push(ws);
      ws.addEventListener('message',e => { if (e.data !== 'pong') snapshots[i] = JSON.parse(e.data); }); ws.accept();
    }
    async function action(action) {
      const current = (await host.request('/api/state?role=admin')).data.room;
      return host.request('/api/admin/action',{action,roomId:current.id,round:current.round});
    }
    // Modificar el original no debe cambiar la copia que ya se está jugando.
    const modified = saved.data.quiz; modified.questions[0].text = 'Pregunta modificada después de lanzar';
    assert.equal((await host.request('/api/admin/quizzes',modified)).status,200);
    assert.equal((await action('question')).status,200);
    const current = (await players[0].request('/api/state')).data.room;
    const display = (await outsider.request('/api/state?role=display')).data.room;
    assert.notEqual(display.question.text,modified.questions[0].text);
    assert.equal(display.question.correct,undefined); assert.equal(current.question,undefined);
    const answerStart = performance.now();
    const answers = await Promise.all(players.map((p,i) => p.request('/api/answer',{round:current.round,choice:i%4})));
    assert.ok(answers.every(r => r.status === 200));
    const answerMs = performance.now() - answerStart;
    assert.equal((await players[0].request('/api/answer',{round:current.round,choice:0})).status,409);
    const after = (await host.request('/api/state?role=admin')).data.room;
    assert.equal(after.phase,'closed'); assert.equal(after.answerCount,60);
    assert.equal((await action('reveal')).status,200);
    const results = (await outsider.request('/api/state?role=display')).data.room;
    assert.deepEqual(results.question.counts,[15,15,15,15]);
    assert.equal(results.question.correct,1);
    assert.equal((await action('leaderboard')).status,200);
    const board = (await outsider.request('/api/state?role=display')).data.room;
    assert.equal(board.phase,'leaderboard'); assert.equal(board.leaderboard.length,5);
    assert.ok(board.leaderboard.every((p,i,all)=>i===0||all[i-1].score>=p.score));
    const personal = (await players[0].request('/api/state')).data.room;
    assert.ok(personal.me.rank>=1); assert.equal(personal.leaderboard,undefined);
    assert.equal((await action('question')).status,200);
    const next = (await players[0].request('/api/state')).data.room;
    assert.notEqual(next.round,current.round);
    assert.equal((await players[0].request('/api/answer',{round:current.round,choice:1})).status,409);
    assert.equal((await players[0].request('/api/answer',{round:next.round,choice:2})).status,200);
    // Recargar recupera identidad y la respuesta guardada.
    const reloaded = (await players[0].request('/api/state')).data.room;
    assert.equal(reloaded.me.name,'Jugador 1'); assert.equal(reloaded.me.answered,true);
    assert.equal((await action('close')).status,200); assert.equal((await action('reveal')).status,200);
    assert.equal((await action('podium')).status,200);
    assert.deepEqual((await outsider.request('/api/state?role=display')).data.room.podium,[null,null,null]);
    for (const index of [2,1,0]) { assert.equal((await action('podium-next')).status,200); assert.ok((await outsider.request('/api/state?role=display')).data.room.podium[index]); }
    // Espera una vuelta del event loop, con límite, para comprobar la difusión.
    const until = Date.now()+3000;
    while (!snapshots.every(s => s?.room?.revealed === 3) && Date.now()<until) await new Promise(r => setTimeout(r,20));
    assert.ok(snapshots.every(s => s?.room?.revealed === 3));
    assert.ok(snapshots.every(s => !s.room.question && !s.room.players));
    console.log('60 entradas y conexiones + partida: '+Math.round(performance.now()-start)+' ms; 60 respuestas concurrentes: '+Math.round(answerMs)+' ms (runtime local).');
    assert.equal((await action('end')).status,200); assert.equal((await players[0].request('/api/state')).data.room,null);
    assert.equal((await host.request('/api/logout',{})).status,200);
    assert.equal((await host.request('/api/admin/quizzes')).status,401);
    assert.equal((await outsider.request('/api/login',{password},{ Origin:'https://otro.example' })).status,403);
  } finally { for (const ws of sockets) ws.close(); await mf.dispose(); }
});

test('el servidor cierra por tiempo, expulsa sesiones y admite documentos grandes', { timeout:30000 }, async () => {
  const mf = new Miniflare({ scriptPath:'.wrangler/test/worker.mjs', modules:true, compatibilityDate:'2026-08-01', bindings:{ ADMIN_PASSWORD:password }, durableObjects:{ GAME:{className:'GameRoom',useSQLite:true} } });
  try {
    const host = client(mf); await host.request('/api/login',{password});
    const q = (await host.request('/api/admin/quizzes')).data.quizzes[0];
    q.questions = Array.from({length:100}, (_,i) => ({text:'Pregunta '+i+' '+ 'x'.repeat(250),options:['a'.repeat(150),'b'.repeat(150),'c'.repeat(150),'d'.repeat(150)],correct:0,seconds:5,image:'https://example.com/'+ 'x'.repeat(1500)+'.jpg'}));
    assert.equal((await host.request('/api/admin/quizzes',q)).status,200);
    assert.equal((await host.request('/api/admin/quizzes')).data.quizzes[0].questions.length,100);
    await host.request('/api/admin/start',{id:q.id});
    const a = client(mf), b = client(mf); await a.request('/api/join',{name:'Lince',animal:'fox'});await b.request('/api/join',{name:'Nutria',animal:'cat'});
    let r = (await host.request('/api/state?role=admin')).data.room;
    await host.request('/api/admin/kick',{id:r.players[1].id,roomId:r.id});
    assert.equal((await b.request('/api/state')).data.room.me,undefined);
    await host.request('/api/admin/action',{action:'question',roomId:r.id,round:r.round});
    await new Promise(resolve => setTimeout(resolve,5100));
    r = (await host.request('/api/state?role=admin')).data.room;
    assert.equal(r.phase,'closed');
    assert.equal((await a.request('/api/answer',{round:r.round,choice:0})).status,409);
    assert.equal((await host.request('/api/admin/action',{action:'reveal',roomId:r.id,round:r.round})).status,200);
  } finally { await mf.dispose(); }
});
