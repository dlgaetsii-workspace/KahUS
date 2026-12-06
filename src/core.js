import { GameError, requireThat } from '../public/quiz-format.js';
export { GameError, requireThat, validateQuiz } from '../public/quiz-format.js';
export { ANIMALS } from '../public/animals.js';
import { ANIMALS } from '../public/animals.js';

export function normalizeName(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
}

function foldDiacritics(value) {
  return value.replace(/[ñÑ]/g, '\u0000').normalize('NFD').replace(/\p{M}/gu, '').replace(/\u0000/g, 'ñ').toLowerCase();
}

export function nameKey(value) {
  return foldDiacritics(normalizeName(value));
}

// Lista local, ampliable. Normaliza acentos (preservando la ñ), separadores y sustituciones habituales.
const LEET_MAP = { '0':'o', '1':'i', '3':'e', '4':'a', '5':'s', '7':'t', '@':'a', '$':'s', '!':'i' };
const BLOCKED_SUBSTRING = [
  'putita', 'putito', 'puton', 'putero', 'putilla', 'mierda', 'gilipollas', 'gilipolla',
  'cabron', 'cabrona', 'cabrones', 'cojones', 'joder', 'jodete', 'follar', 'follador',
  'polla', 'pollas', 'verga', 'maricon', 'maricona', 'maricones', 'imbecil', 'subnormal',
  'retrasado', 'retrasada', 'hijoputa', 'hijodeputa', 'hijadeputa', 'pendejo', 'pendeja',
  'culero', 'fuck', 'fucker', 'bitch', 'asshole', 'nigger', 'nigga', 'faggot',
];
const BLOCKED_WORD = ['puta', 'puto', 'putas', 'putos', 'pene', 'penes', 'coño', 'coños', 'shit', 'zorra', 'zorras'];

function leetFold(value) {
  return foldDiacritics(value).replace(/[013457@$!]/g, c => LEET_MAP[c]);
}

function squash(value) {
  return leetFold(value).replace(/[^a-zñ]/g, '').replace(/(.)\1{2,}/g, '$1');
}

export function validName(value) {
  const name = normalizeName(value);
  requireThat(name.length >= 2 && name.length <= 20, 'El apodo debe tener entre 2 y 20 caracteres.');
  requireThat(/^[\p{L}\p{N} _.-]+$/u.test(name), 'Usa letras, números, espacios, puntos o guiones.');
  const folded = squash(name);
  requireThat(!BLOCKED_SUBSTRING.some(word => folded.includes(word)), 'Ese apodo no está permitido. Elige otro.');

  const spaceTokens = name.split(/\s+/).map(squash).filter(Boolean);
  const sepTokens = name.split(/[\s._-]+/).map(squash).filter(Boolean);
  const merged = [];
  let buf = '';
  for (const token of sepTokens) {
    if (token.length === 1) {
      buf += token;
    } else {
      if (buf) { merged.push(buf); buf = ''; }
      merged.push(token);
    }
  }
  if (buf) merged.push(buf);

  const candidates = new Set([folded, ...spaceTokens, ...sepTokens, ...merged]);
  requireThat(!BLOCKED_WORD.some(word => candidates.has(word)), 'Ese apodo no está permitido. Elige otro.');
  return name;
}

export function newRoom(quiz, now = Date.now()) {
  return {
    id: crypto.randomUUID(),
    quizId: quiz.id ?? null,
    quiz: structuredClone(quiz),
    phase: 'lobby',
    accepting: true,
    index: -1,
    players: [],
    bannedNames: [],
    bannedTokens: [],
    version: 0,
    startedAt: null,
    deadline: null,
    revealed: 0,
    createdAt: now,
  };
}

