export class GameError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function requireThat(condition, message, status = 400) {
  if (!condition) throw new GameError(message, status);
}
export function validateQuiz(input) {
  requireThat(input && typeof input === 'object', 'Cuestionario no válido.');
  const title = String(input.title ?? '').trim();
  requireThat(title.length >= 2 && title.length <= 90, 'El título debe tener entre 2 y 90 caracteres.');
  const description = String(input.description ?? '').trim();
  requireThat(description.length <= 240, 'La descripción es demasiado larga.');
  const scoring = (input.scoring === undefined || input.scoring === null || input.scoring === '') ? 'speed' : input.scoring;
  requireThat(scoring === 'speed' || scoring === 'fixed', 'El modo de puntuación debe ser "speed" o "fixed".');
  requireThat(Array.isArray(input.questions) && input.questions.length > 0 && input.questions.length <= 100, 'Añade entre 1 y 100 preguntas.');
  const questions = input.questions.map((q, index) => {
    const prefix = `Pregunta ${index + 1}: `;
    requireThat(q && typeof q === 'object' && !Array.isArray(q), prefix + 'formato no válido.');
    const text = String(q.text ?? '').trim();
    requireThat(text.length > 0 && text.length <= 300, prefix + 'revisa el enunciado (1 a 300 caracteres).');
    requireThat(Array.isArray(q.options) && q.options.length === 4, prefix + 'cada pregunta debe tener cuatro respuestas.');
    const options = q.options.map(o => String(o ?? '').trim());
    requireThat(options.every(o => o.length > 0 && o.length <= 160), prefix + 'completa las cuatro respuestas (máximo 160 caracteres).');
    requireThat(Number.isInteger(q.correct) && q.correct >= 0 && q.correct <= 3, prefix + 'marca una respuesta correcta.');
    const seconds = Number(q.seconds);
    requireThat(Number.isInteger(seconds) && seconds >= 5 && seconds <= 180, prefix + 'el tiempo debe estar entre 5 y 180 segundos.');
    const image = String(q.image ?? '').trim();
    requireThat(image.length <= 2048, prefix + 'la URL de la imagen es demasiado larga.');
    if (image) {
      let url;
      try { url = new URL(image); } catch { throw new GameError(prefix + 'la URL de la imagen no es válida.'); }
      requireThat(url.protocol === 'https:' && !url.username && !url.password, prefix + 'utiliza una URL HTTPS directa a una imagen.');
    }
    return { text, options, correct: q.correct, seconds, image };
  });
  return { title, description, scoring, questions };
}
