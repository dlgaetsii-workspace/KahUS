import { leaderboardMarkup } from './leaderboard.js';
import { animalNames, avatar } from './animals.js';
import { parseTemplate, exampleTemplate, toCSV } from './templates.js';
import { validateQuiz } from './quiz-format.js';
import { renderQuizPreview } from './preview.js';

const $ = (s, parent = document) => parent.querySelector(s);
const app = $('#app');
const role = location.pathname === '/admin' ? 'admin' : location.pathname === '/pantalla' ? 'display' : 'player';
const letters = ['A','B','C','D'];
const colors = ['red','green','blue','yellow'];
let state = { room: null, now: Date.now() }, quizzes = [], admin = false, view = 'library', draft = null, dirty = false;
let chosenAnimal = 'fox', nameDraft = '', socket, heartbeat, reconnectTimer, retry = 0, stopped = false, offset = 0, connected = false, pendingAnswer = false, sending = false;
let toastTimer;
let preview = null;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function button(text, action, cls = '', attrs = '') { return '<button type="button" class="button ' + cls + '" data-action="' + action + '" ' + attrs + '>' + text + '</button>'; }
function toast(message) { const el = $('#toast'); el.textContent = message; el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => el.hidden = true, 5000); }
async function confirmAction(title, copy) {
  const dialog = $('#confirm-dialog'); $('#confirm-title').textContent = title; $('#confirm-copy').textContent = copy;
  dialog.returnValue = ''; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once:true }));
}
async function api(path, data) {
  const response = await fetch(path, { method: data === undefined ? 'GET' : 'POST', headers: data === undefined ? {} : { 'Content-Type':'application/json' }, body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok) { const error = new Error(result.error || 'No se ha podido conectar.'); error.status = response.status; throw error; }
  return result;
}
function connectionStatus(value, label) { connected = value; $('#connection').className = 'connection ' + (value ? 'online' : 'offline'); $('#connection').textContent = label; document.querySelectorAll('.answer-button').forEach(b => b.disabled = !value || pendingAnswer || Boolean(state.room?.me?.answered) || state.room?.phase !== 'question'); }
function receive(data) { state = data; offset = data.now - Date.now(); pendingAnswer = Boolean(data.room?.me?.answered); render(); updateTimer(); }
function connect() {
  clearTimeout(reconnectTimer); clearInterval(heartbeat);
  if (socket) { socket.onclose = null; socket.close(); }
  stopped = false;
  socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/ws?role=' + role);
  socket.onopen = () => { retry = 0; connectionStatus(true, 'En directo'); heartbeat = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send('ping'); }, 25000); };
  socket.onmessage = event => { if (event.data !== 'pong') receive(JSON.parse(event.data)); };
  socket.onclose = event => {
    clearInterval(heartbeat); connectionStatus(false, 'Reconectando…');
    if (event.code === 4000) { stopped = true; toast('Tu sesión está abierta en otra pestaña. Usa esa pestaña o recarga esta.'); return; }
    if (event.code === 4001 && role === 'admin') { admin = false; render(); return; }
    if (!stopped) reconnectTimer = setTimeout(connect, Math.min(10000, 1000 * 2 ** retry++) + Math.random() * 300);
  };
  socket.onerror = () => connectionStatus(false, 'Sin conexión');
}
function nav() {
  $('#nav').innerHTML = role === 'admin' && admin ? '<a class="nav-link" href="/pantalla" target="_blank" rel="noopener">Pantalla ↗</a>' + button('Salir', 'logout', 'quiet small') : role === 'display' ? '<span class="pill">PANTALLA DE JUEGO</span>' : '<a class="nav-link" href="/admin">Administración ↗</a>';
}
function render() {
  nav();
  if (role === 'admin') {
    if (!admin) return renderLogin();
    if (view === 'editor') return;
    if (view === 'preview') { app.innerHTML = renderQuizPreview(preview); return; }
    if (view === 'live' && !state.room) view = 'library';
    return view === 'live' ? renderControl() : renderLibrary();
  }
  if (role === 'display') return renderDisplay();
  renderPlayer();
}
function renderLogin() {
  if ($('#login-form')) return;
  app.innerHTML = '<section class="login-wrap"><span class="eyebrow">EL JUEGO EMPIEZA CONTIGO</span><h1>Hola, anfitrión.</h1><p>Prepara tus preguntas, reúne al grupo y que empiece la partida.</p><form id="login-form"><label class="field-label" for="password">Contraseña de administración</label><input id="password" type="password" autocomplete="current-password" required placeholder="Tu contraseña" minlength="12"><p class="form-error" id="form-error" hidden></p><button class="button primary full" type="submit">Entrar al panel <span class="arrow">→</span></button></form></section>';
}
function renderJoin() {
  const room = state.room;
  const canJoin = room?.phase === 'lobby' && room.accepting;
  if ($('#join-form')) {
    $('#join-status').textContent = canJoin ? 'Sala abierta · ' + room.playerCount + ' jugadores' : room ? 'Partida en curso' : 'Esperando al anfitrión';
    $('#join-submit').disabled = !canJoin || sending;
    $('#join-submit').innerHTML = canJoin ? 'Entrar a la sala <span class="arrow">→</span>' : room ? 'La sala está cerrada' : 'Aún no hay partida';
    return;
  }
  app.innerHTML = '<section class="hero"><div class="hero-copy"><span class="eyebrow">ELIGE TU ANIMAL. DEMUESTRA LO QUE SABES.</span><h1>Una pregunta.<br>Cuatro opciones.<br><em>Tu momento.</em></h1><p>Entra, piensa rápido y juega con los tuyos. El siguiente puesto en el podio puede ser el tuyo.</p><span class="tag" id="join-status">' + (canJoin ? 'Sala abierta · ' + room.playerCount + ' jugadores' : room ? 'Partida en curso' : 'Esperando al anfitrión') + '</span><div class="hero-meta"><div class="tiny-animals">' + avatar('fox') + avatar('frog') + avatar('panda') + '</div><span>Hasta 60 jugadores. Una misma emoción.</span></div></div><div class="join-card"><div class="card-top"><div><h2>¿Te apuntas?</h2><p class="intro">Hazte un nombre en la sala.</p></div><span class="step">01 / 01</span></div><form id="join-form"><label class="field-label" for="nickname">Tu apodo</label><input id="nickname" name="nickname" maxlength="20" minlength="2" autocomplete="nickname" required placeholder="¿Cómo te llamamos?" value="' + esc(nameDraft) + '"><p class="hint">Entre 2 y 20 caracteres. Mejor con buen humor.</p><label class="field-label character-label">Elige a tu compañero</label><div class="animal-picker" role="group" aria-label="Elige un animal">' + Object.keys(animalNames).map(a => '<button type="button" class="animal-button ' + (a === chosenAnimal ? 'selected' : '') + '" data-animal="' + a + '" aria-label="' + animalNames[a] + '" aria-pressed="' + (a === chosenAnimal) + '">' + avatar(a) + '</button>').join('') + '</div><p class="form-error" id="form-error" hidden></p><button id="join-submit" class="button primary full" type="submit" ' + (!canJoin ? 'disabled' : '') + '>' + (canJoin ? 'Entrar a la sala <span class="arrow">→</span>' : room ? 'La sala está cerrada' : 'Aún no hay partida') + '</button><p class="fine-print">Sin cuentas. Sin descargas. Solo jugar.</p></form></div></section><div class="info-strip"><span><b>▦</b> Mira la pantalla grande</span><span><b>↗</b> Responde desde tu móvil</span><span><b>♧</b> Suma puntos y sube al podio</span></div>';
}
function renderLibrary() {
  const count = quizzes.reduce((n,q) => n + q.questions.length, 0);
  app.innerHTML = '<div class="page-heading"><div><span class="eyebrow">TU PRÓXIMA BUENA PARTIDA</span><h1>Todo listo para jugar.</h1><p>Prepara tus cuestionarios y elige con cuál empieza la diversión.</p></div><div class="page-actions">' + button('Importar plantilla', 'import', 'secondary') + button('<span>＋</span> Crear cuestionario', 'new', 'primary') + '</div></div>' + (state.room ? '<div class="live-banner"><div><strong>Hay una partida abierta</strong><p>' + esc(state.room.title) + ' · ' + state.room.playerCount + ' jugadores</p></div>' + button('Dirigir partida →','live','primary small') + '</div>' : '') + '<div class="stats-row"><div class="stat"><span class="stat-icon">▤</span><div><strong>' + quizzes.length + '</strong><small>Cuestionarios preparados</small></div></div><div class="stat"><span class="stat-icon">?</span><div><strong>' + count + '</strong><small>Preguntas para descubrir</small></div></div><div class="stat"><span class="stat-icon">♧</span><div><strong>60</strong><small>Jugadores en una sala</small></div></div></div><div class="section-heading"><h2>Tu colección</h2><span>Una idea, muchas partidas</span></div><div class="quiz-grid">' + quizzes.map((q,i) => '<article class="quiz-card"><div class="quiz-symbol">' + ['✳','◈','✦'][i % 3] + '</div><h3>' + esc(q.title) + '</h3><p>' + esc(q.description || 'Un nuevo reto para tu grupo.') + '</p><div class="quiz-meta">' + q.questions.length + (q.questions.length === 1 ? ' pregunta · ' : ' preguntas · ') + Math.ceil(q.questions.reduce((n,x) => n + x.seconds,0) / 60) + ' min de respuestas</div><div class="card-actions">' + button('Iniciar partida →','start','primary small start','data-id="' + q.id + '" ' + (state.room ? 'disabled' : '')) + button('Editar','edit','secondary small','data-id="' + q.id + '"') + button('Vista previa','preview','secondary small','data-id="' + q.id + '"') + button('Exportar','export','quiet small','data-id="' + q.id + '"') + '<button class="icon-button" data-action="duplicate" data-id="' + q.id + '" aria-label="Duplicar ' + esc(q.title) + '" title="Duplicar">⧉</button><button class="icon-button" data-action="delete" data-id="' + q.id + '" aria-label="Eliminar ' + esc(q.title) + '" title="Eliminar">×</button></div></article>').join('') + '<button class="quiz-card new-card" data-action="new"><span class="plus">＋</span><strong>Una nueva idea</strong><span class="hint">Crea tu próximo cuestionario</span></button></div>' + importHelp();
}

