
import test from 'node:test';
import assert from 'node:assert/strict';
import { validName, validateQuiz, newRoom, addPlayer, advanceRoom, recordAnswer, publicState, rankPlayers, exampleQuizzes, pointsFor } from '../src/core.js';
const quiz = () => structuredClone(exampleQuizzes()[0]);
test('el filtro normaliza acentos, separadores, mayúsculas y sustituciones', () => {
  for (const name of ['GILIPOLLAS','p.u.t.a','J0d3r','Márícón','hijo de puta']) assert.throws(() => validName(name), /permitido/);
  assert.equal(validName('  Lince  Azul '), 'Lince Azul');
  assert.throws(() => validName('<script>'), /letras/);
});
test('valida cuatro opciones, tiempo, respuesta correcta e imagen HTTPS', () => {
  assert.equal(validateQuiz(quiz()).questions.length,5);
  const q = quiz(); q.questions[0].image = 'javascript:alert(1)'; assert.throws(() => validateQuiz(q), /HTTPS/);
  q.questions[0].image = ''; q.questions[0].seconds = 0; assert.throws(() => validateQuiz(q), /tiempo/);
});
test('la partida usa una copia y bloquea apodos repetidos y jugadores 61+', () => {
  const q = quiz(), r = newRoom(q,1000); q.questions[0].text = 'Cambio';
  assert.notEqual(r.quiz.questions[0].text,'Cambio');
  addPlayer(r,'Lince','fox',1001);
  assert.throws(() => addPlayer(r,'Línce','cat'), /uso/);
  for (let i = 1; i < 60; i++) addPlayer(r,'Jugador '+i,'frog',1001+i);
  assert.throws(() => addPlayer(r,'Jugador extra','bear'), /completa/);
});
test('solo acepta una respuesta, puntúa rapidez y no revela la solución antes de tiempo', () => {
  const r = newRoom(quiz(),1000); const a = addPlayer(r,'Lince','fox',1001), b = addPlayer(r,'Nutria','cat',1002);
  advanceRoom(r,'question',2000); const round = r.id+':0';
  recordAnswer(r,a,round,1,3000);
  assert.equal(a.score,975); assert.equal(r.phase,'question');
  assert.throws(() => recordAnswer(r,a,round,0,3001), /guardada/);
  assert.equal(publicState(r,'player',a.id).room.question,undefined);
  assert.equal(publicState(r,'player',a.id).room.me.correct,undefined);
  assert.equal(publicState(r,'player',a.id).room.me.score,0);
  assert.equal(publicState(r,'display').room.question.correct,undefined);
  recordAnswer(r,b,round,1,4000); assert.equal(r.phase,'closed');
  advanceRoom(r,'reveal'); assert.equal(publicState(r,'display').room.question.correct,1);
  assert.equal(rankPlayers(r)[0].id,a.id);
  assert.equal(pointsFor(20000,20000),500);
});
test('rechaza respuestas tardías o de otra ronda y exige revelar antes de avanzar', () => {
  const r = newRoom(quiz()); const p = addPlayer(r,'Lince','fox'); advanceRoom(r,'question',1000);
  assert.throws(() => recordAnswer(r,p,'otra ronda',1,2000), /terminado/);
  assert.throws(() => recordAnswer(r,p,r.id+':0',1,21000), /cerrado/);
  assert.throws(() => advanceRoom(r,'question'), /revela/);
});
test('el podio oculta los tres puestos y revela tercero, segundo, primero', () => {
  const q = quiz(); q.questions = [q.questions[0]];
  const r = newRoom(q); for (const n of ['Lince','Nutria','Tejon']) addPlayer(r,n,'fox');
  advanceRoom(r,'question',1000); advanceRoom(r,'close'); advanceRoom(r,'reveal'); advanceRoom(r,'podium');
  assert.deepEqual(publicState(r,'display').room.podium,[null,null,null]);
  advanceRoom(r,'podium-next'); assert.ok(publicState(r,'display').room.podium[2]);
  assert.equal(publicState(r,'display').room.podium[0],null);
  advanceRoom(r,'podium-next'); advanceRoom(r,'podium-next'); assert.ok(publicState(r,'display').room.podium[0]);
});
