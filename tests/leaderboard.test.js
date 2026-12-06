import test from 'node:test';
import assert from 'node:assert/strict';
import { newRoom, addPlayer, advanceRoom, recordAnswer, publicState, exampleQuizzes } from '../src/core.js';
import { leaderboardMarkup } from '../public/leaderboard.js';

test('top 5 en la pantalla, puntos y puesto propio en cada móvil, avance manual y salto opcional', () => {
  const r = newRoom(exampleQuizzes()[0], 1000);
  for (let i = 0; i < 7; i++) addPlayer(r, 'Jugador ' + (i + 1), 'fox', 1001 + i);
  advanceRoom(r, 'question', 2000);
  for (let i = 0; i < 7; i++) recordAnswer(r, r.players[i], r.id + ':0', 1, 2100 + i * 100);
  assert.equal(publicState(r, 'display').room.leaderboard, undefined);
  assert.throws(() => advanceRoom(r, 'leaderboard'), /revela/);
  advanceRoom(r, 'reveal');
  advanceRoom(r, 'leaderboard');
  const display = publicState(r, 'display').room;
  assert.equal(display.leaderboard.length, 5);
  assert.deepEqual(display.leaderboard.map(p => p.name), r.players.slice(0, 5).map(p => p.name));
  assert.equal(publicState(r, 'admin').room.leaderboard.length, 5);
  const mobile = publicState(r, 'player', r.players[6].id).room;
  assert.equal(mobile.me.rank, 7);
  assert.equal(mobile.me.score, r.players[6].score);
  assert.equal(mobile.me.points, r.players[6].answers[0].points);
  assert.equal(mobile.leaderboard, undefined);
  assert.equal(mobile.players, undefined);
  assert.throws(() => recordAnswer(r, r.players[6], r.id + ':0', 1), /cerrado/);
  advanceRoom(r, 'question', 9000);
  assert.equal(r.index, 1);
  assert.equal(r.phase, 'question');
  assert.equal(publicState(r, 'display').room.leaderboard, undefined);
  // También permite saltar clasificación directamente desde results -> question
  advanceRoom(r, 'close');
  assert.throws(() => advanceRoom(r, 'question', 10000), /revela/);
  advanceRoom(r, 'reveal');
  advanceRoom(r, 'question', 11000);
  assert.equal(r.index, 2);
});

test('menos de cinco jugadores, desempates y exclusión de expulsados', () => {
  const r = newRoom(exampleQuizzes()[0]);
  const a = addPlayer(r, 'Lince', 'fox', 100), b = addPlayer(r, 'Nutria', 'frog', 101), c = addPlayer(r, 'Tejon', 'bear', 102);
  a.score = b.score = 1000;
  a.totalMs = 500;
  b.totalMs = 300;
  c.score = 2000;
  c.kicked = true;
  r.phase = 'results';
  r.index = 0;
  advanceRoom(r, 'leaderboard');
  assert.deepEqual(publicState(r, 'display').room.leaderboard.map(p => p.name), ['Nutria', 'Lince']);
});

test('la última pregunta pasa al podio sin revelar antes la clasificación final', () => {
  const quiz = structuredClone(exampleQuizzes()[0]);
  quiz.questions = quiz.questions.slice(0, 1);
  const r = newRoom(quiz);
  addPlayer(r, 'Lince', 'fox');
  advanceRoom(r, 'question');
  advanceRoom(r, 'close');
  advanceRoom(r, 'reveal');
  assert.throws(() => advanceRoom(r, 'leaderboard'), /podio/);
  advanceRoom(r, 'podium');
  assert.deepEqual(publicState(r, 'display').room.podium, [null, null, null]);
});

test('el ranking escapa los apodos al representarlos', () => {
  const html = leaderboardMarkup({ questionNumber: 1, totalQuestions: 2, leaderboard: [{ rank: 1, name: '<script>alert(1)</script>', animal: 'fox', score: 12345 }] });
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('12.345'));
});
