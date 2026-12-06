import { DurableObject } from 'cloudflare:workers';
import {
  GameError,
  requireThat,
  validateQuiz,
  newRoom,
  addPlayer,
  advanceRoom,
  recordAnswer,
  publicState,
  prepareBroadcastState,
  exampleQuizzes,
  nameKey,
} from './core.js';

const TWELVE_HOURS = 12 * 60 * 60 * 1000;

function securityHeadersFor(request) {
  const url = new URL(request.url);
  const wsScheme = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; connect-src 'self' ${wsScheme}//${url.host}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
  };
}

function json(request, data, status = 200, extra = {}) {
  return Response.json(data, {
    status,
    headers: { ...securityHeadersFor(request), 'Cache-Control': 'no-store', ...extra },
  });
}

function cookies(request) {
  const result = {};
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq > 0) result[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return result;
}

function cookie(request, key, value, age) {
  return `${key}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}

async function sha(value) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    b => b.toString(16).padStart(2, '0'),
  ).join('');
}

async function signature(value, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))), b => b.toString(16).padStart(2, '0')).join('');
}

function equal(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

async function body(request) {
  requireThat(Number(request.headers.get('Content-Length') ?? 0) <= 384000, 'Solicitud demasiado grande.', 413);
  requireThat(request.headers.get('Content-Type')?.includes('application/json'), 'Se requiere JSON.', 415);
  const reader = request.body?.getReader();
  requireThat(reader, 'Falta el contenido de la solicitud.');
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 384000) {
      await reader.cancel();
      throw new GameError('Solicitud demasiado grande.', 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new GameError('El contenido no es JSON válido.');
  }
  requireThat(data && typeof data === 'object' && !Array.isArray(data), 'Contenido no válido.');
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET' || request.headers.get('Upgrade') === 'websocket') {
        if (request.headers.get('Origin') !== url.origin) return json(request, { error: 'Origen no permitido.' }, 403);
      }
      return env.GAME.getByName('single-room').fetch(request);
    }
    if (!['GET', 'HEAD'].includes(request.method)) return json(request, { error: 'Método no permitido.' }, 405);
    const known = ['/', '/admin', '/pantalla', '/jugar'];
    const assetRequest = known.includes(url.pathname) ? new Request(new URL('/', url), request) : request;
    const response = await env.ASSETS.fetch(assetRequest);
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(securityHeadersFor(request))) headers.set(key, value);
    if (known.includes(url.pathname) || url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
      headers.set('Cache-Control', 'no-cache');
    }
    return new Response(response.body, { status: response.status, headers });
  },
};

async function readLegacyDocument(storage, key) {
  const count = await storage.get(key + ':parts');
  if (count === undefined) return storage.get(key);
  const partKeys = Array.from({ length: count }, (_, i) => key + ':' + i);
  const parts = new Map();
  for (let i = 0; i < partKeys.length; i += 128) {
    const batch = await storage.get(partKeys.slice(i, i + 128));
    for (const [k, v] of batch) parts.set(k, v);
  }
  let length = 0;
  for (const value of parts.values()) length += value.byteLength;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const part = parts.get(key + ':' + i);
    if (!part) throw new Error('Documento incompleto');
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function deleteLegacyDocument(storage, key) {
  const count = await storage.get(key + ':parts');
  const keys = [key, key + ':parts'];
  if (typeof count === 'number' && count > 0) {
    for (let i = 0; i < count; i++) keys.push(key + ':' + i);
  }
  for (let i = 0; i < keys.length; i += 128) {
    await storage.delete(keys.slice(i, i + 128));
  }
}

function roomMetaOf(room) {
  return {
    id: room.id,
    quizId: room.quizId ?? room.quiz?.id ?? null,
    phase: room.phase,
    accepting: room.accepting,
    index: room.index,
    bannedNames: room.bannedNames ?? [],
    bannedTokens: room.bannedTokens ?? [],
    version: room.version ?? 0,
    startedAt: room.startedAt,
    deadline: room.deadline,
    revealed: room.revealed,
    createdAt: room.createdAt,
  };
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.queue = Promise.resolve();
    this.room = null;
    this.quizzes = null;
    this.loginAttempts = {};
    this.joinAttempts = new Map();
    this.sessions = [];
    this.alarmAt = null;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS quizzes (id TEXT PRIMARY KEY, position INTEGER NOT NULL, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS room_players (id TEXT PRIMARY KEY, joined_at INTEGER NOT NULL, json TEXT NOT NULL);
      `);
      if (!this.getKv('migrated_v2')) {
        await this.migrateFromLegacyKv();
      }
      this.loginAttempts = this.getKv('loginAttempts') ?? {};
      this.sessions = this.getKv('sessions') ?? [];
      const roomMeta = this.getKv('room_meta');
      const roomQuiz = this.getKv('room_quiz');
      if (roomMeta && roomQuiz) {
        const players = this.sql
          .exec('SELECT json FROM room_players ORDER BY joined_at ASC')
          .toArray()
          .map(row => JSON.parse(row.json));
        this.room = { ...roomMeta, quiz: roomQuiz, players };
      }
      this.alarmAt = await ctx.storage.getAlarm();
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  getKv(key) {
    const row = this.sql.exec('SELECT value FROM kv WHERE key = ?', key).toArray()[0];
    return row ? JSON.parse(row.value) : undefined;
  }

  saveKv(key, value) {
    this.sql.exec('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, JSON.stringify(value));
  }

  async migrateFromLegacyKv() {
    const legacyRoom = await readLegacyDocument(this.ctx.storage, 'room');
    const legacyQuizzes = await readLegacyDocument(this.ctx.storage, 'quizzes');
    const legacyAttempts = await this.ctx.storage.get('loginAttempts');
    const legacySessions = await this.ctx.storage.get('sessions');

    this.ctx.storage.transactionSync(() => {
      if (legacyRoom) {
        this.saveKv('room_quiz', legacyRoom.quiz);
        this.saveKv('room_meta', roomMetaOf(legacyRoom));
        this.sql.exec('DELETE FROM room_players');
        for (const player of legacyRoom.players ?? []) {
          this.sql.exec(
            'INSERT OR REPLACE INTO room_players (id, joined_at, json) VALUES (?, ?, ?)',
            player.id,
            player.joinedAt,
            JSON.stringify(player),
          );
        }
      }
      if (Array.isArray(legacyQuizzes)) {
        legacyQuizzes.forEach((q, position) => {
          this.sql.exec(
            'INSERT OR REPLACE INTO quizzes (id, position, json) VALUES (?, ?, ?)',
            q.id,
            position,
            JSON.stringify(q),
          );
        });
        this.saveKv('quizzes_seeded', 1);
      }
      if (legacyAttempts) this.saveKv('loginAttempts', legacyAttempts);
      if (legacySessions) this.saveKv('sessions', legacySessions);
      this.saveKv('migrated_v2', 1);
    });

    await deleteLegacyDocument(this.ctx.storage, 'room');
    await deleteLegacyDocument(this.ctx.storage, 'quizzes');
    await this.ctx.storage.delete(['loginAttempts', 'sessions']);
  }

  ensureQuizzes() {
    if (this.quizzes !== null) return this.quizzes;
    if (!this.getKv('quizzes_seeded')) {
      const defaults = exampleQuizzes();
      this.ctx.storage.transactionSync(() => {
        defaults.forEach((q, position) => {
          this.sql.exec(
            'INSERT OR REPLACE INTO quizzes (id, position, json) VALUES (?, ?, ?)',
            q.id,
            position,
            JSON.stringify(q),
          );
        });
        this.saveKv('quizzes_seeded', 1);
      });
      this.quizzes = defaults;
    } else {
      this.quizzes = this.sql
        .exec('SELECT json FROM quizzes ORDER BY position ASC')
        .toArray()
        .map(row => JSON.parse(row.json));
    }
    return this.quizzes;
  }

  saveRoomFull(room) {
    this.ctx.storage.transactionSync(() => {
      this.saveKv('room_quiz', room.quiz);
      this.saveKv('room_meta', roomMetaOf(room));
      this.sql.exec('DELETE FROM room_players');
      for (const player of room.players) {
        this.sql.exec(
          'INSERT INTO room_players (id, joined_at, json) VALUES (?, ?, ?)',
          player.id,
          player.joinedAt,
          JSON.stringify(player),
        );
      }
    });
  }

  saveRoomMeta() {
    if (!this.room) return;
    this.saveKv('room_meta', roomMetaOf(this.room));
  }

  savePlayer(player) {
    this.sql.exec(
      'INSERT OR REPLACE INTO room_players (id, joined_at, json) VALUES (?, ?, ?)',
      player.id,
      player.joinedAt,
      JSON.stringify(player),
    );
  }

  clearRoom() {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM room_players');
      this.sql.exec("DELETE FROM kv WHERE key IN ('room_meta', 'room_quiz')");
    });
  }

  serial(fn) {
    const task = this.queue.then(fn);
    this.queue = task.catch(() => {});
    return task;
  }

  async isAdmin(request) {
    const token = cookies(request).kahus_admin;
    if (!token || !this.env.ADMIN_PASSWORD) return false;
    const [expiry, nonce, mac] = token.split('.');
    if (!expiry || !nonce || !mac || Number(expiry) <= Date.now()) return false;
    if (!equal(await signature(`${expiry}.${nonce}`, this.env.ADMIN_PASSWORD), mac)) return false;
    const digest = await sha(token);
    return this.sessions.some(s => s.hash === digest && s.expiry > Date.now());
  }

  async currentPlayer(request) {
    const token = cookies(request).kahus_player;
    if (!token || !this.room) return null;
    const hash = await sha(token);
    return this.room.players.find(p => !p.kicked && p.tokenHash === hash) ?? null;
  }

  async syncAlarm() {
    let target = null;
    if (this.room) {
      const expires = this.room.createdAt + TWELVE_HOURS;
      target = this.room.phase === 'question' ? Math.min(this.room.deadline, expires) : expires;
    }
    if (target === this.alarmAt) return;
    if (target !== null) {
      await this.ctx.storage.setAlarm(target);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
    this.alarmAt = target;
  }

  async expire() {
    if (this.room && Date.now() >= this.room.createdAt + TWELVE_HOURS) {
      this.room = null;
      this.clearRoom();
      await this.syncAlarm();
      this.broadcast();
      return true;
    }
    if (this.room?.phase === 'question' && Date.now() >= this.room.deadline) {
      this.room.phase = 'closed';
      this.room.version = (this.room.version ?? 0) + 1;
      this.saveRoomMeta();
      await this.syncAlarm();
      this.broadcast();
      return true;
    }
    return false;
  }

  checkJoinRateLimit(ip, now) {
    if (this.joinAttempts.size >= 500) {
      for (const [key, entry] of this.joinAttempts) {
        if (now - entry.since > 60000) this.joinAttempts.delete(key);
      }
      if (this.joinAttempts.size >= 500 && !this.joinAttempts.has(ip)) {
        const oldestKey = this.joinAttempts.keys().next().value;
        if (oldestKey !== undefined) this.joinAttempts.delete(oldestKey);
      }
    }
    let entry = this.joinAttempts.get(ip);
    if (!entry || now - entry.since > 60000) {
      entry = { since: now, count: 0 };
    }
    requireThat(entry.count < 90, 'Demasiadas solicitudes de entrada desde esta red. Espera un momento.', 429);
    entry.count++;
    this.joinAttempts.set(ip, entry);
  }

  fetch(request) {
    return this.serial(async () => {
      try {
        await this.expire();
        return await this.handle(request);
      } catch (error) {
        if (!(error instanceof GameError)) console.error('Error de sala:', error.name);
        return json(
          request,
          { error: error instanceof GameError ? error.message : 'No se ha podido completar la operación. Inténtalo de nuevo.' },
          error.status ?? 500,
        );
      }
    });
  }

  async handle(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (path === '/api/login' && method === 'POST') {
      requireThat(this.env.ADMIN_PASSWORD?.length >= 12, 'Falta configurar la contraseña del administrador en el servidor.', 503);
      const ip = await sha(request.headers.get('CF-Connecting-IP') ?? 'local');
      const now = Date.now();
      let pruned = false;
      for (const [key, attempt] of Object.entries(this.loginAttempts)) {
        if (now - attempt.since > 900000) {
          delete this.loginAttempts[key];
          pruned = true;
        }
      }
      if (!this.loginAttempts[ip]) {
        const keys = Object.keys(this.loginAttempts);
        if (keys.length >= 1000) {
          keys.sort((a, b) => this.loginAttempts[a].since - this.loginAttempts[b].since);
          for (let i = 0; i <= keys.length - 1000; i++) {
            delete this.loginAttempts[keys[i]];
          }
          pruned = true;
        }
      }
      const attempt = this.loginAttempts[ip] ?? { since: now, count: 0, blockedUntil: 0 };
      if (attempt.blockedUntil && now < attempt.blockedUntil) {
        const waitSeconds = Math.max(1, Math.ceil((attempt.blockedUntil - now) / 1000));
        throw new GameError(`Demasiados intentos fallidos. Espera ${waitSeconds} segundos.`, 429);
      }
      requireThat(attempt.count < 15, 'Demasiados intentos. Espera 15 minutos.', 429);

      const input = await body(request);
      const submitted = String(input.password ?? '');
      const matches = equal(await sha(submitted), await sha(this.env.ADMIN_PASSWORD));
      if (!matches) {
        attempt.count++;
        if (attempt.count >= 15) attempt.blockedUntil = now + 900000;
        else if (attempt.count >= 10) attempt.blockedUntil = now + 120000;
        else if (attempt.count >= 5) attempt.blockedUntil = now + 30000;
        this.loginAttempts[ip] = attempt;
        this.saveKv('loginAttempts', this.loginAttempts);
        throw new GameError('La contraseña no es correcta.', 401);
      }
      if (this.loginAttempts[ip] || pruned) {
        delete this.loginAttempts[ip];
        this.saveKv('loginAttempts', this.loginAttempts);
      }
      const expiry = now + TWELVE_HOURS;
      const value = `${expiry}.${crypto.randomUUID()}`;
      const token = `${value}.${await signature(value, this.env.ADMIN_PASSWORD)}`;
      this.sessions = this.sessions.filter(s => s.expiry > now).slice(-9);
      this.sessions.push({ hash: await sha(token), expiry });
      this.saveKv('sessions', this.sessions);
      return json(request, { ok: true }, 200, { 'Set-Cookie': cookie(request, 'kahus_admin', token, TWELVE_HOURS / 1000) });
    }

    if (path === '/api/logout' && method === 'POST') {
      const raw = cookies(request).kahus_admin;
      if (raw) {
        const hash = await sha(raw);
        const remaining = this.sessions.filter(s => s.hash !== hash);
        if (remaining.length !== this.sessions.length) {
          this.sessions = remaining;
          this.saveKv('sessions', this.sessions);
        }
        for (const ws of this.ctx.getWebSockets('admin')) {
          if (ws.deserializeAttachment()?.authHash === hash) {
            try { ws.close(4001, 'Sesión cerrada'); } catch {}
          }
        }
      }
      return json(request, { ok: true }, 200, { 'Set-Cookie': cookie(request, 'kahus_admin', '', 0) });
    }

    if (path === '/api/session' && method === 'GET') {
      return json(request, { admin: await this.isAdmin(request), configured: Boolean(this.env.ADMIN_PASSWORD?.length >= 12) });
    }

    const adminRoute = path.startsWith('/api/admin/');
    if (adminRoute) requireThat(await this.isAdmin(request), 'Inicia sesión como administrador.', 401);

    if (path === '/api/admin/quizzes' && method === 'GET') {
      return json(request, { quizzes: this.ensureQuizzes() });
    }

    if (path === '/api/admin/quizzes' && method === 'POST') {
      const quizzes = this.ensureQuizzes();
      const input = await body(request);
      const validated = validateQuiz(input);
      const existingIndex = quizzes.findIndex(q => q.id === input.id);
      const existing = existingIndex >= 0 ? quizzes[existingIndex] : null;
      requireThat(existing || quizzes.length < 50, 'Puedes guardar hasta 50 cuestionarios.');
      const quiz = { ...validated, id: existing?.id ?? crypto.randomUUID(), updatedAt: Date.now() };
      if (existing) {
        this.sql.exec('UPDATE quizzes SET json = ? WHERE id = ?', JSON.stringify(quiz), quiz.id);
      } else {
        const position = (this.sql.exec('SELECT COALESCE(MAX(position), -1) AS max_pos FROM quizzes').toArray()[0]?.max_pos ?? -1) + 1;
        this.sql.exec('INSERT INTO quizzes (id, position, json) VALUES (?, ?, ?)', quiz.id, position, JSON.stringify(quiz));
      }
      this.quizzes = existing ? quizzes.map(q => q.id === existing.id ? quiz : q) : [...quizzes, quiz];
      return json(request, { quiz });
    }

    if (path === '/api/admin/delete' && method === 'POST') {
      const quizzes = this.ensureQuizzes();
      const input = await body(request);
      requireThat(quizzes.some(q => q.id === input.id), 'Ese cuestionario ya no existe.', 404);
      this.sql.exec('DELETE FROM quizzes WHERE id = ?', input.id);
      this.quizzes = quizzes.filter(q => q.id !== input.id);
      return json(request, { ok: true });
    }

    if (path === '/api/admin/start' && method === 'POST') {
      const quizzes = this.ensureQuizzes();
      const input = await body(request);
      requireThat(!this.room, 'Finaliza la partida actual antes de abrir otra.', 409);
      const quiz = quizzes.find(q => q.id === input.id);
      requireThat(quiz, 'El cuestionario ya no existe.', 404);
      this.room = newRoom(quiz);
      this.saveRoomFull(this.room);
      await this.syncAlarm();
      this.broadcast();
      return json(request, { ok: true, state: publicState(this.room, 'admin') });
    }

    if (path === '/api/admin/action' && method === 'POST') {
      const { action, roomId, round, version } = await body(request);
      requireThat(this.room && roomId === this.room.id, 'La partida ha cambiado. Actualiza la pantalla.', 409);
      requireThat(round === `${this.room.id}:${this.room.index}`, 'La pregunta ha cambiado. Actualiza la pantalla.', 409);
      requireThat(Number.isInteger(version) && version === (this.room.version ?? 0), 'La sala acaba de avanzar en otra acción. Actualiza la pantalla.', 409);
      if (action === 'end') {
        this.room = null;
        this.clearRoom();
      } else if (action === 'restart') {
        requireThat(this.room.phase === 'podium', 'Solo puedes reiniciar cuando la partida llega al podio.', 409);
        const quizId = this.room.quizId ?? this.room.quiz?.id;
        const quizzes = this.ensureQuizzes();
        const quiz = quizzes.find(q => q.id === quizId);
        requireThat(quiz, 'El cuestionario original ya no existe en tu colección.', 404);
        this.room = newRoom(quiz);
        this.saveRoomFull(this.room);
        await this.syncAlarm();
        this.broadcast();
        return json(request, { ok: true, state: publicState(this.room, 'admin') });
      } else {
        advanceRoom(this.room, action);
        this.saveRoomMeta();
      }
      await this.syncAlarm();
      this.broadcast();
      return json(request, { ok: true, state: publicState(this.room, 'admin') });
    }

    if (path === '/api/admin/kick' && method === 'POST') {
      const { id, roomId } = await body(request);
      requireThat(this.room && roomId === this.room.id, 'La partida ha cambiado.', 409);
      const player = this.room.players.find(p => p.id === id && !p.kicked);
      requireThat(player, 'El jugador ya no está en la sala.', 404);
      const bannedKey = nameKey(player.name);
      this.room.bannedNames ??= [];
      if (bannedKey && !this.room.bannedNames.includes(bannedKey)) {
        this.room.bannedNames.push(bannedKey);
      }
      this.room.bannedTokens ??= [];
      if (player.tokenHash && !this.room.bannedTokens.includes(player.tokenHash)) {
        this.room.bannedTokens.push(player.tokenHash);
      }
      // Elimina también sus respuestas; el registro mínimo impide reutilizar su sesión.
      player.kicked = true;
      player.answers = {};
      player.name = '';
      player.score = 0;
      const active = this.room.players.filter(p => !p.kicked);
      if (this.room.phase === 'question' && active.length > 0 && active.every(p => Object.hasOwn(p.answers, this.room.index))) {
        this.room.phase = 'closed';
        this.room.version = (this.room.version ?? 0) + 1;
      }
      this.ctx.storage.transactionSync(() => {
        this.savePlayer(player);
        this.saveRoomMeta();
      });
      await this.syncAlarm();
      for (const ws of this.ctx.getWebSockets('player:' + player.id)) {
        try { ws.close(4002, 'Has sido expulsado de la sala'); } catch {}
      }
      this.broadcast();
      return json(request, { ok: true, state: publicState(this.room, 'admin') });
    }

    if (path === '/api/join' && method === 'POST') {
      const previous = await this.currentPlayer(request);
      if (previous) return json(request, { ok: true, state: publicState(this.room, 'player', previous.id) });
      const rawToken = cookies(request).kahus_player;
      if (rawToken && this.room) {
        const tokenHash = await sha(rawToken);
        if ((this.room.bannedTokens ?? []).includes(tokenHash) || this.room.players.some(p => p.kicked && p.tokenHash === tokenHash)) {
          throw new GameError('Has sido expulsado de esta partida.', 403);
        }
      }
      const ip = await sha(request.headers.get('CF-Connecting-IP') ?? 'local');
      this.checkJoinRateLimit(ip, Date.now());
      const input = await body(request);
      const player = addPlayer(this.room, input.name, input.animal);
      const token = crypto.randomUUID() + crypto.randomUUID();
      player.tokenHash = await sha(token);
      this.savePlayer(player);
      this.broadcast(this.room.phase === 'lobby' ? null : ['admin', 'display']);
      return json(
        request,
        { ok: true, state: publicState(this.room, 'player', player.id) },
        200,
        { 'Set-Cookie': cookie(request, 'kahus_player', token, TWELVE_HOURS / 1000) },
      );
    }

    if (path === '/api/answer' && method === 'POST') {
      const player = await this.currentPlayer(request);
      requireThat(player, 'Tu sesión ya no pertenece a esta partida.', 401);
      const input = await body(request);
      const previousPhase = this.room?.phase;
      recordAnswer(this.room, player, input.round, input.choice);
      const phaseChanged = this.room.phase !== previousPhase;
      if (phaseChanged) {
        this.ctx.storage.transactionSync(() => {
          this.savePlayer(player);
          this.saveRoomMeta();
        });
        await this.syncAlarm();
        this.broadcast();
      } else {
        this.savePlayer(player);
        this.broadcast(['admin', 'display']);
      }
      return json(request, { ok: true, state: publicState(this.room, 'player', player.id) });
    }

    if (path === '/api/state' && method === 'GET') {
      const role = url.searchParams.get('role') ?? 'player';
      requireThat(['player', 'display', 'admin'].includes(role), 'Pantalla no válida.');
      if (role === 'admin') requireThat(await this.isAdmin(request), 'Tu sesión de administrador ha caducado.', 401);
      const player = role === 'player' ? await this.currentPlayer(request) : null;
      return json(request, publicState(this.room, role, player?.id));
    }

    if (path === '/api/ws' && method === 'GET') {
      requireThat(request.headers.get('Upgrade') === 'websocket', 'Se requiere una conexión WebSocket.', 426);
      const role = url.searchParams.get('role') ?? 'player';
      requireThat(['player', 'display', 'admin'].includes(role), 'Pantalla no válida.');
      if (role === 'admin') requireThat(await this.isAdmin(request), 'Inicia sesión como administrador.', 401);
      const player = role === 'player' ? await this.currentPlayer(request) : null;
      const tag = role === 'player' ? `player:${player?.id ?? 'visitor'}` : role;
      const existing = this.ctx.getWebSockets(tag);
      if (role === 'player' && player) {
        for (const ws of existing) {
          try { ws.close(4000, 'Otra pestaña ha recuperado tu sesión'); } catch {}
        }
      } else {
        requireThat(existing.length < (role === 'player' ? 200 : 8), 'Hay demasiadas conexiones abiertas.', 429);
      }
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server, [tag]);
      const adminToken = cookies(request).kahus_admin;
      server.serializeAttachment({
        role,
        playerId: player?.id,
        authHash: role === 'admin' ? await sha(adminToken) : null,
        expiry: role === 'admin' ? Number(adminToken.split('.')[0]) : Date.now() + TWELVE_HOURS,
      });
      server.send(JSON.stringify(publicState(this.room, role, player?.id)));
      return new Response(null, { status: 101, webSocket: client });
    }

    return json(request, { error: 'Ruta no encontrada.' }, 404);
  }

  broadcast(tags = null) {
    const prepared = prepareBroadcastState(this.room);
    const sockets = tags ? tags.flatMap(tag => this.ctx.getWebSockets(tag)) : this.ctx.getWebSockets();
    const now = Date.now();
    for (const ws of sockets) {
      const meta = ws.deserializeAttachment();
      try {
        if (!meta || meta.expiry < now || (meta.role === 'admin' && !this.sessions.some(s => s.hash === meta.authHash))) {
          ws.close(4001, 'Sesión caducada');
          continue;
        }
        ws.send(prepared.forSocket(meta.role, meta.playerId));
      } catch {
        /* La reconexión recupera el estado desde el almacenamiento. */
      }
    }
  }

  webSocketMessage(ws, message) {
    if (message !== 'ping') {
      try { ws.close(1008, 'Solo se permiten mensajes de mantenimiento'); } catch {}
    }
  }

  webSocketClose(ws, code, reason) {
    const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    try {
      ws.close(safeCode, typeof reason === 'string' ? reason.slice(0, 120) : '');
    } catch {}
  }

  webSocketError(ws) {
    try { ws.close(1011, 'Error de conexión'); } catch {}
  }

  alarm() {
    return this.serial(async () => {
      this.alarmAt = null;
      await this.expire();
      await this.syncAlarm();
    });
  }
}