function downloadFile(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content],{type}));
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function importHelp() {
  return '<section class="template-help"><div><span class="eyebrow">TUS PREGUNTAS, SIN RELLENARLO TODO A MANO</span><h2>Empieza con una plantilla.</h2><p>Descarga el ejemplo, rellena sus filas y carga el archivo CSV o JSON. Revisarás el cuestionario antes de guardarlo.</p><p class="hint">Un archivo = un cuestionario. En CSV, una fila por pregunta: título, descripción, pregunta, A, B, C, D, correcta (A–D), segundos e imagen HTTPS opcional. Hasta 100 preguntas · 384 KB. Guarda el CSV en UTF-8.</p></div><div class="template-buttons">'+button('Descargar CSV','template-csv','secondary small')+button('Descargar JSON','template-json','secondary small')+'</div><input type="file" id="template-file" accept=".csv,.json,text/csv,application/json" hidden></section>';
}
app.addEventListener('change', async event => {
  if (event.target.id !== 'template-file') return;
  const file = event.target.files?.[0]; if (!file) return;
  try {
    if (file.size > 384000) throw new Error('El archivo supera el máximo de 384 KB.');
    const imported = parseTemplate(await file.text(),file.name);
    openEditor(imported); dirty = true; renderEditor();
    toast('Plantilla cargada. Revisa las preguntas y pulsa Guardar cuestionario.');
  } catch (error) { toast(error.message); event.target.value = ''; }
});

