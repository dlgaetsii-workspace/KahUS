import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GameError,
  validName,
  validateQuiz,
  newRoom,
  addPlayer,
  advanceRoom,
  recordAnswer,
  publicState,
  prepareBroadcastState,
  rankPlayers,
  exampleQuizzes,
  pointsFor,
  nameKey,
} from '../src/core.js';

const quiz = () => structuredClone(exampleQuizzes()[0]);

test('el filtro normaliza acentos, separadores, mayúsculas y sustituciones sin falsos positivos', () => {
  for (const name of ['GILIPOLLAS', 'p.u.t.a', 'p u t a', 'J0d3r', 'Márícón', 'hijo de puta', 'c.o.ñ.o', 'sh1t', 'el_pene', 'mi-pene', 'coño']) {
    assert.throws(() => validName(name), /permitido/, name);
  }
  for (const ok of ['Economía', 'Icono', 'Desconocido', 'Penélope', 'Computadora', 'Diputado', 'Peña', 'Reputación']) {
    assert.equal(validName(ok), ok, ok);
  }
  assert.equal(validName('  Lince  Azul '), 'Lince Azul');
  assert.throws(() => validName('<script>'), /letras/);
});

test('valida cuatro opciones, tiempo, respuesta correcta, null e imagen HTTPS con número de pregunta', () => {
  assert.equal(validateQuiz(quiz()).questions.length, 5);
  const q = quiz();
  q.questions[0].image = 'javascript:alert(1)';
  assert.throws(() => validateQuiz(q), /Pregunta 1:.*HTTPS/);
  q.questions[0].image = '';
  q.questions[1].seconds = 0;
  assert.throws(() => validateQuiz(q), /Pregunta 2:.*tiempo/);
  const qNull = quiz();
  qNull.questions[0].options[2] = null;
  assert.throws(() => validateQuiz(qNull), /Pregunta 1:/);
});

test('la partida usa una copia y bloquea apodos repetidos, expulsados y jugadores 61+', () => {
  const q = quiz(), r = newRoom(q, 1000);
  q.questions[0].text = 'Cambio';
  assert.notEqual(r.quiz.questions[0].text, 'Cambio');
  addPlayer(r, 'Lince', 'fox', 1001);
  assert.throws(() => addPlayer(r, 'Línce', 'cat'), /uso/);
  r.bannedNames.push(nameKey('Troll'));
  assert.throws(() => addPlayer(r, 'tróll', 'cat'), /expulsado/);
  for (let i = 1; i < 60; i++) addPlayer(r, 'Jugador ' + i, 'frog', 1001 + i);
  assert.throws(() => addPlayer(r, 'Jugador extra', 'bear'), /completa/);
});

test('solo acepta una respuesta, puntúa rapidez y no revela la solución antes de tiempo', () => {
  const r = newRoom(quiz(), 1000);
  const a = addPlayer(r, 'Lince', 'fox', 1001), b = addPlayer(r, 'Nutria', 'cat', 1002);
  advanceRoom(r, 'question', 2000);
  const round = r.id + ':0';
  recordAnswer(r, a, round, 1, 3000);
  assert.equal(a.score, 975);
  assert.equal(r.phase, 'question');
  assert.throws(() => recordAnswer(r, a, round, 0, 3001), /guardada/);
  assert.equal(publicState(r, 'player', a.id).room.question, undefined);
  assert.equal(publicState(r, 'player', a.id).room.me.correct, undefined);
  assert.equal(publicState(r, 'player', a.id).room.me.score, 0);
  assert.equal(publicState(r, 'display').room.question.correct, undefined);
  recordAnswer(r, b, round, 1, 4000);
  assert.equal(r.phase, 'closed');
  advanceRoom(r, 'reveal');
  assert.equal(publicState(r, 'display').room.question.correct, 1);
  assert.equal(rankPlayers(r)[0].id, a.id);
  // state.players mantiene orden estable de entrada (joinedAt) aunque cambien las puntuaciones
  assert.deepEqual(publicState(r, 'admin').room.players.map(p => p.id), [a.id, b.id]);
  assert.equal(pointsFor(20000, 20000), 500);
});

