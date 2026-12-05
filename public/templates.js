import { validateQuiz } from './quiz-format.js';
export const CSV_HEADERS = ['titulo','descripcion','pregunta','A','B','C','D','correcta','segundos','imagen'];
const error = message => { throw new Error(message); };
// CSV con coma, punto y coma o tabulador; respeta comillas y saltos de línea.
export function parseCSV(source) {
  source = source.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/,1)[0];
  const count = separator => {
    let quoted = false, total = 0;
    for (let i = 0; i < firstLine.length; i++) {
      if (firstLine[i] === '"') { if (quoted && firstLine[i+1] === '"') i++; else quoted = !quoted; }
      else if (!quoted && firstLine[i] === separator) total++;
    }
    return total;
  };
  const separator = [',',';','\t'].sort((a,b) => count(b)-count(a))[0];
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"') { if (source[i+1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } }
      else field += c;
    } else if (c === '"') {
      if (field.length || closed) error('CSV no válido: comillas dentro de una celda sin escapar.');
      quoted = true;
    } else if (c === separator) { row.push(field); field = ''; closed = false; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i+1] === '\n') i++;
      row.push(field); if (row.some(value=>value.trim())) rows.push(row);
      row = []; field = ''; closed = false;
    } else {
      if (closed && c.trim()) error('CSV no válido: hay texto después de cerrar las comillas.');
      if (!closed) field += c;
    }
  }
  if (quoted) error('CSV no válido: falta cerrar unas comillas.');
  row.push(field); if (row.some(value=>value.trim())) rows.push(row);
  if (rows.length < 2) error('El CSV debe incluir una cabecera y al menos una pregunta.');
  const headers = rows.shift().map(h=>h.trim().toLowerCase());
  if (new Set(headers).size !== headers.length) error('El CSV contiene columnas repetidas.');
  for (const key of ['pregunta','a','b','c','d','correcta']) if (!headers.includes(key)) error('Falta la columna «'+key+'». Descarga la plantilla de ejemplo.');
  const get = (row,key) => String(row[headers.indexOf(key)] ?? '').trim();
  let title = '', description = '';
  const questions = rows.map((values,i) => {
    if (values.length !== headers.length) error('Fila '+(i+2)+': el número de celdas no coincide con la cabecera.');
    const rowTitle = get(values,'titulo'), rowDescription = get(values,'descripcion');
    if (rowTitle) { if (title && title !== rowTitle) error('El archivo debe contener un único cuestionario. Repite el mismo título o déjalo vacío en las filas siguientes.'); title = rowTitle; }
    if (rowDescription) { if (description && description !== rowDescription) error('Las descripciones del CSV no coinciden.'); description = rowDescription; }
    const correct = get(values,'correcta').toUpperCase();
    if (!['A','B','C','D'].includes(correct)) error('Fila '+(i+2)+': indica A, B, C o D en la columna correcta.');
    return { text:get(values,'pregunta'), options:['a','b','c','d'].map(key=>get(values,key)), correct:['A','B','C','D'].indexOf(correct), seconds:get(values,'segundos') ? Number(get(values,'segundos')) : 20, image:get(values,'imagen') };
  });
  return validateQuiz({title:title || 'Cuestionario importado',description,questions});
}
export function parseTemplate(source, filename) {
  if (new TextEncoder().encode(source).length > 384000) error('El archivo supera el máximo de 384 KB.');
  if (/\.csv$/i.test(filename)) return parseCSV(source);
  if (!/\.json$/i.test(filename)) error('Selecciona un archivo CSV o JSON.');
  let data;
  try { data = JSON.parse(source.replace(/^\uFEFF/,'')); } catch { error('El archivo JSON no es válido. Revisa las comillas y las comas.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) error('El JSON debe contener un cuestionario con título y preguntas.');
  return validateQuiz(data); // Solo devuelve campos permitidos; nunca importa identificadores.
}
export function exampleTemplate() {
  return { title:'Mi próximo reto', description:'Un cuestionario para compartir.', questions:[
    {text:'¿Cuál es el planeta más grande del sistema solar?',options:['Marte','Júpiter','Saturno','Venus'],correct:1,seconds:20,image:''},
    {text:'¿Cuántos lados tiene un hexágono?',options:['Cinco','Ocho','Seis','Siete'],correct:2,seconds:20,image:''}
  ] };
}
export function toCSV(quiz) {
  const cell = value => '"'+String(value ?? '').replaceAll('"','""')+'"';
  return '\uFEFF'+[CSV_HEADERS, ...quiz.questions.map(q=>[quiz.title,quiz.description,q.text,...q.options,['A','B','C','D'][q.correct],q.seconds,q.image])].map(row=>row.map(cell).join(';')).join('\r\n');
}