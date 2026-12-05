import { GameError, requireThat } from '../public/quiz-format.js';
export { GameError, requireThat, validateQuiz } from '../public/quiz-format.js';
export { ANIMALS } from '../public/animals.js';
import { ANIMALS } from '../public/animals.js';
export function normalizeName(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
}
export function nameKey(value) {
  return normalizeName(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
// Lista local, ampliable. Normaliza acentos, separadores y sustituciones habituales.
const BLOCKED = ['puta', 'puto', 'putas', 'putos', 'putita', 'putito', 'puton', 'putero', 'putilla', 'mierda', 'gilipollas', 'gilipolla', 'cabron', 'cabrona', 'cabrones', 'coño', 'cojones', 'joder', 'jodete', 'follar', 'follador', 'polla', 'pollas', 'pene', 'verga', 'maricon', 'maricona', 'maricones', 'zorra', 'zorras', 'imbecil', 'subnormal', 'retrasado', 'retrasada', 'hijoputa', 'hijodeputa', 'hijadeputa', 'pendejo', 'pendeja', 'culero', 'fuck', 'fucker', 'shit', 'bitch', 'asshole', 'nigger', 'nigga', 'faggot'];
function profanityKey(value) {
  return nameKey(value).replace(/[013457@$!]/g, c => ({'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s','!':'i'}[c])).replace(/[^a-z]/g, '').replace(/(.)\1{2,}/g, '$1');
}
export function validName(value) {
  const name = normalizeName(value);
  requireThat(name.length >= 2 && name.length <= 20, 'El apodo debe tener entre 2 y 20 caracteres.');
  requireThat(/^[\p{L}\p{N} _.-]+$/u.test(name), 'Usa letras, números, espacios, puntos o guiones.');
  const folded = profanityKey(name);
  requireThat(!BLOCKED.some(word => folded.includes(profanityKey(word))), 'Ese apodo no está permitido. Elige otro.');
  return name;
}
export function newRoom(quiz, now = Date.now()) {
  return { id: crypto.randomUUID(), quiz: structuredClone(quiz), phase: 'lobby', accepting: true, index: -1, players: [], startedAt: null, deadline: null, revealed: 0, createdAt: now };
}
export function rankPlayers(room) {
  return [...room.players].filter(p => !p.kicked).sort((a,b) => b.score - a.score || a.totalMs - b.totalMs || a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
}
export function pointsFor(elapsed, duration) {
  return Math.round(500 + 500 * (1 - Math.min(1, Math.max(0, elapsed / duration))));
}
export function addPlayer(room, name, animal, now = Date.now()) {
  requireThat(room?.phase === 'lobby' && room.accepting, 'La sala está cerrada. Espera a la siguiente partida.', 409);
  requireThat(room.players.filter(p => !p.kicked).length < 60, 'La sala está completa (60 jugadores).', 409);
  name = validName(name);
  requireThat(!room.players.some(p => !p.kicked && nameKey(p.name) === nameKey(name)), 'Ese apodo ya está en uso. Prueba otro.', 409);
  requireThat(ANIMALS.includes(animal), 'Selecciona un animal.');
  const player = { id: crypto.randomUUID(), name, animal, joinedAt: now, score: 0, totalMs: 0, answers: {}, kicked: false };
  room.players.push(player);
  return player;
}
export function advanceRoom(room, action, now = Date.now()) {
  requireThat(room, 'No hay ninguna partida activa.', 409);
  if (action === 'lock') {
    requireThat(room.phase === 'lobby', 'La partida ya ha empezado.', 409);
    room.accepting = !room.accepting;
  } else if (action === 'question') {
    requireThat(room.phase === 'lobby' || room.phase === 'leaderboard', 'Primero revela el resultado y muestra la clasificación.', 409);
    requireThat(room.players.some(p => !p.kicked), 'Espera a que entre algún jugador.', 409);
    requireThat(room.index + 1 < room.quiz.questions.length, 'No quedan preguntas.', 409);
    room.index++;
    room.phase = 'question'; room.accepting = false;
    room.startedAt = now; room.deadline = now + room.quiz.questions[room.index].seconds * 1000;
  } else if (action === 'close') {
    requireThat(room.phase === 'question', 'No hay respuestas abiertas.', 409);
    room.phase = 'closed';
  } else if (action === 'reveal') {
    requireThat(room.phase === 'closed', 'Espera a que se cierren las respuestas.', 409);
    room.phase = 'results';
  } else if (action === 'leaderboard') {
    requireThat(room.phase === 'results', 'Primero revela el resultado.', 409);
    requireThat(room.index < room.quiz.questions.length - 1, 'Tras la última pregunta se revela el podio.', 409);
    room.phase = 'leaderboard';
  } else if (action === 'podium') {
    requireThat(room.phase === 'results' && room.index === room.quiz.questions.length - 1, 'Completa las preguntas antes de mostrar el podio.', 409);
    room.phase = 'podium'; room.revealed = 0;
  } else if (action === 'podium-next') {
    requireThat(room.phase === 'podium' && room.revealed < 3, 'El podio ya está revelado.', 409);
    room.revealed++;
  } else throw new GameError('Acción no válida.');
}
export function recordAnswer(room, player, round, choice, now = Date.now()) {
  requireThat(room && player && !player.kicked, 'Tu sesión ya no pertenece a esta partida.', 401);
  requireThat(room.phase === 'question' && now < room.deadline, 'Se ha cerrado el tiempo de respuesta.', 409);
  requireThat(round === `${room.id}:${room.index}`, 'Esta pregunta ya ha terminado.', 409);
  requireThat(Number.isInteger(choice) && choice >= 0 && choice <= 3, 'Respuesta no válida.');
  requireThat(!Object.hasOwn(player.answers, room.index), 'Tu respuesta ya está guardada.', 409);
  const q = room.quiz.questions[room.index];
  const elapsed = Math.max(0, now - room.startedAt);
  const correct = choice === q.correct;
  const points = correct ? pointsFor(elapsed, q.seconds * 1000) : 0;
  player.answers[room.index] = { choice, elapsed, correct, points };
  player.score += points;
  if (correct) player.totalMs += elapsed;
  if (room.players.filter(p => !p.kicked).every(p => Object.hasOwn(p.answers, room.index))) room.phase = 'closed';
}
export function publicState(room, role, playerId, now = Date.now()) {
  if (!room) return { room: null, now };
  const player = room.players.find(p => p.id === playerId && !p.kicked);
  const q = room.quiz.questions[room.index];
  const ranked = rankPlayers(room);
  const answer = player?.answers[room.index];
  const isResult = room.phase === 'results' || room.phase === 'leaderboard';
  const state = {
    id: room.id, title: room.quiz.title, phase: room.phase, accepting: room.accepting,
    questionNumber: room.index + 1, totalQuestions: room.quiz.questions.length,
    round: `${room.id}:${room.index}`, startedAt: room.startedAt, deadline: room.deadline,
    playerCount: ranked.length, answerCount: ranked.filter(p => Object.hasOwn(p.answers, room.index)).length,
    revealed: room.revealed,
    podium: room.phase === 'podium' ? [0,1,2].map(i => room.revealed >= 3 - i && ranked[i] ? { name: ranked[i].name, animal: ranked[i].animal, score: ranked[i].score } : null) : [],
  };
  if (role === 'admin' || role === 'display') {
    state.players = ranked.map(p => ({ id: p.id, name: p.name, animal: p.animal, score: p.score, answered: Object.hasOwn(p.answers, room.index) }));
    if (room.phase === 'leaderboard') state.leaderboard = ranked.slice(0, 5).map((p, index) => ({ rank: index + 1, name: p.name, animal: p.animal, score: p.score }));
    if (q && room.phase !== 'podium') state.question = { text: q.text, options: q.options, image: q.image, seconds: q.seconds, ...(isResult ? { correct: q.correct, counts: [0,1,2,3].map(i => ranked.filter(p => p.answers[room.index]?.choice === i).length) } : {}) };
  }
  if (player) state.me = { name: player.name, animal: player.animal, score: player.score - (!isResult && room.phase !== 'podium' ? (answer?.points ?? 0) : 0), answered: Boolean(answer), choice: answer?.choice, ...(isResult ? { points: answer?.points ?? 0, correct: answer?.correct ?? false, rank: ranked.findIndex(p => p.id === player.id) + 1 } : {}) };
  return { room: state, now };
}
export function exampleQuizzes() {
  return [{ id: 'cultura-general', title: 'Un poco de todo', description: 'Un calentamiento de cultura general para romper el hielo.', updatedAt: 0, questions: [
    { text: '¿Cuál es el planeta más grande del sistema solar?', options: ['Marte', 'Júpiter', 'Saturno', 'Venus'], correct: 1, seconds: 20, image: '' },
    { text: '¿Cuántos lados tiene un hexágono?', options: ['Cinco', 'Ocho', 'Seis', 'Siete'], correct: 2, seconds: 20, image: '' },
    { text: '¿Qué animal aparece en el logotipo de WWF?', options: ['Un panda', 'Un oso polar', 'Un tigre', 'Un pingüino'], correct: 0, seconds: 20, image: '' },
    { text: '¿Cuál de estos alimentos es una legumbre?', options: ['El arroz', 'La patata', 'La zanahoria', 'La lenteja'], correct: 3, seconds: 20, image: '' },
    { text: '¿En qué ciudad está el museo del Louvre?', options: ['Roma', 'París', 'Madrid', 'Londres'], correct: 1, seconds: 20, image: '' },
  ] }];
}
