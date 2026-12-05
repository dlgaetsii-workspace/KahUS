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
  requireThat(Array.isArray(input.questions) && input.questions.length > 0 && input.questions.length <= 100, 'Añade entre 1 y 100 preguntas.');
  const questions = input.questions.map((q, index) => {
    requireThat(q && typeof q === 'object' && !Array.isArray(q), 'La pregunta ' + (index+1) + ' no es válida.');
    const text = String(q.text ?? '').trim();
    requireThat(text.length > 0 && text.length <= 300, `Revisa el enunciado de la pregunta ${index + 1}.`);
    requireThat(Array.isArray(q.options) && q.options.length === 4, 'Cada pregunta debe tener cuatro respuestas.');
    const options = q.options.map(o => String(o).trim());
    requireThat(options.every(o => o.length > 0 && o.length <= 160), 'Completa las cuatro respuestas (máximo 160 caracteres).');
    requireThat(Number.isInteger(q.correct) && q.correct >= 0 && q.correct <= 3, 'Marca una respuesta correcta.');
    const seconds = Number(q.seconds);
    requireThat(Number.isInteger(seconds) && seconds >= 5 && seconds <= 180, 'El tiempo debe estar entre 5 y 180 segundos.');
    const image = String(q.image ?? '').trim();
    requireThat(image.length <= 2048, 'La URL de la imagen es demasiado larga.');
    if (image) {
      let url;
      try { url = new URL(image); } catch { throw new GameError('La URL de la imagen no es válida.'); }
      requireThat(url.protocol === 'https:' && !url.username && !url.password, 'Utiliza una URL HTTPS directa a una imagen.');
    }
    return { text, options, correct: q.correct, seconds, image };
  });
  return { title, description, questions };
}