function blankQuestion() { return { text:'', options:['','','',''], correct:0, seconds:20, image:'' }; }
function openEditor(quiz) { draft = quiz ? structuredClone(quiz) : { title:'', description:'', questions:[blankQuestion()] }; view = 'editor'; dirty = false; renderEditor(); }
function renderEditor() {
  app.innerHTML = '<section class="editor-shell"><div class="page-heading"><div><span class="eyebrow">DA FORMA AL RETO</span><h1>' + (draft.id ? 'Edita tu cuestionario.' : 'Una nueva partida empieza aquí.') + '</h1><p>Cuatro opciones, una respuesta correcta y un poco de curiosidad.</p></div>' + '<div class="page-actions">' + button('Vista previa','preview-draft','secondary small') + button('← Tu colección','library','secondary small') + '</div>' + '</div><form id="editor-form"><div class="editor-meta"><div><label class="field-label" for="quiz-title">Nombre del cuestionario</label><input id="quiz-title" data-quiz="title" required minlength="2" maxlength="90" placeholder="Ej. ¿Cuánto sabes de cine?" value="' + esc(draft.title) + '"></div><div><label class="field-label" for="quiz-description">Una pequeña descripción <span class="hint">(opcional)</span></label><input id="quiz-description" data-quiz="description" maxlength="240" placeholder="Un reto para los amantes de las buenas historias" value="' + esc(draft.description) + '"></div></div>' + draft.questions.map((q,i) => '<article class="question-card"><div class="question-heading"><h2>Pregunta ' + (i+1) + '</h2><div class="question-tools">' + button('↑','up','quiet small','data-index="' + i + '" aria-label="Subir pregunta" ' + (i === 0 ? 'disabled' : '')) + button('↓','down','quiet small','data-index="' + i + '" aria-label="Bajar pregunta" ' + (i === draft.questions.length - 1 ? 'disabled' : '')) + button('Eliminar','remove-question','quiet small','data-index="' + i + '" ' + (draft.questions.length === 1 ? 'disabled' : '')) + '</div></div><label class="field-label" for="question-' + i + '">Enunciado</label><textarea id="question-' + i + '" data-question="' + i + '" data-field="text" required maxlength="300" placeholder="¿Qué quieres preguntar?">' + esc(q.text) + '</textarea><div class="options-editor">' + q.options.map((o,j) => '<label class="option-field"><span class="option-letter ' + colors[j] + '">' + letters[j] + '</span><input type="text" data-question="' + i + '" data-option="' + j + '" required maxlength="160" aria-label="Respuesta ' + letters[j] + ' de la pregunta ' + (i+1) + '" placeholder="Respuesta ' + letters[j] + '" value="' + esc(o) + '"><input type="radio" name="correct-' + i + '" data-question="' + i + '" data-correct="' + j + '" ' + (q.correct === j ? 'checked' : '') + ' aria-label="Marcar ' + letters[j] + ' como correcta en pregunta ' + (i+1) + '"></label>').join('') + '</div><p class="hint">Marca el círculo de la respuesta correcta.</p><div class="question-bottom"><div><label class="field-label" for="image-' + i + '">Imagen por URL <span class="hint">(opcional)</span></label><input id="image-' + i + '" type="url" pattern="https://.*" data-question="' + i + '" data-field="image" placeholder="https://…/imagen.jpg" value="' + esc(q.image) + '"><div id="preview-' + i + '">' + (q.image && /^https:\/\//.test(q.image) ? '<img class="image-preview" src="' + esc(q.image) + '" referrerpolicy="no-referrer" alt="Vista previa de la pregunta" loading="lazy">' : '') + '</div></div><div><label class="field-label" for="seconds-' + i + '">Segundos</label><input id="seconds-' + i + '" type="number" min="5" max="180" required data-question="' + i + '" data-field="seconds" value="' + q.seconds + '"></div></div></article>').join('') + '<p class="form-error" id="form-error" hidden></p><div class="editor-footer">' + button('＋ Añadir pregunta','add-question','secondary',draft.questions.length >= 100 ? 'disabled' : '') + '<small id="save-note">' + draft.questions.length + (draft.questions.length === 1 ? ' pregunta · ' : ' preguntas · ') + (dirty ? 'Cambios sin guardar' : 'Listo para editar') + '</small><button type="submit" class="button primary">Guardar cuestionario ✓</button></div></form></section>';
}
function qrMarkup() {
  if (!window.qrcode) return '<p class="hint">Comparte el enlace de abajo para entrar.</p>';
  const qr = window.qrcode(0,'M'); qr.addData(location.origin + '/'); qr.make();
  return '<div class="qr">' + qr.createImgTag(5, 1, 'Escanea para entrar en la partida') + '</div>';
}
function joinPanel() { return '<span class="eyebrow">UN ENLACE PARA TODOS</span>' + qrMarkup() + '<div class="join-url">' + esc(location.host) + '</div><div class="control-actions">' + button('Copiar enlace','copy','secondary full small') + '</div>'; }
function miniOptions(room) { return '<div class="mini-options">' + room.question.options.map((o,i) => '<div class="mini-option ' + (room.question.correct === i ? 'correct-outline' : '') + '"><span class="option-letter ' + colors[i] + '">' + letters[i] + '</span>' + esc(o) + '</div>').join('') + '</div>'; }
function controlButton(room) {
  const phase = room.phase;
  if (phase === 'lobby') return button('Empezar primera pregunta →','question','primary','data-room-action ' + (!room.playerCount ? 'disabled' : ''));
  if (phase === 'question') return button('Cerrar respuestas','close','secondary','data-room-action');
  if (phase === 'closed') return button('Revelar respuesta ✓','reveal','primary','data-room-action');
  if (phase === 'results') return room.questionNumber < room.totalQuestions ? button('Mostrar clasificación →','leaderboard','primary','data-room-action') : button('Preparar el podio →','podium','primary','data-room-action');
  if (phase === 'leaderboard') return button('Siguiente pregunta →','question','primary','data-room-action');
  if (phase === 'podium') return room.revealed < 3 ? button('Revelar ' + ['tercer','segundo','primer'][room.revealed] + ' puesto →','podium-next','primary','data-room-action') : '<span class="tag">¡Partida completada!</span>';
  return '';
}
function renderControl() {
  const r = state.room; if (!r) return;
  const labels = { lobby:'Sala de espera', question:'Respuestas abiertas', closed:'Respuestas cerradas', results:'Resultado de la pregunta', leaderboard:'Clasificación general', podium:'El gran momento' };
  app.innerHTML = '<div class="page-heading"><div><span class="eyebrow">TÚ LLEVAS EL RITMO</span><h1>' + esc(r.title) + '</h1><p>' + labels[r.phase] + ' · ' + r.playerCount + ' jugadores</p></div><div class="page-actions">' + button('← Colección','library','secondary small') + '<a class="button secondary small" href="/pantalla" target="_blank" rel="noopener">Abrir pantalla ↗</a></div></div><div class="control-layout"><div><section class="control-card"><span class="phase-label">' + labels[r.phase].toUpperCase() + '</span>' + (r.phase === 'lobby' ? '<div class="spacer"></div><h2>Que nadie se quede fuera.</h2><p>Proyecta la pantalla de juego y comparte el enlace o el QR. Cuando estéis todos, empieza la primera pregunta.</p><div class="number-row"><div><strong>' + r.playerCount + '<small> / 60</small></strong><small>Jugadores en la sala</small></div><div><strong>' + r.totalQuestions + '</strong><small>Preguntas preparadas</small></div></div>' : r.phase === 'leaderboard' ? leaderboardMarkup(r) : r.phase === 'podium' ? podiumMarkup(r) : '<div class="room-label spacer">Pregunta ' + r.questionNumber + ' de ' + r.totalQuestions + '</div><div class="question-mini">' + esc(r.question.text) + '</div>' + (r.question.image ? '<img class="question-image" src="' + esc(r.question.image) + '" referrerpolicy="no-referrer" alt="Imagen de la pregunta">' : '') + miniOptions(r) + '<div class="timer-line"><span>' + r.answerCount + ' de ' + r.playerCount + ' respuestas</span><span class="time-value" data-timer></span></div><div class="progress-track"><div class="progress-fill" data-progress></div></div>') + '<div class="control-actions">' + controlButton(r) + (r.phase === 'lobby' ? button(r.accepting ? 'Cerrar entrada' : 'Abrir entrada','lock','secondary','data-room-action') : '') + '</div></section><div class="control-actions">' + button('Finalizar partida','end','quiet small','data-room-action') + '</div></div><aside><section class="control-card">' + joinPanel() + '</section><section class="control-card"><div class="section-heading"><h3>La sala</h3><span>' + r.playerCount + ' / 60</span></div><div class="player-list">' + (r.players.length ? r.players.map(p => '<div class="player-row">' + avatar(p.animal) + '<span>' + esc(p.name) + '</span><small>' + (r.phase === 'lobby' ? 'Listo' : p.answered ? '✓' : '…') + '</small><button data-action="kick" data-id="' + p.id + '" aria-label="Expulsar a ' + esc(p.name) + '" title="Expulsar">×</button></div>').join('') : '<p class="hint">Los participantes aparecerán aquí.</p>') + '</div></section></aside></div>';
}
function podiumMarkup(r) {
  return '<div class="podium">' + [1,0,2].map(i => { const p = r.podium[i]; const revealed = r.revealed >= 3 - i; return '<div class="podium-place ' + ['first','second','third'][i] + (revealed ? '' : ' hidden') + '">' + (p ? '<div class="podium-person">' + avatar(p.animal) + '<strong>' + esc(p.name) + '</strong><small>' + p.score.toLocaleString('es') + ' puntos</small></div>' : '<div class="podium-placeholder">' + (revealed ? '—' : '?') + '</div>') + '<div class="podium-block">' + (i+1) + '</div></div>'; }).join('') + '</div>';
}
function renderDisplay() {
  document.body.classList.add('screen');
  const r = state.room;
  if (!r) { app.innerHTML = '<section class="display-stage"><span class="eyebrow">LA DIVERSIÓN ESTÁ A PUNTO DE EMPEZAR</span><h1>Reúne a los tuyos.</h1><p>El anfitrión abrirá una partida en un momento.</p><div class="display-lobby"><div class="join-card">' + joinPanel() + '</div><div class="big-animal">' + avatar('fox') + avatar('frog') + avatar('panda') + '</div></div></section>'; return; }
  let content;
  if (r.phase === 'lobby') content = '<h1>' + esc(r.title) + '</h1><p>Elige tu animal. La próxima pregunta es para ti.</p><div class="display-lobby"><div class="join-card"><span class="eyebrow">ESCANEA Y ENTRA</span>' + qrMarkup() + '<div class="join-url">' + esc(location.host) + '</div><p class="hint">' + (r.accepting ? 'Entrada abierta' : 'Entrada cerrada') + '</p></div><div><div class="section-heading"><h2>Ya estamos aquí</h2><span>' + r.playerCount + ' / 60 jugadores</span></div><div class="lobby-animals">' + (r.players.length ? r.players.map(p => '<div class="lobby-player">' + avatar(p.animal) + '<span>' + esc(p.name) + '</span></div>').join('') : '<p>Esperando a los primeros valientes…</p>') + '</div></div></div>';
  else if (r.phase === 'leaderboard') content = '<span class="eyebrow">CADA RESPUESTA CUENTA</span><h1>Así va la partida.</h1>' + leaderboardMarkup(r);
  else if (r.phase === 'podium') content = '<span class="eyebrow">UNA BUENA PARTIDA MERECE UN GRAN FINAL</span><h1>' + (r.revealed === 3 ? '¡Estos son los ganadores!' : 'Un sitio entre los mejores.') + '</h1>' + podiumMarkup(r) + '<p>' + (r.revealed === 3 ? 'Gracias por jugar. ¿Repetimos?' : 'El anfitrión irá revelando cada puesto.') + '</p>';
  else content = '<span class="eyebrow">PREGUNTA ' + r.questionNumber + ' DE ' + r.totalQuestions + '</span><h1>' + esc(r.question.text) + '</h1>' + (r.question.image ? '<img class="question-image" src="' + esc(r.question.image) + '" referrerpolicy="no-referrer" alt="Imagen de la pregunta">' : '') + '<div class="timer-line"><span>' + (r.phase === 'results' ? 'Esta es la respuesta correcta' : r.phase === 'closed' ? 'Respuestas cerradas. Espera al anfitrión.' : 'Elige una respuesta en tu móvil') + '</span><span><b>' + r.answerCount + '</b> / ' + r.playerCount + ' respuestas <span class="time-value" data-timer></span></span></div><div class="progress-track"><div class="progress-fill" data-progress></div></div><div class="display-options">' + r.question.options.map((o,i) => '<div class="display-option ' + (r.question.correct === i ? 'correct-outline' : '') + '"><span class="option-letter ' + colors[i] + '">' + letters[i] + '</span><strong>' + esc(o) + '</strong>' + (r.phase === 'results' ? '<small>' + r.question.counts[i] + ' votos' + (r.question.correct === i ? ' ✓' : '') + '</small>' : '') + '</div>').join('') + '</div>';
  app.innerHTML = '<section class="display-stage"><div class="display-heading"><span>UNA SALA. MUCHAS MENTES.</span><span>' + r.playerCount + ' jugadores conectados a la partida</span></div>' + content + '</section>';
}
function renderPlayer() {
  const r = state.room;
  if (!r?.me) return renderJoin();
  const me = r.me;
  const identity = '<div class="player-identity">' + avatar(me.animal) + '<div><strong>' + esc(me.name) + '</strong><small>' + me.score.toLocaleString('es') + ' puntos</small></div></div>';
  let content;
  if (r.phase === 'lobby') content = '<span class="eyebrow">ESTÁS DENTRO</span><h1>Buen equipo, ' + esc(me.name) + '.</h1><div class="big-animal">' + avatar(me.animal) + '</div><p>Mira la pantalla grande.<br>El anfitrión empezará en un momento.</p><span class="tag">' + r.playerCount + ' jugadores en la sala</span><div class="wait-dots" aria-hidden="true"><i></i><i></i><i></i></div>';
  else if (r.phase === 'question' && !me.answered) content = '<span class="eyebrow">PREGUNTA ' + r.questionNumber + ' DE ' + r.totalQuestions + '</span><h1>Ahora te toca.</h1><p>Mira las opciones en la pantalla grande.</p><div class="timer-line"><span>Una respuesta. Confía en ti.</span><span class="time-value" data-timer></span></div><div class="progress-track"><div class="progress-fill" data-progress></div></div><div class="answer-grid">' + letters.map((l,i) => '<button class="answer-button ' + colors[i] + '" data-choice="' + i + '" aria-label="Respuesta ' + l + '" ' + (!connected || pendingAnswer ? 'disabled' : '') + '>' + l + '</button>').join('') + '</div>';
  else if (r.phase === 'question' || r.phase === 'closed') content = '<div class="result-card"><div class="result-icon">' + (me.answered ? '✓' : '⌛') + '</div><h1>' + (me.answered ? 'Respuesta guardada.' : 'Se acabó el tiempo.') + '</h1><p>' + (me.answered ? 'Has elegido la opción <strong>' + letters[me.choice] + '</strong>.<br>Ahora, espera el resultado.' : 'Esta pregunta ya está cerrada.<br>Prepárate para la siguiente.') + '</p><div class="wait-dots" aria-hidden="true"><i></i><i></i><i></i></div></div>';
  else if (r.phase === 'results') content = '<div class="result-card"><div class="result-icon ' + (me.correct ? '' : 'wrong') + '">' + (me.correct ? '✓' : '×') + '</div><h1>' + (me.correct ? '¡Bien jugado!' : me.answered ? 'La próxima es tuya.' : 'Una más para aprender.') + '</h1><span class="score-large">+' + me.points.toLocaleString('es') + '</span><p>puntos en esta pregunta</p><hr class="divider"><small>Puesto ' + me.rank + ' de ' + r.playerCount + ' · ' + me.score.toLocaleString('es') + ' puntos en total</small></div><p>Mira la pantalla. El anfitrión dará el siguiente paso.</p>';
  else if (r.phase === 'leaderboard') content = '<div class="result-card"><span class="eyebrow">TU CLASIFICACIÓN</span><h1>Puesto ' + me.rank + ' de ' + r.playerCount + '</h1><span class="score-large">' + me.score.toLocaleString('es') + '</span><p>puntos en total</p><hr class="divider"><small>+' + me.points.toLocaleString('es') + ' puntos en esta pregunta</small></div><p>Los cinco primeros aparecen en la pantalla grande.<br>Prepárate para la siguiente pregunta.</p>';
  else if (r.phase === 'podium') content = '<span class="eyebrow">EL GRAN MOMENTO</span><h1>' + (r.revealed === 3 ? '¡Gracias por jugar!' : 'Todas las miradas al podio.') + '</h1>' + podiumMarkup(r) + '<p>Has terminado con <strong>' + me.score.toLocaleString('es') + ' puntos</strong>.<br>' + (r.revealed === 3 ? 'Una buena excusa para volver a jugar.' : 'El anfitrión está revelando los puestos.') + '</p>';
  app.innerHTML = '<section class="player-stage">' + identity + content + '</section>';
}
function updateTimer() {
  const r = state.room;
  const remaining = r?.phase === 'question' ? Math.max(0, r.deadline - (Date.now() + offset)) : 0;
  document.querySelectorAll('[data-timer]').forEach(el => el.textContent = r?.phase === 'question' ? Math.ceil(remaining / 1000) + ' s' : '');
  const duration = r ? r.deadline - r.startedAt : 1;
  document.querySelectorAll('[data-progress]').forEach(el => el.style.width = (remaining / duration * 100 || 0) + '%');
  if (r?.phase === 'question' && remaining === 0) document.querySelectorAll('.answer-button').forEach(b => b.disabled = true);
}
function showFormError(error) { const el = $('#form-error'); if (el) { el.textContent = error.message; el.hidden = false; el.scrollIntoView({ block:'nearest' }); } else toast(error.message); }
async function loadQuizzes() { quizzes = (await api('/api/admin/quizzes')).quizzes; }
async function refresh() { receive(await api('/api/state?role=' + role)); }
async function saveDraft() { const result = await api('/api/admin/quizzes', draft); dirty = false; draft = result.quiz; await loadQuizzes(); view = 'library'; render(); toast('Cuestionario guardado. Ya está listo para jugar.'); }
app.addEventListener('input', event => {
  const el = event.target;
  if (el.id === 'nickname') nameDraft = el.value;
  if (view !== 'editor' || !draft) return;
  if (el.dataset.quiz) { draft[el.dataset.quiz] = el.value; dirty = true; }
  if (el.dataset.question !== undefined) {
    const q = draft.questions[Number(el.dataset.question)];
    if (el.dataset.option !== undefined) q.options[Number(el.dataset.option)] = el.value;
    else if (el.dataset.correct !== undefined) q.correct = Number(el.dataset.correct);
    else q[el.dataset.field] = el.dataset.field === 'seconds' ? Number(el.value) : el.value;
    dirty = true;
    if (el.dataset.field === 'image') { const preview = $('#preview-' + el.dataset.question); preview.innerHTML = /^https:\/\//.test(el.value) ? '<img class="image-preview" src="' + esc(el.value) + '" referrerpolicy="no-referrer" alt="Vista previa de la pregunta">' : ''; }
  }
  if ($('#save-note')) $('#save-note').textContent = draft.questions.length + ' preguntas · Cambios sin guardar';
});
app.addEventListener('submit', async event => {
  event.preventDefault(); if (sending) return;
  const form = event.target, submit = $('button[type=submit]',form); sending = true; submit.disabled = true;
  try {
    if (form.id === 'login-form') { await api('/api/login', { password:$('#password').value }); admin = true; await loadQuizzes(); app.innerHTML = ''; render(); connect(); }
    else if (form.id === 'join-form') { await api('/api/join', { name:$('#nickname').value, animal:chosenAnimal }); await refresh(); connect(); }
    else if (form.id === 'editor-form') await saveDraft();
  } catch (error) { showFormError(error); }
  finally { sending = false; if (submit.isConnected) submit.disabled = false; if (form.id === 'join-form' && $('#join-submit')) $('#join-submit').disabled = !(state.room?.phase === 'lobby' && state.room.accepting); }
});
app.addEventListener('error', event => { if (event.target.tagName === 'IMG') { event.target.hidden = true; if (!event.target.dataset.failed) { event.target.dataset.failed = '1'; const caption = document.createElement('p'); caption.className = 'hint'; caption.textContent = 'La imagen no está disponible.'; event.target.after(caption); } } }, true);
document.addEventListener('click', async event => {
  const animalButton = event.target.closest('[data-animal]');
  if (animalButton) { chosenAnimal = animalButton.dataset.animal; document.querySelectorAll('[data-animal]').forEach(el => { el.classList.toggle('selected',el === animalButton); el.setAttribute('aria-pressed',String(el === animalButton)); }); return; }
  const answer = event.target.closest('[data-choice]');
  if (answer) {
    if (pendingAnswer || !connected || state.room?.me?.answered) return;
    pendingAnswer = true; answer.classList.add('chosen'); document.querySelectorAll('[data-choice]').forEach(b => b.disabled = true);
    try { await api('/api/answer', { round:state.room.round, choice:Number(answer.dataset.choice) }); await refresh(); }
    catch (error) { pendingAnswer = false; toast(error.message); await refresh().catch(() => {}); }
    return;
  }
  const target = event.target.closest('[data-action]'); if (!target || target.disabled || sending) return;
  const action = target.dataset.action, id = target.dataset.id;
  const quiz = quizzes.find(q => q.id === id);
  try {

    if (action === 'import') { document.querySelector('#template-file').click(); return; }
    if (action === 'template-csv') { downloadFile(toCSV(exampleTemplate()),'plantilla-kahus.csv','text/csv;charset=utf-8'); return; }
    if (action === 'template-json') { downloadFile(JSON.stringify(exampleTemplate(),null,2),'plantilla-kahus.json','application/json'); return; }
    if (action === 'export') { const {title,description,questions} = quiz; downloadFile(JSON.stringify({title,description,questions},null,2),'cuestionario-kahus.json','application/json'); return; }
    if (action === 'preview' || action === 'preview-draft') {
      const source = action === 'preview-draft' ? validateQuiz(draft) : validateQuiz(quiz);
      preview = {quiz:structuredClone(source),index:0,revealed:false,device:'display',choice:null,returnView:view};
      view = 'preview'; render(); window.scrollTo({top:0}); return;
    }
    if (action === 'preview-exit') { view = preview.returnView; preview = null; if (view === 'editor') renderEditor(); else render(); return; }
    if (action.startsWith('preview-') && preview) {
      if (action === 'preview-device') preview.device = target.dataset.device;
      if (action === 'preview-reveal') preview.revealed = !preview.revealed;
      if (action === 'preview-choice') preview.choice = Number(target.dataset.choicePreview);
      if (action === 'preview-next' || action === 'preview-prev') { preview.index += action === 'preview-next' ? 1 : -1; preview.revealed = false; preview.choice = null; }
      render(); return;
    }
    if (action === 'copy') { await navigator.clipboard.writeText(location.origin + '/'); toast('Enlace copiado. Compártelo con el grupo.'); return; }
    if (action === 'new' || action === 'edit') return openEditor(quiz);
    if (action === 'library') { if (dirty && !await confirmAction('¿Salir sin guardar?', 'Los cambios del cuestionario se perderán.')) return; dirty = false; view = 'library'; await loadQuizzes(); render(); return; }
    if (action === 'live') { view = 'live'; render(); return; }
    if (action === 'add-question') { draft.questions.push(blankQuestion()); dirty = true; renderEditor(); document.querySelectorAll('.question-card').item(draft.questions.length-1).scrollIntoView({ block:'start' }); return; }
    if (['remove-question','up','down'].includes(action)) { const i = Number(target.dataset.index); if (action === 'remove-question') { if (!await confirmAction('¿Eliminar esta pregunta?', 'Se eliminará del cuestionario al guardar los cambios.')) return; draft.questions.splice(i,1); } else { const j = i + (action === 'up' ? -1 : 1); [draft.questions[i],draft.questions[j]] = [draft.questions[j],draft.questions[i]]; } dirty = true; renderEditor(); return; }
    if (action === 'delete' && !await confirmAction('¿Eliminar «' + quiz.title + '»?', 'El cuestionario se borrará de tu colección. Una partida ya iniciada seguirá funcionando.')) return;
    if (action === 'end' && !await confirmAction('¿Finalizar esta partida?', 'Se cerrará la sala y se borrarán participantes y puntuaciones. El cuestionario seguirá guardado.')) return;
    if (action === 'kick' && !await confirmAction('¿Expulsar al participante?', 'Se eliminarán su participación y puntuación de esta partida.')) return;
    sending = true; target.disabled = true;
    if (action === 'logout') { await api('/api/logout',{}); stopped = true; clearInterval(heartbeat); clearTimeout(reconnectTimer); socket?.close(); admin = false; app.innerHTML = ''; render(); return; }
    if (action === 'duplicate') { const copy = structuredClone(quiz); delete copy.id; copy.title = (copy.title.slice(0,82) + ' (copia)'); await api('/api/admin/quizzes',copy); await loadQuizzes(); render(); toast('Copia creada. Puedes editarla por separado.'); }
    if (action === 'delete') { await api('/api/admin/delete',{ id }); await loadQuizzes(); render(); toast('Cuestionario eliminado.'); }
    if (action === 'start') { await api('/api/admin/start',{ id }); view = 'live'; await refresh(); }
    if (action === 'kick') { await api('/api/admin/kick',{ id, roomId:state.room.id }); await refresh(); }
    if (target.hasAttribute('data-room-action')) { await api('/api/admin/action',{ action, roomId:state.room.id, round:state.room.round }); await refresh(); }
  } catch (error) { toast(error.message); if (error.status === 401 && role === 'admin') { admin = false; app.innerHTML = ''; render(); } }
  finally { sending = false; if (target.isConnected) target.disabled = false; }
});
window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !stopped && (role !== 'admin' || admin)) { refresh().catch(() => {}); if (socket?.readyState !== WebSocket.OPEN) connect(); } });
window.addEventListener('online', () => { if (!stopped && (role !== 'admin' || admin)) connect(); });
setInterval(updateTimer,200);
async function boot() {
  try {
    if (role === 'admin') { const session = await api('/api/session'); admin = session.admin; if (admin) { await loadQuizzes(); await refresh(); } else { render(); connectionStatus(false,'Acceso privado'); return; } }
    else await refresh();
    render(); connect();
  } catch (error) { app.innerHTML = '<div class="empty"><h2>No hemos podido conectar.</h2><p>' + esc(error.message) + '</p><div class="spacer"></div><button class="button primary" id="retry">Volver a intentar</button></div>'; $('#retry').onclick = boot; connectionStatus(false,'Sin conexión'); }
}
boot();
