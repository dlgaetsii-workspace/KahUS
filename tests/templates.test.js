import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, parseTemplate, toCSV, exampleTemplate } from '../public/templates.js';
import { renderQuizPreview } from '../public/preview.js';
import { ANIMALS, avatar } from '../public/animals.js';
import { newRoom, addPlayer } from '../src/core.js';
import { readFileSync } from 'node:fs';

test('las plantillas descargables y ejemplos/partida-de-prueba se pueden importar', () => {
  for (const extension of ['csv', 'json']) {
    const parsed = parseTemplate(readFileSync('public/plantillas/ejemplo.' + extension, 'utf8'), 'ejemplo.' + extension);
    assert.equal(parsed.scoring, 'speed');
    assert.deepEqual(parsed, exampleTemplate());
  }
  const ejemploCsv = parseTemplate(readFileSync('ejemplos/partida-de-prueba.csv', 'utf8'), 'partida-de-prueba.csv');
  const ejemploJson = parseTemplate(readFileSync('ejemplos/partida-de-prueba.json', 'utf8'), 'partida-de-prueba.json');
  assert.equal(ejemploCsv.questions.length, 8);
  assert.equal(ejemploCsv.scoring, 'speed');
  assert.equal(ejemploJson.scoring, 'speed');
  assert.deepEqual(ejemploCsv, ejemploJson);
});

test('CSV conserva UTF-8, comillas, comas, punto y coma y saltos de línea', () => {
  const q = exampleTemplate();
  q.title = 'Reto de "cine"; y música';
  q.questions[0].text = 'Primera línea, con coma;\nsegunda línea "citada"';
  assert.deepEqual(parseCSV(toCSV(q)), q);
  q.scoring = 'fixed';
  assert.deepEqual(parseCSV(toCSV(q)), q);
  assert.deepEqual(parseTemplate(JSON.stringify({ ...q, id: 'no-importar' }), 'juego.json'), q);
});

test('CSV admite coma, tabulador, tildes en cabeceras, columnas vacías sobrantes de Excel y tiempo opcional', () => {
  for (const sep of [',', '\t']) {
    const csv = [['pregunta', 'A', 'B', 'C', 'D', 'correcta'], ['¿Dos más dos?', 'Uno', 'Dos', 'Tres', 'Cuatro', 'd']].map(r => r.join(sep)).join('\r\n');
    const q = parseCSV(csv);
    assert.equal(q.questions[0].correct, 3);
    assert.equal(q.questions[0].seconds, 20);
  }
  const excelCsv = 'título;descripción;pregunta;A;B;C;D;correcta;segundos;imagen;;\nMi reto;Desc;¿Capital?;Madrid;París;Roma;Lisboa;A;15;;;\n';
  const parsed = parseCSV(excelCsv);
  assert.equal(parsed.title, 'Mi reto');
  assert.equal(parsed.description, 'Desc');
  assert.equal(parsed.scoring, 'speed');
  assert.equal(parsed.questions[0].seconds, 15);

  const fijaSinTilde = 'titulo;pregunta;A;B;C;D;correcta;puntuacion\nReto;¿Uno?;1;2;3;4;A;fija\n;¿Dos?;1;2;3;4;B;\n';
  assert.equal(parseCSV(fijaSinTilde).scoring, 'fixed');

  const rapidezConTilde = 'titulo;pregunta;A;B;C;D;correcta;puntuación\nReto;¿Uno?;1;2;3;4;A;rapidez\n';
  assert.equal(parseCSV(rapidezConTilde).scoring, 'speed');
});

test('importación rechaza errores con número de fila/pregunta y rechaza null en opciones JSON', () => {
  assert.throws(() => parseCSV('pregunta;A;B;C;D;correcta\np;a;b;c;d;E'), /Fila 2:.*A, B, C o D/);
  assert.throws(() => parseCSV('pregunta;A;B;C;D;correcta\np;a;b;c;d;A;extra'), /Fila 2:.*celdas/);
  assert.throws(() => parseCSV('pregunta;A;B;C;D;correcta;segundos\np;a;b;c;d;A;999'), /Fila 2:.*segundos/);
  assert.throws(() => parseCSV('pregunta;A;B;C;D;correcta;puntuacion\np;a;b;c;d;A;doble'), /Fila 2:.*puntuacion/);
  assert.throws(() => parseCSV('pregunta;A;B;C;D;correcta;puntuación\np1;a;b;c;d;A;fija\np2;a;b;c;d;B;rapidez'), /Fila 3:.*coinciden/);
  assert.throws(() => parseCSV('pregunta;A;B;C;D;correcta\n"sin cerrar'), /comillas/);
  assert.throws(() => parseCSV('titulo;pregunta;A;B;C;D;correcta\nUno;p;a;b;c;d;A\nDos;p;a;b;c;d;B'), /único/);
  const q = exampleTemplate();
  q.questions[0].image = 'javascript:alert(1)';
  assert.throws(() => parseTemplate(JSON.stringify(q), 'juego.json'), /Pregunta 1:.*HTTPS/);
  q.questions[0] = null;
  assert.throws(() => parseTemplate(JSON.stringify(q), 'juego.json'), /Pregunta 1:/);
  const qNullOpt = exampleTemplate();
  qNullOpt.questions[1].options[0] = null;
  assert.throws(() => parseTemplate(JSON.stringify(qNullOpt), 'juego.json'), /Pregunta 2:/);
  assert.throws(() => parseTemplate('x'.repeat(384001), 'juego.csv'), /384/);
  assert.throws(() => parseTemplate('{}', 'juego.exe'), /CSV o JSON/);
});

test('vista previa escapa el contenido, oculta soluciones y no muta el cuestionario', () => {
  const q = exampleTemplate();
  q.questions[0].text = '<img src=x onerror=alert(1)>';
  const original = JSON.stringify(q);
  const base = { quiz: q, index: 0, revealed: false, device: 'display', choice: null };
  const hidden = renderQuizPreview(base);
  assert.ok(hidden.includes('&lt;img'));
  assert.ok(!hidden.includes('<img src=x'));
  assert.ok(!hidden.includes('✓ Correcta'));
  const revealed = renderQuizPreview({ ...base, revealed: true });
  assert.ok(revealed.includes('✓ Correcta'));
  const mobile = renderQuizPreview({ ...base, device: 'mobile', choice: 1, revealed: true });
  assert.ok(mobile.includes('¡Respuesta correcta!'));
  assert.ok(!mobile.includes(q.questions[0].text));
  assert.equal(JSON.stringify(q), original);
});

test('los 20 animales tienen dibujos distintos y son admitidos por el servidor', () => {
  assert.equal(ANIMALS.length, 20);
  const room = newRoom(exampleTemplate());
  const icons = ANIMALS.map((animal, i) => {
    const p = addPlayer(room, 'Animal ' + i, animal);
    assert.equal(p.animal, animal);
    return avatar(animal);
  });
  assert.equal(new Set(icons.map(svg => svg.slice(svg.indexOf('<svg')))).size, 20);
  assert.ok(icons.every(svg => svg.includes('<svg')));
});