test('permite entrada tardía opcional y mantiene version monotónica y salto de clasificación', () => {
  const r = newRoom(quiz(), 1000);
  const a = addPlayer(r, 'Lince', 'fox', 1001);
  const v0 = r.version;
  advanceRoom(r, 'question', 2000);
  assert.ok(r.version > v0);
  assert.equal(r.accepting, false);
  advanceRoom(r, 'lock');
  assert.equal(r.accepting, true);
  const late = addPlayer(r, 'Tardón', 'owl', 2500);
  assert.equal(late.score, 0);
  advanceRoom(r, 'close');
  advanceRoom(r, 'reveal');
  // Salto directo desde results a la siguiente pregunta
  advanceRoom(r, 'question', 5000);
  assert.equal(r.index, 1);
  assert.equal(r.phase, 'question');
  assert.equal(r.accepting, true);
});

test('rechaza respuestas tardías o de otra ronda y exige revelar antes de avanzar', () => {
  const r = newRoom(quiz());
  const p = addPlayer(r, 'Lince', 'fox');
  advanceRoom(r, 'question', 1000);
  assert.throws(() => recordAnswer(r, p, 'otra ronda', 1, 2000), /terminado/);
  assert.throws(() => recordAnswer(r, p, r.id + ':0', 1, 21000), /cerrado/);
  assert.throws(() => advanceRoom(r, 'question'), /revela/);
});

test('el podio oculta los tres puestos, revela tercero, segundo, primero e incluye fullRanking para admin', () => {
  const q = quiz();
  q.questions = [q.questions[0]];
  const r = newRoom(q, 1000);
  for (const [i, n] of ['Lince', 'Nutria', 'Tejon'].entries()) addPlayer(r, n, 'fox', 1000 + i);
  advanceRoom(r, 'question', 2000);
  advanceRoom(r, 'close');
  advanceRoom(r, 'reveal');
  advanceRoom(r, 'podium');
  assert.throws(() => advanceRoom(r, 'lock'), /podio/);
  assert.deepEqual(publicState(r, 'display').room.podium, [null, null, null]);
  assert.equal(publicState(r, 'display').room.fullRanking, undefined);
  assert.equal(publicState(r, 'admin').room.fullRanking.length, 3);
  advanceRoom(r, 'podium-next');
  assert.ok(publicState(r, 'display').room.podium[2]);
  assert.equal(publicState(r, 'display').room.podium[0], null);
  advanceRoom(r, 'podium-next');
  advanceRoom(r, 'podium-next');
  assert.ok(publicState(r, 'display').room.podium[0]);
  const prepared = prepareBroadcastState(r);
  assert.equal(JSON.parse(prepared.forSocket('admin')).room.fullRanking.length, 3);
  assert.equal(JSON.parse(prepared.forSocket('player', r.players[0].id)).room.me.name, 'Lince');
});

test('newRoom inicializa quizId y bannedTokens y solo admin recibe quizId', () => {
  const q = quiz();
  const r = newRoom(q, 1000);
  assert.equal(r.quizId, q.id);
  assert.deepEqual(r.bannedTokens, []);
  const p = addPlayer(r, 'Lince', 'fox', 1001);
  assert.equal(publicState(r, 'admin').room.quizId, q.id);
  assert.equal(publicState(r, 'display').room.quizId, undefined);
  assert.equal(publicState(r, 'player', p.id).room.quizId, undefined);

  const sinId = quiz();
  delete sinId.id;
  assert.equal(newRoom(sinId, 1000).quizId, null);
});