export function rankPlayers(room) {
  return [...room.players].filter(p => !p.kicked).sort((a, b) => b.score - a.score || a.totalMs - b.totalMs || a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
}

export function pointsFor(elapsed, duration) {
  return Math.round(500 + 500 * (1 - Math.min(1, Math.max(0, elapsed / duration))));
}

export function addPlayer(room, name, animal, now = Date.now()) {
  requireThat(room && room.phase !== 'podium' && room.accepting, 'La sala está cerrada. Espera a la siguiente partida.', 409);
  requireThat(room.players.filter(p => !p.kicked).length < 60, 'La sala está completa (60 jugadores).', 409);
  name = validName(name);
  requireThat(!(room.bannedNames ?? []).includes(nameKey(name)), 'Ese apodo ha sido expulsado de esta partida.', 403);
  requireThat(!room.players.some(p => !p.kicked && nameKey(p.name) === nameKey(name)), 'Ese apodo ya está en uso. Prueba otro.', 409);
  requireThat(ANIMALS.includes(animal), 'Selecciona un animal.');
  const player = { id: crypto.randomUUID(), name, animal, joinedAt: now, score: 0, totalMs: 0, answers: {}, kicked: false };
  room.players.push(player);
  return player;
}

export function advanceRoom(room, action, now = Date.now()) {
  requireThat(room, 'No hay ninguna partida activa.', 409);
  if (action === 'lock') {
    requireThat(room.phase !== 'podium', 'La partida está en el podio final.', 409);
    room.accepting = !room.accepting;
  } else if (action === 'question') {
    requireThat(
      room.phase === 'lobby' || room.phase === 'results' || room.phase === 'leaderboard',
      'Primero revela el resultado antes de pasar a la siguiente pregunta.',
      409,
    );
    requireThat(room.players.some(p => !p.kicked), 'Espera a que entre algún jugador.', 409);
    requireThat(room.index + 1 < room.quiz.questions.length, 'No quedan preguntas.', 409);
    const fromLobby = room.phase === 'lobby';
    room.index++;
    room.phase = 'question';
    if (fromLobby) room.accepting = false;
    room.startedAt = now;
    room.deadline = now + room.quiz.questions[room.index].seconds * 1000;
  } else if (action === 'close') {
    requireThat(room.phase === 'question', 'No hay respuestas abiertas.', 409);
    room.phase = 'closed';
  } else if (action === 'extend') {
    requireThat(room.phase === 'question', 'Solo puedes añadir tiempo mientras la pregunta está abierta.', 409);
    const baseDuration = room.quiz.questions[room.index].seconds * 1000;
    const maxDeadline = room.startedAt + Math.min(300000, baseDuration + 120000);
    requireThat(room.deadline + 10000 <= maxDeadline, 'Se ha alcanzado el tiempo máximo permitido para esta pregunta.', 409);
    room.deadline += 10000;
  } else if (action === 'reveal') {
    requireThat(room.phase === 'closed', 'Espera a que se cierren las respuestas.', 409);
    room.phase = 'results';
  } else if (action === 'leaderboard') {
    requireThat(room.phase === 'results', 'Primero revela el resultado.', 409);
    requireThat(room.index < room.quiz.questions.length - 1, 'Tras la última pregunta se revela el podio.', 409);
    room.phase = 'leaderboard';
  } else if (action === 'podium') {
    requireThat(room.phase === 'results' && room.index === room.quiz.questions.length - 1, 'Completa las preguntas antes de mostrar el podio.', 409);
    room.phase = 'podium';
    room.accepting = false;
    room.revealed = 0;
  } else if (action === 'podium-next') {
    requireThat(room.phase === 'podium' && room.revealed < 3, 'El podio ya está revelado.', 409);
    room.revealed++;
  } else {
    throw new GameError('Acción no válida.');
  }
  room.version = (room.version ?? 0) + 1;
}

export function recordAnswer(room, player, round, choice, now = Date.now()) {
  requireThat(room && player && !player.kicked, 'Tu sesión ya no pertenece a esta partida.', 401);
  requireThat(room.phase === 'question' && now < room.deadline, 'Se ha cerrado el tiempo de respuesta.', 409);
  requireThat(round === `${room.id}:${room.index}`, 'Esta pregunta ya ha terminado.', 409);
  requireThat(Number.isInteger(choice) && choice >= 0 && choice <= 3, 'Respuesta no válida.');
  requireThat(!Object.hasOwn(player.answers, room.index), 'Tu respuesta ya está guardada.', 409);
  const q = room.quiz.questions[room.index];
  const elapsed = Math.max(0, now - room.startedAt);
  const effectiveDuration = Math.max(1, (room.deadline - room.startedAt) || (q.seconds * 1000));
  const correct = choice === q.correct;
  const points = room.quiz.scoring === 'fixed'
    ? (correct ? 1000 : 0)
    : (correct ? pointsFor(elapsed, effectiveDuration) : 0);
  player.answers[room.index] = { choice, elapsed, correct, points };
  player.score += points;
  if (correct) player.totalMs += elapsed;
  const active = room.players.filter(p => !p.kicked);
  if (active.length > 0 && active.every(p => Object.hasOwn(p.answers, room.index))) {
    room.phase = 'closed';
    room.version = (room.version ?? 0) + 1;
  }
}

function buildStateContext(room, now = Date.now()) {
  if (!room) return null;
  const ranked = rankPlayers(room);
  const rankMap = new Map();
  const playerMap = new Map();
  for (let i = 0; i < ranked.length; i++) {
    rankMap.set(ranked[i].id, i + 1);
    playerMap.set(ranked[i].id, ranked[i]);
  }
  const stablePlayers = [...ranked].sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  const q = room.quiz.questions[room.index];
  const isResult = room.phase === 'results' || room.phase === 'leaderboard';
  let answerCount = 0;
  const counts = [0, 0, 0, 0];
  for (const p of ranked) {
    const ans = p.answers[room.index];
    if (ans) {
      answerCount++;
      if (isResult && ans.choice >= 0 && ans.choice <= 3) counts[ans.choice]++;
    }
  }
  const base = {
    id: room.id,
    title: room.quiz.title,
    scoring: room.quiz.scoring ?? 'speed',
    phase: room.phase,
    accepting: room.accepting,
    version: room.version ?? 0,
    questionNumber: room.index + 1,
    totalQuestions: room.quiz.questions.length,
    round: `${room.id}:${room.index}`,
    startedAt: room.startedAt,
    deadline: room.deadline,
    playerCount: ranked.length,
    answerCount,
    revealed: room.revealed,
    podium: room.phase === 'podium'
      ? [0, 1, 2].map(i => room.revealed >= 3 - i && ranked[i]
        ? { name: ranked[i].name, animal: ranked[i].animal, score: ranked[i].score }
        : null)
      : [],
  };

  let displayState = null;
  let adminState = null;

  function getDisplay() {
    if (displayState) return displayState;
    displayState = {
      ...base,
      players: stablePlayers.map(p => ({
        id: p.id,
        name: p.name,
        animal: p.animal,
        score: p.score,
        answered: Object.hasOwn(p.answers, room.index),
      })),
    };
    if (room.phase === 'leaderboard') {
      displayState.leaderboard = ranked.slice(0, 5).map((p, index) => ({
        rank: index + 1,
        name: p.name,
        animal: p.animal,
        score: p.score,
      }));
    }
    if (q && room.phase !== 'podium') {
      displayState.question = {
        text: q.text,
        options: q.options,
        image: q.image,
        seconds: q.seconds,
        ...(isResult ? { correct: q.correct, counts } : {}),
      };
    }
    return displayState;
  }

  function getAdmin() {
    if (adminState) return adminState;
    adminState = { ...getDisplay(), quizId: room.quizId ?? room.quiz?.id ?? null };
    if (room.phase === 'podium') {
      adminState.fullRanking = ranked.map((p, index) => ({
        rank: index + 1,
        name: p.name,
        animal: p.animal,
        score: p.score,
        totalMs: p.totalMs,
      }));
    }
    return adminState;
  }

  function getPlayerState(playerId) {
    const player = playerId ? playerMap.get(playerId) : null;
    if (!player) return base;
    const answer = player.answers[room.index];
    return {
      ...base,
      me: {
        name: player.name,
        animal: player.animal,
        score: player.score - (!isResult && room.phase !== 'podium' ? (answer?.points ?? 0) : 0),
        answered: Boolean(answer),
        choice: answer?.choice,
        ...(isResult ? {
          points: answer?.points ?? 0,
          correct: answer?.correct ?? false,
          rank: rankMap.get(player.id),
        } : {}),
      },
    };
  }

  return { now, base, getDisplay, getAdmin, getPlayerState };
}

export function prepareBroadcastState(room, now = Date.now()) {
  const ctx = buildStateContext(room, now);
  if (!ctx) {
    const emptyJson = JSON.stringify({ room: null, now });
    return { forSocket: () => emptyJson };
  }
  let adminJson = null;
  let displayJson = null;
  let visitorJson = null;
  return {
    forSocket(role, playerId) {
      if (role === 'admin') {
        return (adminJson ??= JSON.stringify({ room: ctx.getAdmin(), now }));
      }
      if (role === 'display') {
        return (displayJson ??= JSON.stringify({ room: ctx.getDisplay(), now }));
      }
      if (!playerId) {
        return (visitorJson ??= JSON.stringify({ room: ctx.base, now }));
      }
      const state = ctx.getPlayerState(playerId);
      if (state === ctx.base) {
        return (visitorJson ??= JSON.stringify({ room: ctx.base, now }));
      }
      return JSON.stringify({ room: state, now });
    },
  };
}

export function publicState(room, role, playerId, now = Date.now()) {
  const ctx = buildStateContext(room, now);
  if (!ctx) return { room: null, now };
  if (role === 'admin') return { room: ctx.getAdmin(), now };
  if (role === 'display') return { room: ctx.getDisplay(), now };
  return { room: ctx.getPlayerState(playerId), now };
}

export function exampleQuizzes() {
  return [{
    id: 'cultura-general',
    title: 'Un poco de todo',
    description: 'Un calentamiento de cultura general para romper el hielo.',
    scoring: 'speed',
    updatedAt: 0,
    questions: [
      { text: '¿Cuál es el planeta más grande del sistema solar?', options: ['Marte', 'Júpiter', 'Saturno', 'Venus'], correct: 1, seconds: 20, image: '' },
      { text: '¿Cuántos lados tiene un hexágono?', options: ['Cinco', 'Ocho', 'Seis', 'Siete'], correct: 2, seconds: 20, image: '' },
      { text: '¿Qué animal aparece en el logotipo de WWF?', options: ['Un panda', 'Un oso polar', 'Un tigre', 'Un pingüino'], correct: 0, seconds: 20, image: '' },
      { text: '¿Cuál de estos alimentos es una legumbre?', options: ['El arroz', 'La patata', 'La zanahoria', 'La lenteja'], correct: 3, seconds: 20, image: '' },
      { text: '¿En qué ciudad está el museo del Louvre?', options: ['Roma', 'París', 'Madrid', 'Londres'], correct: 1, seconds: 20, image: '' },
    ],
  }];
}
