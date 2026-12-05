import { DurableObject } from 'cloudflare:workers';
import { GameError, requireThat, validateQuiz, newRoom, addPlayer, advanceRoom, recordAnswer, publicState, exampleQuizzes } from './core.js';

const TWELVE_HOURS = 12 * 60 * 60 * 1000;
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
function json(data, status = 200, extra = {}) {
  return Response.json(data, { status, headers: { ...securityHeaders, 'Cache-Control': 'no-store', ...extra } });
}
function cookies(request) {
  return Object.fromEntries((request.headers.get('Cookie') ?? '').split(';').map(s => s.trim().split('=')).filter(a => a.length === 2));
}
function cookie(request, key, value, age) {
  return `${key}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}
async function sha(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), b => b.toString(16).padStart(2, '0')).join('');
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
  const chunks = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 384000) { await reader.cancel(); throw new GameError('Solicitud demasiado grande.', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let data;
  try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new GameError('El contenido no es JSON válido.'); }
  requireThat(data && typeof data === 'object' && !Array.isArray(data), 'Contenido no válido.');
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET' || request.headers.get('Upgrade') === 'websocket') {
        if (request.headers.get('Origin') !== url.origin) return json({ error: 'Origen no permitido.' }, 403);
      }
      return env.GAME.getByName('single-room').fetch(request);
    }
    if (!['GET','HEAD'].includes(request.method)) return json({ error: 'Método no permitido.' }, 405);
    const known = ['/', '/admin', '/pantalla', '/jugar'];
    const assetRequest = known.includes(url.pathname) ? new Request(new URL('/', url), request) : request;
    const response = await env.ASSETS.fetch(assetRequest);
    const headers = new Headers(response.headers);
    for (const [key,value] of Object.entries(securityHeaders)) headers.set(key,value);
    if (known.includes(url.pathname) || url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) headers.set('Cache-Control', 'no-cache');
    return new Response(response.body, { status: response.status, headers });
  },
};


// Un valor KV admite un tamaño limitado: divide documentos grandes en bloques
// binarios y guarda metadatos y bloques juntos en una transacción atómica.
async function readDocument(storage, key) {
  const count = await storage.get(key + ':parts');
  if (count === undefined) return storage.get(key);
  const parts = await storage.get(Array.from({length:count}, (_,i) => key + ':' + i));
  let length = 0;
  for (const value of parts.values()) length += value.byteLength;
  const bytes = new Uint8Array(length); let offset = 0;
  for (let i = 0; i < count; i++) {
    const part = parts.get(key + ':' + i);
    if (!part) throw new Error('Documento incompleto');
    bytes.set(part, offset); offset += part.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function writeDocument(storage, key, value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const size = 96 * 1024;
  const count = Math.ceil(bytes.length / size);
  await storage.transaction(async txn => {
    const previous = await txn.get(key + ':parts') ?? 0;
    const entries = { [key + ':parts']: count };
    for (let i = 0; i < count; i++) entries[key + ':' + i] = bytes.slice(i * size, (i+1) * size);
    await txn.put(entries);
    const oldKeys = Array.from({length:Math.max(0, previous - count)}, (_,i) => key + ':' + (i + count));
    if (oldKeys.length) await txn.delete(oldKeys);
    await txn.delete(key);
  });
}
export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = Promise.resolve();
    ctx.blockConcurrencyWhile(async () => {
      this.room = await readDocument(ctx.storage, 'room') ?? null;
      this.quizzes = await readDocument(ctx.storage, 'quizzes') ?? exampleQuizzes();
      this.loginAttempts = await ctx.storage.get('loginAttempts') ?? {};
      this.sessions = await ctx.storage.get('sessions') ?? [];
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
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
  async persist() {
    await writeDocument(this.ctx.storage, 'room', this.room);
    if (this.room) {
      const expires = this.room.createdAt + TWELVE_HOURS;
      await this.ctx.storage.setAlarm(this.room.phase === 'question' ? Math.min(this.room.deadline, expires) : expires);
    } else await this.ctx.storage.deleteAlarm();
  }
  async expire() {
    if (this.room && Date.now() >= this.room.createdAt + TWELVE_HOURS) {
      this.room = null; await this.persist(); this.broadcast();
    } else if (this.room?.phase === 'question' && Date.now() >= this.room.deadline) {
      this.room.phase = 'closed'; await this.persist(); this.broadcast();
    }
  }
  fetch(request) {
    return this.serial(async () => {
      try { await this.expire(); return await this.handle(request); }
      catch (error) {
        if (!(error instanceof GameError)) console.error('Error de sala:', error.name);
        return json({ error: error instanceof GameError ? error.message : 'No se ha podido completar la operación. Inténtalo de nuevo.' }, error.status ?? 500);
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
      for (const [key, attempt] of Object.entries(this.loginAttempts)) if (now - attempt.since > 900000) delete this.loginAttempts[key];
      const attempt = this.loginAttempts[ip] ?? { since: now, count: 0 };
      requireThat(attempt.count < 8 && Object.keys(this.loginAttempts).length < 1000, 'Demasiados intentos. Espera 15 minutos.', 429);
      const input = await body(request);
      const submitted = String(input.password ?? '');
      const matches = equal(await sha(submitted), await sha(this.env.ADMIN_PASSWORD));
      if (!matches) {
        attempt.count++; this.loginAttempts[ip] = attempt;
        await this.ctx.storage.put('loginAttempts', this.loginAttempts);
        throw new GameError('La contraseña no es correcta.', 401);
      }
      delete this.loginAttempts[ip];
      await this.ctx.storage.put('loginAttempts', this.loginAttempts);
      const expiry = now + TWELVE_HOURS;
      const value = `${expiry}.${crypto.randomUUID()}`;
      const token = `${value}.${await signature(value, this.env.ADMIN_PASSWORD)}`;
      this.sessions = this.sessions.filter(s => s.expiry > now).slice(-9);
      this.sessions.push({ hash: await sha(token), expiry });
      await this.ctx.storage.put('sessions', this.sessions);
      return json({ ok: true }, 200, { 'Set-Cookie': cookie(request, 'kahus_admin', token, TWELVE_HOURS / 1000) });
    }
    if (path === '/api/logout' && method === 'POST') {
      const hash = await sha(cookies(request).kahus_admin ?? '');
      this.sessions = this.sessions.filter(s => s.hash !== hash);
      await this.ctx.storage.put('sessions', this.sessions);
      for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment()?.authHash === hash) ws.close(4001, 'Sesión cerrada');
      return json({ ok: true }, 200, { 'Set-Cookie': cookie(request, 'kahus_admin', '', 0) });
    }
    if (path === '/api/session' && method === 'GET') {
      return json({ admin: await this.isAdmin(request), configured: Boolean(this.env.ADMIN_PASSWORD?.length >= 12) });
    }
    const adminRoute = path.startsWith('/api/admin/');
    if (adminRoute) requireThat(await this.isAdmin(request), 'Inicia sesión como administrador.', 401);
    if (path === '/api/admin/quizzes' && method === 'GET') return json({ quizzes: this.quizzes });
    if (path === '/api/admin/quizzes' && method === 'POST') {
      const input = await body(request);
      const validated = validateQuiz(input);
      const existing = this.quizzes.find(q => q.id === input.id);
      requireThat(existing || this.quizzes.length < 50, 'Puedes guardar hasta 50 cuestionarios.');
      const quiz = { ...validated, id: existing?.id ?? crypto.randomUUID(), updatedAt: Date.now() };
      this.quizzes = existing ? this.quizzes.map(q => q.id === existing.id ? quiz : q) : [...this.quizzes, quiz];
      await writeDocument(this.ctx.storage, 'quizzes', this.quizzes);
      return json({ quiz });
    }
    if (path === '/api/admin/delete' && method === 'POST') {
      const input = await body(request);
      requireThat(this.quizzes.some(q => q.id === input.id), 'Ese cuestionario ya no existe.', 404);
      this.quizzes = this.quizzes.filter(q => q.id !== input.id);
      await writeDocument(this.ctx.storage, 'quizzes', this.quizzes);
      return json({ ok: true });
    }
    if (path === '/api/admin/start' && method === 'POST') {
      const input = await body(request);
      requireThat(!this.room, 'Finaliza la partida actual antes de abrir otra.', 409);
      const quiz = this.quizzes.find(q => q.id === input.id);
      requireThat(quiz, 'El cuestionario ya no existe.', 404);
      this.room = newRoom(quiz);
      await this.persist(); this.broadcast();
      return json({ ok: true });
    }
    if (path === '/api/admin/action' && method === 'POST') {
      const { action, roomId, round } = await body(request);
      requireThat(this.room && roomId === this.room.id, 'La partida ha cambiado. Actualiza la pantalla.', 409);
      requireThat(round === `${this.room.id}:${this.room.index}`, 'La pregunta ha cambiado. Actualiza la pantalla.', 409);
      if (action === 'end') {
        this.room = null;
      } else advanceRoom(this.room, action);
      await this.persist(); this.broadcast();
      return json({ ok: true });
    }
    if (path === '/api/admin/kick' && method === 'POST') {
      const { id, roomId } = await body(request);
      requireThat(this.room && roomId === this.room.id, 'La partida ha cambiado.', 409);
      const player = this.room.players.find(p => p.id === id && !p.kicked);
      requireThat(player, 'El jugador ya no está en la sala.', 404);
      // Elimina también sus respuestas; el registro mínimo impide reutilizar su sesión.
      player.kicked = true; player.answers = {}; player.tokenHash = null; player.name = ''; player.score = 0;
      if (this.room.phase === 'question' && this.room.players.filter(p => !p.kicked).every(p => Object.hasOwn(p.answers, this.room.index))) this.room.phase = 'closed';
      await this.persist(); this.broadcast();
      return json({ ok: true });
    }
    if (path === '/api/join' && method === 'POST') {
      const previous = await this.currentPlayer(request);
      if (previous) return json({ ok: true });
      const input = await body(request);
      const player = addPlayer(this.room, input.name, input.animal);
      const token = crypto.randomUUID() + crypto.randomUUID();
      player.tokenHash = await sha(token);
      await this.persist(); this.broadcast();
      return json({ ok: true }, 200, { 'Set-Cookie': cookie(request, 'kahus_player', token, TWELVE_HOURS / 1000) });
    }
    if (path === '/api/answer' && method === 'POST') {
      const player = await this.currentPlayer(request);
      requireThat(player, 'Tu sesión ya no pertenece a esta partida.', 401);
      const input = await body(request);
      recordAnswer(this.room, player, input.round, input.choice);
      await this.persist(); this.broadcast();
      return json({ ok: true });
    }
    if (path === '/api/state' && method === 'GET') {
      const role = url.searchParams.get('role') ?? 'player';
      requireThat(['player','display','admin'].includes(role), 'Pantalla no válida.');
      if (role === 'admin') requireThat(await this.isAdmin(request), 'Tu sesión de administrador ha caducado.', 401);
      const player = role === 'player' ? await this.currentPlayer(request) : null;
      return json(publicState(this.room, role, player?.id));
    }
    if (path === '/api/ws' && method === 'GET') {
      requireThat(request.headers.get('Upgrade') === 'websocket', 'Se requiere una conexión WebSocket.', 426);
      const role = url.searchParams.get('role') ?? 'player';
      requireThat(['player','display','admin'].includes(role), 'Pantalla no válida.');
      if (role === 'admin') requireThat(await this.isAdmin(request), 'Inicia sesión como administrador.', 401);
      const player = role === 'player' ? await this.currentPlayer(request) : null;
      const tag = role === 'player' ? `player:${player?.id ?? 'visitor'}` : role;
      const existing = this.ctx.getWebSockets(tag);
      if (role === 'player' && player) for (const ws of existing) ws.close(4000, 'Otra pestaña ha recuperado tu sesión');
      else requireThat(existing.length < (role === 'player' ? 80 : 8), 'Hay demasiadas conexiones abiertas.', 429);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server, [tag]);
      const adminToken = cookies(request).kahus_admin;
      server.serializeAttachment({ role, playerId: player?.id, authHash: role === 'admin' ? await sha(adminToken) : null, expiry: role === 'admin' ? Number(adminToken.split('.')[0]) : Date.now() + TWELVE_HOURS });
      server.send(JSON.stringify(publicState(this.room, role, player?.id)));
      return new Response(null, { status: 101, webSocket: client });
    }
    return json({ error: 'Ruta no encontrada.' }, 404);
  }
  broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      const meta = ws.deserializeAttachment();
      try {
        if (!meta || meta.expiry < Date.now() || (meta.role === 'admin' && !this.sessions.some(s => s.hash === meta.authHash))) { ws.close(4001, 'Sesión caducada'); continue; }
        ws.send(JSON.stringify(publicState(this.room, meta.role, meta.playerId)));
      } catch { /* La reconexión recupera el estado desde el almacenamiento. */ }
    }
  }
  webSocketMessage(ws, message) {
    if (message !== 'ping') ws.close(1008, 'Solo se permiten mensajes de mantenimiento');
  }
  webSocketClose(ws, code, reason) { ws.close(code, reason); }
  webSocketError(ws) { ws.close(1011, 'Error de conexión'); }
  alarm() { return this.serial(async () => { await this.expire(); await this.persist(); }); }
}
