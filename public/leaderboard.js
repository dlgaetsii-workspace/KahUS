import { avatar } from './animals.js';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function leaderboardMarkup(room) {
  return '<div class="leaderboard"><div class="leaderboard-labels"><span>TOP 5 · CLASIFICACIÓN GENERAL</span><span>PUNTOS TOTALES</span></div><ol class="leaderboard-list">' + (room.leaderboard ?? []).map(p => '<li class="leaderboard-row' + (p.rank === 1 ? ' leader' : '') + '"><span class="leaderboard-rank" aria-label="Puesto ' + p.rank + '">' + p.rank + '</span>' + avatar(p.animal) + '<strong class="leaderboard-name">' + esc(p.name) + '</strong><span class="leaderboard-score">' + Number(p.score).toLocaleString('es') + '<small> puntos</small></span></li>').join('') + '</ol><p class="leaderboard-caption">Clasificación tras la pregunta ' + room.questionNumber + ' de ' + room.totalQuestions + '. El anfitrión dará paso a la siguiente.</p></div>';
}