test('extend añade 10 s solo en question, recalcula puntos con la duración efectiva y respeta el tope', () => {
  const r = newRoom(quiz(), 1000);
  const a = addPlayer(r, 'Lince', 'fox', 1001);
  assert.throws(() => advanceRoom(r, 'extend'), err => err instanceof GameError && err.status === 409);

  advanceRoom(r, 'question', 2000);
  const v0 = r.version;
  const d0 = r.deadline;
  assert.equal(d0, 22000);

  advanceRoom(r, 'extend');
  assert.equal(r.deadline, 32000);
  assert.equal(r.version, v0 + 1);

  // Duración efectiva = 32000 - 2000 = 30000 ms; a los 15000 ms corresponde el 50 % del tramo variable (750 pts)
  recordAnswer(r, a, `${r.id}:0`, 1, 17000);
  assert.equal(a.score, 750);
  assert.equal(r.phase, 'closed');
  assert.throws(() => advanceRoom(r, 'extend'), err => err instanceof GameError && err.status === 409);

  advanceRoom(r, 'reveal');
  assert.throws(() => advanceRoom(r, 'extend'), err => err instanceof GameError && err.status === 409);

  // Tope baseDuration + 120000 (12 extensiones de 10 s para pregunta de 20 s)
  advanceRoom(r, 'question', 40000);
  for (let i = 0; i < 12; i++) advanceRoom(r, 'extend');
  assert.equal(r.deadline, 40000 + 20000 + 120000);
  assert.throws(() => advanceRoom(r, 'extend'), err => err instanceof GameError && err.status === 409);

  // Tope absoluto de 300000 ms incluso si baseDuration + 120000 lo superase
  const qLong = quiz();
  qLong.questions[0].seconds = 240;
  const rLong = newRoom(qLong, 1000);
  addPlayer(rLong, 'Lince', 'fox', 1001);
  advanceRoom(rLong, 'question', 5000);
  for (let i = 0; i < 6; i++) advanceRoom(rLong, 'extend');
  assert.equal(rLong.deadline, 5000 + 300000);
  assert.throws(() => advanceRoom(rLong, 'extend'), err => err instanceof GameError && err.status === 409);
});

test('validateQuiz y recordAnswer soportan modo de puntuación speed y fixed', () => {
  const sinScoring = quiz();
  delete sinScoring.scoring;
  assert.equal(validateQuiz(sinScoring).scoring, 'speed');

  const conVacio = quiz();
  conVacio.scoring = '';
  assert.equal(validateQuiz(conVacio).scoring, 'speed');

  const conFixed = quiz();
  conFixed.scoring = 'fixed';
  assert.equal(validateQuiz(conFixed).scoring, 'fixed');

  const invalido = quiz();
  invalido.scoring = 'fija';
  assert.throws(() => validateQuiz(invalido), err => err instanceof GameError && err.status === 400);

  // Modo fixed: 1000 puntos exactos sin importar rapidez, 0 si falla
  const rFixed = newRoom(validateQuiz(conFixed), 1000);
  const rapido = addPlayer(rFixed, 'Lince', 'fox', 1001);
  const lento = addPlayer(rFixed, 'Nutria', 'cat', 1002);
  const fallo = addPlayer(rFixed, 'Tejon', 'owl', 1003);
  advanceRoom(rFixed, 'question', 2000);
  recordAnswer(rFixed, rapido, `${rFixed.id}:0`, 1, 2100);
  recordAnswer(rFixed, lento, `${rFixed.id}:0`, 1, 21500);
  recordAnswer(rFixed, fallo, `${rFixed.id}:0`, 0, 2200);
  assert.equal(rapido.score, 1000);
  assert.equal(lento.score, 1000);
  assert.equal(fallo.score, 0);

  // Modo speed (y ausente por defecto): mantiene fórmula 500–1000
  const rDefault = newRoom(sinScoring, 1000);
  const pSlow = addPlayer(rDefault, 'Lince', 'fox', 1001);
  advanceRoom(rDefault, 'question', 2000);
  recordAnswer(rDefault, pSlow, `${rDefault.id}:0`, 1, 12000);
  assert.equal(pSlow.score, 750);
});
