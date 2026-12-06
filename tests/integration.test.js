import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { build } from 'esbuild';
import { performance } from 'node:perf_hooks';

const origin = 'http://localhost';
const password = 'integration-test-only-password';
await mkdir('.wrangler/test', { recursive: true });
await build({
  entryPoints: ['src/worker.js'],
  outfile: '.wrangler/test/worker.mjs',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  external: ['cloudflare:workers'],
});

function client(mf) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async request(path, data, extra = {}) {
      const r = await mf.dispatchFetch(origin + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: {
          Origin: origin,
          Cookie: cookie,
          ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...extra,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const setCookie = r.headers.get('Set-Cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      return { status: r.status, headers: r.headers, data: await r.json() };
    },
  };
}

test('partida completa con 60 jugadores y 60 WebSockets reales del runtime sin inundación de broadcasts', { timeout: 60000 }, async () => {
  const mf = new Miniflare({
    scriptPath: '.wrangler/test/worker.mjs',
    modules: true,
    compatibilityDate: '2026-08-01',
    bindings: { ADMIN_PASSWORD: password },
    durableObjects: { GAME: { className: 'GameRoom', useSQLite: true } },
  });
  const sockets = [];
  try {
    const host = client(mf), outsider = client(mf);
    const sessionRes = await outsider.request('/api/session');
    assert.equal(sessionRes.status, 200);
    assert.ok(sessionRes.headers.get('Content-Security-Policy').includes("connect-src 'self' ws://localhost"));

    assert.equal((await outsider.request('/api/admin/quizzes')).status, 401);
    assert.equal((await host.request('/api/login', { password })).status, 200);
    const all = await host.request('/api/admin/quizzes');
    assert.equal(all.data.quizzes.length, 1);

    const draft = structuredClone(all.data.quizzes[0]);
    delete draft.id;
    draft.title = 'Prueba 60 jugadores';
    draft.questions = draft.questions.slice(0, 2);
    const saved = await host.request('/api/admin/quizzes', draft);
    assert.equal(saved.status, 200);
    const id = saved.data.quiz.id;

    const started = await host.request('/api/admin/start', { id });
    assert.equal(started.status, 200);
    assert.equal(started.data.state.room.phase, 'lobby');
    assert.equal((await host.request('/api/admin/start', { id })).status, 409);
    assert.equal((await outsider.request('/api/join', { name: 'p.u.t.a', animal: 'cat' })).status, 400);

    const players = Array.from({ length: 60 }, () => client(mf));
    const start = performance.now();
    const joins = await Promise.all(players.map((p, i) => p.request('/api/join', { name: 'Jugador ' + (i + 1), animal: ['fox', 'frog', 'panda'][i % 3] })));
    assert.ok(joins.every(r => r.status === 200 && r.data.state?.room?.me?.name));
    const extra = client(mf);
    assert.equal((await extra.request('/api/join', { name: 'Jugador extra', animal: 'bear' })).status, 409);

    const snapshots = Array(60).fill(null);
    const playerMsgCounts = Array(60).fill(0);
    for (let i = 0; i < players.length; i++) {
      const response = await mf.dispatchFetch(origin + '/api/ws?role=player', {
        headers: { Origin: origin, Cookie: players[i].cookie, Upgrade: 'websocket' },
      });
      assert.equal(response.status, 101);
      const ws = response.webSocket;
      sockets.push(ws);
      ws.addEventListener('message', e => {
        if (e.data !== 'pong') {
          snapshots[i] = JSON.parse(e.data);
          playerMsgCounts[i]++;
        }
      });
      ws.accept();
    }

    const displayWsRes = await mf.dispatchFetch(origin + '/api/ws?role=display', {
      headers: { Origin: origin, Upgrade: 'websocket' },
    });
    assert.equal(displayWsRes.status, 101);
    const displayWs = displayWsRes.webSocket;
    sockets.push(displayWs);
    let displayMsgCount = 0;
    displayWs.addEventListener('message', e => { if (e.data !== 'pong') displayMsgCount++; });
    displayWs.accept();

    async function action(actionName) {
      const current = (await host.request('/api/state?role=admin')).data.room;
      return host.request('/api/admin/action', {
        action: actionName,
        roomId: current.id,
        round: current.round,
        version: current.version,
      });
    }

    // Rechaza versión obsoleta en /api/admin/action
    const beforeLock = (await host.request('/api/state?role=admin')).data.room;
    assert.equal((await host.request('/api/admin/action', { action: 'lock', roomId: beforeLock.id, round: beforeLock.round, version: beforeLock.version })).status, 200);
    assert.equal((await host.request('/api/admin/action', { action: 'lock', roomId: beforeLock.id, round: beforeLock.round, version: beforeLock.version })).status, 409);
    assert.equal((await action('lock')).status, 200);

    // Modificar el original no debe cambiar la copia que ya se está jugando.
    const modified = saved.data.quiz;
    modified.questions[0].text = 'Pregunta modificada después de lanzar';
    assert.equal((await host.request('/api/admin/quizzes', modified)).status, 200);

    const qAction = await action('question');
    assert.equal(qAction.status, 200);
    assert.equal(qAction.data.state.room.phase, 'question');

    const current = (await players[0].request('/api/state')).data.room;
    const display = (await outsider.request('/api/state?role=display')).data.room;
    assert.notEqual(display.question.text, modified.questions[0].text);
    assert.equal(display.question.correct, undefined);
    assert.equal(current.question, undefined);

    // Reinicia contadores antes de las 60 respuestas concurrentes
    playerMsgCounts.fill(0);
    displayMsgCount = 0;
    const answerStart = performance.now();
    const answers = await Promise.all(players.map((p, i) => p.request('/api/answer', { round: current.round, choice: i % 4 })));
    assert.ok(answers.every(r => r.status === 200 && r.data.state?.room?.me?.answered));
    const answerMs = performance.now() - answerStart;
    await new Promise(r => setTimeout(r, 50));

    // Durante question los jugadores NO reciben 60 broadcasts intermedios; solo reciben el cambio a closed
    assert.ok(playerMsgCounts.every(c => c <= 2), 'Demasiados broadcasts a jugadores: ' + Math.max(...playerMsgCounts));
    assert.ok(displayMsgCount >= 10, 'Display debería recibir actualizaciones de progreso');

    assert.equal((await players[0].request('/api/answer', { round: current.round, choice: 0 })).status, 409);
    const after = (await host.request('/api/state?role=admin')).data.room;
    assert.equal(after.phase, 'closed');
    assert.equal(after.answerCount, 60);
    assert.equal((await action('reveal')).status, 200);
    const results = (await outsider.request('/api/state?role=display')).data.room;
    assert.deepEqual(results.question.counts, [15, 15, 15, 15]);
    assert.equal(results.question.correct, 1);
    assert.equal((await action('leaderboard')).status, 200);
    const board = (await outsider.request('/api/state?role=display')).data.room;
    assert.equal(board.phase, 'leaderboard');
    assert.equal(board.leaderboard.length, 5);
    assert.ok(board.leaderboard.every((p, i, allList) => i === 0 || allList[i - 1].score >= p.score));
    const personal = (await players[0].request('/api/state')).data.room;
    assert.ok(personal.me.rank >= 1);
    assert.equal(personal.leaderboard, undefined);

    assert.equal((await action('question')).status, 200);
    const next = (await players[0].request('/api/state')).data.room;
    assert.notEqual(next.round, current.round);
    assert.equal((await players[0].request('/api/answer', { round: current.round, choice: 1 })).status, 409);
    assert.equal((await players[0].request('/api/answer', { round: next.round, choice: 2 })).status, 200);

    // Recargar recupera identidad y la respuesta guardada.
    const reloaded = (await players[0].request('/api/state')).data.room;
    assert.equal(reloaded.me.name, 'Jugador 1');
    assert.equal(reloaded.me.answered, true);
    assert.equal((await action('close')).status, 200);
    assert.equal((await action('reveal')).status, 200);
    assert.equal((await action('podium')).status, 200);
    assert.deepEqual((await outsider.request('/api/state?role=display')).data.room.podium, [null, null, null]);
    assert.equal((await outsider.request('/api/state?role=display')).data.room.fullRanking, undefined);
    assert.equal((await host.request('/api/state?role=admin')).data.room.fullRanking.length, 60);

    for (const index of [2, 1, 0]) {
      assert.equal((await action('podium-next')).status, 200);
      assert.ok((await outsider.request('/api/state?role=display')).data.room.podium[index]);
    }
    const until = Date.now() + 3000;
    while (!snapshots.every(s => s?.room?.revealed === 3) && Date.now() < until) await new Promise(r => setTimeout(r, 20));
    assert.ok(snapshots.every(s => s?.room?.revealed === 3));
    assert.ok(snapshots.every(s => !s.room.question && !s.room.players));

    console.log('60 entradas y conexiones + partida: ' + Math.round(performance.now() - start) + ' ms; 60 respuestas concurrentes: ' + Math.round(answerMs) + ' ms (runtime local).');
    assert.equal((await action('end')).status, 200);
    assert.equal((await players[0].request('/api/state')).data.room, null);
    assert.equal((await host.request('/api/logout', {})).status, 200);
    assert.equal((await host.request('/api/admin/quizzes')).status, 401);
    assert.equal((await outsider.request('/api/login', { password }, { Origin: 'https://otro.example' })).status, 403);
  } finally {
    for (const ws of sockets) {
      try { ws.close(); } catch {}
    }
    await mf.dispose();
  }
});

test('el servidor cierra por tiempo, expulsa con código 4002 y bloqueo de apodo, permite entrada tardía y admite 50 cuestionarios', { timeout: 30000 }, async () => {
  const mf = new Miniflare({
    scriptPath: '.wrangler/test/worker.mjs',
    modules: true,
    compatibilityDate: '2026-08-01',
    bindings: { ADMIN_PASSWORD: password },
    durableObjects: { GAME: { className: 'GameRoom', useSQLite: true } },
  });
  const sockets = [];
  let bCloseCode = null;
  try {
    const host = client(mf);
    await host.request('/api/login', { password });
    const q = (await host.request('/api/admin/quizzes')).data.quizzes[0];
    q.questions = Array.from({ length: 100 }, (_, i) => ({
      text: 'Pregunta ' + i + ' ' + 'x'.repeat(250),
      options: ['a'.repeat(150), 'b'.repeat(150), 'c'.repeat(150), 'd'.repeat(150)],
      correct: 0,
      seconds: 5,
      image: 'https://example.com/' + 'x'.repeat(1500) + '.jpg',
    }));
    assert.equal((await host.request('/api/admin/quizzes', q)).status, 200);
    assert.equal((await host.request('/api/admin/quizzes')).data.quizzes[0].questions.length, 100);

    // Guardar hasta 50 cuestionarios en SQLite
    for (let i = 1; i < 50; i++) {
      const extraQuiz = { title: 'Quiz ' + i, description: '', questions: [q.questions[0]] };
      assert.equal((await host.request('/api/admin/quizzes', extraQuiz)).status, 200);
    }
    assert.equal((await host.request('/api/admin/quizzes')).data.quizzes.length, 50);
    assert.equal((await host.request('/api/admin/quizzes', { title: 'Quiz 51', description: '', questions: [q.questions[0]] })).status, 400);

    await host.request('/api/admin/start', { id: q.id });
    const a = client(mf), b = client(mf), late = client(mf);
    await a.request('/api/join', { name: 'Lince', animal: 'fox' });
    await b.request('/api/join', { name: 'Nutria', animal: 'cat' });

    const bWsRes = await mf.dispatchFetch(origin + '/api/ws?role=player', {
      headers: { Origin: origin, Cookie: b.cookie, Upgrade: 'websocket' },
    });
    const bWs = bWsRes.webSocket;
    sockets.push(bWs);
    bWs.addEventListener('close', e => { bCloseCode = e.code; });
    bWs.accept();

    let r = (await host.request('/api/state?role=admin')).data.room;
    const kickRes = await host.request('/api/admin/kick', { id: r.players[1].id, roomId: r.id });
    assert.equal(kickRes.status, 200);
    assert.ok(kickRes.data.state.room.players.length === 1);
    assert.equal((await b.request('/api/state')).data.room.me, undefined);

    // El apodo expulsado queda bloqueado para la partida
    const bRetry = client(mf);
    assert.equal((await bRetry.request('/api/join', { name: 'nútría', animal: 'cat' })).status, 403);

    // La cookie de la sesión expulsada también queda bloqueada aunque cambie de apodo
    const bCookieRetry = await b.request('/api/join', { name: 'OtroApodo', animal: 'bear' });
    assert.equal(bCookieRetry.status, 403);
    assert.equal(bCookieRetry.data.error, 'Has sido expulsado de esta partida.');

    // Lanzar pregunta y comprobar entrada tardía + salto de clasificación + expiración por tiempo
    r = (await host.request('/api/admin/action', { action: 'question', roomId: r.id, round: r.round, version: r.version })).data.state.room;
    r = (await host.request('/api/admin/action', { action: 'lock', roomId: r.id, round: r.round, version: r.version })).data.state.room;
    assert.equal(r.accepting, true);
    assert.equal((await late.request('/api/join', { name: 'Tardón', animal: 'owl' })).status, 200);

    await new Promise(resolve => setTimeout(resolve, 5100));
    r = (await host.request('/api/state?role=admin')).data.room;
    assert.equal(r.phase, 'closed');
    assert.equal((await a.request('/api/answer', { round: r.round, choice: 0 })).status, 409);
    r = (await host.request('/api/admin/action', { action: 'reveal', roomId: r.id, round: r.round, version: r.version })).data.state.room;
    // Saltar leaderboard directamente a siguiente pregunta
    r = (await host.request('/api/admin/action', { action: 'question', roomId: r.id, round: r.round, version: r.version })).data.state.room;
    assert.equal(r.questionNumber, 2);

    // Expulsar a todos durante question NO debe cerrar automáticamente la sala a closed (0 activos)
    for (const p of r.players) {
      await host.request('/api/admin/kick', { id: p.id, roomId: r.id });
    }
    const zeroState = (await host.request('/api/state?role=admin')).data.room;
    assert.equal(zeroState.playerCount, 0);
    assert.equal(zeroState.phase, 'question');
  } finally {
    for (const ws of sockets) {
      try { ws.close(); } catch {}
    }
    await mf.dispose();
  }
  assert.equal(bCloseCode, 4002);
});

test('extiende +10 s en vivo, reinicia desde el podio y devuelve 404 si se borra el cuestionario', { timeout: 30000 }, async () => {
  const mf = new Miniflare({
    scriptPath: '.wrangler/test/worker.mjs',
    modules: true,
    compatibilityDate: '2026-08-01',
    bindings: { ADMIN_PASSWORD: password },
    durableObjects: { GAME: { className: 'GameRoom', useSQLite: true } },
  });
  try {
    const host = client(mf), a = client(mf), b = client(mf);
    assert.equal((await host.request('/api/login', { password })).status, 200);
    const saved = await host.request('/api/admin/quizzes', {
      title: 'Partida reiniciable',
      description: 'Prueba extend y restart',
      scoring: 'fixed',
      questions: [{ text: '¿Pregunta única?', options: ['A', 'B', 'C', 'D'], correct: 0, seconds: 20, image: '' }],
    });
    assert.equal(saved.status, 200);
    const quizId = saved.data.quiz.id;

    const startRes = await host.request('/api/admin/start', { id: quizId });
    assert.equal(startRes.status, 200);
    assert.equal((await a.request('/api/join', { name: 'Lince', animal: 'fox' })).status, 200);

    let room = (await host.request('/api/state?role=admin')).data.room;
    const act = action => host.request('/api/admin/action', { action, roomId: room.id, round: room.round, version: room.version });

    room = (await act('question')).data.state.room;
    const deadlineBefore = room.deadline;
    const versionBefore = room.version;

    const extRes = await act('extend');
    assert.equal(extRes.status, 200);
    room = extRes.data.state.room;
    assert.equal(room.deadline, deadlineBefore + 10000);
    assert.equal(room.version, versionBefore + 1);

    room = (await act('close')).data.state.room;
    room = (await act('reveal')).data.state.room;
    room = (await act('podium')).data.state.room;
    const firstRoomId = room.id;

    const restartRes = await act('restart');
    assert.equal(restartRes.status, 200);
    room = restartRes.data.state.room;
    assert.equal(room.phase, 'lobby');
    assert.equal(room.playerCount, 0);
    assert.equal(room.version, 0);
    assert.notEqual(room.id, firstRoomId);
    assert.equal(room.quizId, quizId);

    // La sala reiniciada permite jugar otra partida completa
    assert.equal((await b.request('/api/join', { name: 'Nutria', animal: 'cat' })).status, 200);
    room = (await host.request('/api/state?role=admin')).data.room;
    room = (await act('question')).data.state.room;
    room = (await act('close')).data.state.room;
    room = (await act('reveal')).data.state.room;
    room = (await act('podium')).data.state.room;

    // Si el cuestionario original se borra antes de reiniciar, restart devuelve 404 sin destruir el podio
    assert.equal((await host.request('/api/admin/delete', { id: quizId })).status, 200);
    const missingRestart = await act('restart');
    assert.equal(missingRestart.status, 404);
    const intact = (await host.request('/api/state?role=admin')).data.room;
    assert.equal(intact.phase, 'podium');
    assert.equal(intact.playerCount, 1);
  } finally {
    await mf.dispose();
  }
});

test('migra automáticamente documentos KV legados con más de 128 claves a SQLite', { timeout: 30000 }, async () => {
  const legacyDir = '.wrangler/test/legacy-do';
  await rm(legacyDir, { recursive: true, force: true });
  let seeder = null;
  let mf = null;
  try {
    const legacyQuiz = {
      id: 'legacy-quiz-1',
      title: 'Cuestionario legado',
      description: 'Migrado desde bloques KV antiguos',
      scoring: 'speed',
      updatedAt: 1000,
      questions: [{
        text: '¿Pregunta legada de más de ciento treinta y cinco bytes? ' + 'x'.repeat(160),
        options: ['Uno', 'Dos', 'Tres', 'Cuatro'],
        correct: 1,
        seconds: 20,
        image: '',
      }],
    };
    const legacyRoom = {
      id: 'legacy-room-1',
      quizId: legacyQuiz.id,
      quiz: legacyQuiz,
      phase: 'lobby',
      accepting: true,
      index: -1,
      players: [
        { id: 'p1', name: 'Lince', animal: 'fox', joinedAt: 1001, score: 0, totalMs: 0, answers: {}, kicked: false },
        { id: 'p2', name: 'Nutria', animal: 'cat', joinedAt: 1002, score: 0, totalMs: 0, answers: {}, kicked: false },
      ],
      bannedNames: [],
      bannedTokens: [],
      version: 1,
      startedAt: null,
      deadline: null,
      revealed: 0,
      createdAt: Date.now(),
    };

    const seederScript = `
      import { DurableObject } from 'cloudflare:workers';
      export class GameRoom extends DurableObject {
        async fetch(request) {
          const { legacyQuiz, legacyRoom } = await request.json();
          const encoder = new TextEncoder();
          const quizBytes = encoder.encode(JSON.stringify([legacyQuiz]));
          const roomBytes = encoder.encode(JSON.stringify(legacyRoom));
          const entries = new Map();
          entries.set('quizzes:parts', 135);
          for (let i = 0; i < 135; i++) {
            const start = Math.floor(i * quizBytes.length / 135);
            const end = Math.floor((i + 1) * quizBytes.length / 135);
            entries.set('quizzes:' + i, quizBytes.slice(start, end));
          }
          entries.set('room:parts', 2);
          const mid = Math.floor(roomBytes.length / 2);
          entries.set('room:0', roomBytes.slice(0, mid));
          entries.set('room:1', roomBytes.slice(mid));
          entries.set('sessions', []);
          entries.set('loginAttempts', {});
          const pairs = [...entries.entries()];
          for (let i = 0; i < pairs.length; i += 128) {
            await this.ctx.storage.put(Object.fromEntries(pairs.slice(i, i + 128)));
          }
          return Response.json({ ok: true });
        }
      }
      export default {
        fetch(request, env) {
          return env.GAME.getByName('single-room').fetch(request);
        }
      };
    `;

    seeder = new Miniflare({
      script: seederScript,
      modules: true,
      compatibilityDate: '2026-08-01',
      durableObjects: { GAME: { className: 'GameRoom', useSQLite: true } },
      durableObjectsPersist: legacyDir,
    });
    const seedRes = await seeder.dispatchFetch(origin + '/seed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ legacyQuiz, legacyRoom }),
    });
    assert.equal(seedRes.status, 200);
    await seeder.dispose();
    seeder = null;

    mf = new Miniflare({
      scriptPath: '.wrangler/test/worker.mjs',
      modules: true,
      compatibilityDate: '2026-08-01',
      bindings: { ADMIN_PASSWORD: password },
      durableObjects: { GAME: { className: 'GameRoom', useSQLite: true } },
      durableObjectsPersist: legacyDir,
    });

    const displayRes = await client(mf).request('/api/state?role=display');
    assert.equal(displayRes.status, 200);
    assert.equal(displayRes.data.room.title, legacyQuiz.title);
    assert.equal(displayRes.data.room.playerCount, 2);

    const host = client(mf);
    assert.equal((await host.request('/api/login', { password })).status, 200);
    const quizzesRes = await host.request('/api/admin/quizzes');
    assert.equal(quizzesRes.status, 200);
    assert.equal(quizzesRes.data.quizzes.length, 1);
    assert.deepEqual(quizzesRes.data.quizzes[0], legacyQuiz);
  } finally {
    if (seeder) await seeder.dispose();
    if (mf) await mf.dispose();
    await rm(legacyDir, { recursive: true, force: true });
  }
});

test('aplica backoff progresivo en /api/login y límite de velocidad en /api/join', { timeout: 30000 }, async () => {
  const mf = new Miniflare({
    scriptPath: '.wrangler/test/worker.mjs',
    modules: true,
    compatibilityDate: '2026-08-01',
    bindings: { ADMIN_PASSWORD: password },
    durableObjects: { GAME: { className: 'GameRoom', useSQLite: true } },
  });
  try {
    const host = client(mf);
    assert.equal((await host.request('/api/login', { password })).status, 200);
    const quizzes = (await host.request('/api/admin/quizzes')).data.quizzes;
    assert.equal((await host.request('/api/admin/start', { id: quizzes[0].id })).status, 200);

    for (let i = 0; i < 5; i++) {
      const fail = await client(mf).request(
        '/api/login',
        { password: 'incorrecta-password-123' },
        { 'CF-Connecting-IP': '198.51.100.10' },
      );
      assert.equal(fail.status, 401);
    }
    const blockedLogin = await client(mf).request(
      '/api/login',
      { password: 'incorrecta-password-123' },
      { 'CF-Connecting-IP': '198.51.100.10' },
    );
    assert.equal(blockedLogin.status, 429);

    for (let i = 0; i < 90; i++) {
      const joinRes = await client(mf).request(
        '/api/join',
        { name: 'Invitado', animal: 'fox' },
        { 'CF-Connecting-IP': '198.51.100.20' },
      );
      assert.notEqual(joinRes.status, 429);
    }
    const rateLimitedJoin = await client(mf).request(
      '/api/join',
      { name: 'Invitado', animal: 'fox' },
      { 'CF-Connecting-IP': '198.51.100.20' },
    );
    assert.equal(rateLimitedJoin.status, 429);
  } finally {
    await mf.dispose();
  }
});
