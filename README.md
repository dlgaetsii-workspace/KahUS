# KahUS

**KahUS** es una aplicación web de cuestionarios en directo (al estilo de Kahoot) pensada para **un anfitrión, una partida activa y hasta 60 jugadores simultáneos**. Está diseñada en español, funciona en el navegador sin instalar nada en los móviles y se puede publicar **totalmente gratis en Cloudflare** sin contratar servidores, bases de datos externas ni comprar un dominio.

### Propósito del proyecto y uso libre

Este proyecto nace con un objetivo sencillo: **que cualquier organización estudiantil, asociación, delegación o grupo educativo pueda organizar actividades interactivas sin verse limitado por muros de pago** ni por restricciones artificiales de número de participantes.

**Siéntete completamente libre de descargar, copiar (*fork*) y modificar este proyecto** para adaptarlo a las necesidades de tu organización: puedes cambiar el nombre, adaptar los colores y la estética en `public/styles.css`, ajustar el límite de jugadores o las reglas en `src/core.js`, o pedirle a una herramienta de IA que lo personalice por ti.

> **Nota sobre rendimiento en despliegues gratuitos:** Al funcionar sobre infraestructura gratuita de Cloudflare (y a menudo sobre redes Wi-Fi compartidas en aulas o salones de actos), **con muchos jugadores conectados a la vez puede haber un ligero retraso (*delay*)** al cargar pantallas o registrar respuestas. Para una mejor experiencia en grupos grandes, conviene dar un margen cómodo de tiempo por pregunta (por ejemplo, **15–20 segundos** en lugar de tiempos muy cortos).

| Característica | Detalle |
| --- | --- |
| **Capacidad por sala** | Hasta **60 jugadores** a la vez |
| **Cuestionarios guardados** | Hasta **50 cuestionarios**, con **1 a 100 preguntas** cada uno |
| **Acceso de jugadores** | Sin registro ni cuenta: solo enlace o código QR, apodo y avatar de animal (20 animales SVG locales) |
| **Tecnología** | HTML, CSS y JavaScript sin frameworks externos + Cloudflare Worker con Durable Object (SQLite) y WebSockets en tiempo real |
| **Coste de publicación** | **0 €** usando el plan **Cloudflare Workers Free** (dentro de sus cuotas gratuitas) |

---

## Índice

1. [¿No tienes conocimientos informáticos? Cómo usar una IA para instalarlo](#no-tienes-conocimientos-informáticos-cómo-usar-una-ia-para-instalarlo)
2. [Cómo funciona la aplicación paso a paso](#cómo-funciona-la-aplicación-paso-a-paso)
3. [Cómo crear o importar cuestionarios (CSV / Excel y JSON)](#cómo-crear-o-importar-cuestionarios-csv--excel-y-json)
4. [Cómo desplegar KahUS gratis en Cloudflare (Guía paso a paso)](#cómo-desplegar-kahus-gratis-en-cloudflare-guía-paso-a-paso)
5. [Cómo probar KahUS en tu ordenador (Modo local)](#cómo-probar-kahus-en-tu-ordenador-modo-local)
6. [Reglas del juego, privacidad y seguridad](#reglas-del-juego-privacidad-y-seguridad)
7. [Estructura del proyecto y comprobaciones técnicas](#estructura-del-proyecto-y-comprobaciones-técnicas)
8. [Solución de problemas frecuentes](#solución-de-problemas-frecuentes)

---

## ¿No tienes conocimientos informáticos? Cómo usar una IA para instalarlo

Si nunca has programado ni usado una terminal, **no pasa nada**: puedes apoyarte en una herramienta de inteligencia artificial (por ejemplo, **Antigravity**, **ChatGPT**, **Claude**, **Gemini** o **Cursor**) para que te guíe paso a paso o ejecute los comandos contigo.

### Opción A: Si usas un asistente de IA en el chat (ChatGPT, Gemini, Claude…)

1. Descarga este proyecto en tu ordenador (en GitHub: botón verde **`Code` → `Download ZIP`**, y descomprime la carpeta).
2. Sube este archivo `README.md` a tu chat de IA (o copia su contenido) y envíale este mensaje:

> **Prompt listo para copiar y pegar:**
>
> *"Tengo descargado el proyecto KahUS en mi ordenador (adjunto el README). No tengo experiencia en informática y quiero publicarlo gratis en mi propia cuenta de Cloudflare siguiendo exactamente las instrucciones del README. Guíame paso a paso, de uno en uno, esperando a que te confirme cada paso antes de pasar al siguiente. Explica con palabras sencillas qué tengo que hacer y dime si necesito instalar algo primero. Nunca me pidas que pegue mi contraseña en el chat ni que active planes de pago."*

### Opción B: Si usas un agente de IA con acceso a carpetas (Antigravity, Cursor, Claude Code…)

Abre la carpeta descomprimida de KahUS en la herramienta y pídele:

> *"Lee el README.md de este proyecto y ayúdame a desplegar KahUS gratis en mi cuenta de Cloudflare paso a paso. Instala las dependencias, verifica que todo funciona con `npm run check` y guíame cuando tenga que iniciar sesión en Cloudflare y elegir mi contraseña de administrador."*

### Resumen técnico rápido para asistentes de IA

Si eres un asistente de IA ayudando a una persona a poner en marcha KahUS:

- **Requisito único en local**: Node.js `>= 22` (incluye `npm`).
- **Instalación**: `npm install` (ejecuta automáticamente `postinstall` → `scripts/vendor.mjs`, que copia `qrcode-generator` a `public/vendor/qrcode.js`).
- **Importante (terminal interactiva)**: `npm run setup`, `node scripts/cloudflare.mjs login` y `npm run deploy` **requieren una terminal interactiva ejecutada directamente por la persona** (prompts por teclado, entrada oculta de secretos y flujo OAuth en navegador); nunca los lances en segundo plano sin TTY.
- **Despliegue gratuito en Cloudflare**:
  1. Confirmar con la persona que verificó su correo en Cloudflare y que en `dash.cloudflare.com` → **Workers y Pages → Planes** está en **Workers Free** (no activar planes de pago ni servicios adicionales).
  2. Opcional antes del primer despliegue: editar `"name"` en `wrangler.jsonc` si desea otro subdominio (`https://<name>.<subdominio>.workers.dev`).
  3. Iniciar sesión: `node scripts/cloudflare.mjs login`.
  4. Desplegar: `npm run deploy` (el script pedirá confirmar escribiendo `FREE`, comprobará si `ADMIN_PASSWORD` ya existe en Cloudflare y, si hace falta crearla o cambiarla, pedirá la contraseña de forma interactiva en modo oculto validando un mínimo de 12 caracteres antes de subirla con `wrangler secret put ADMIN_PASSWORD`, publicando después el Worker + Durable Object SQLite). En el primer despliegue, Wrangler puede preguntar si crear el Worker nuevo (`y`).
- **Prueba local**: `npm run setup` (crea `.dev.vars`) y `npm run dev` (escucha en `http://127.0.0.1:8787/`).
- **Seguridad obligatoria**: nunca pedir al usuario su contraseña por el chat, nunca escribir `ADMIN_PASSWORD` en código ni en archivos públicos, y nunca subir `.dev.vars` a Git.

---

## Cómo funciona la aplicación paso a paso

KahUS funciona como un concurso interactivo en clase, charlas o reuniones. Se divide en **tres pantallas (direcciones web)** distintas que trabajan sincronizadas en tiempo real:

### Las 3 pantallas de KahUS

| Pantalla | Dirección (ruta) | ¿Quién la abre? | ¿Para qué sirve? |
| --- | --- | --- | --- |
| **Jugadores** | `/` o `/jugar` | Cada participante en su móvil | Escribir un apodo, elegir uno de los 20 animales y pulsar **A (▲ rojo)**, **B (◆ verde)**, **C (● azul)** o **D (■ amarillo)**. Los jugadores **no ven el texto de la pregunta ni las opciones** en el móvil: miran la pantalla proyectada. |
| **Administración** | `/admin` | Solo el anfitrión (con contraseña) | Gestionar la colección de cuestionarios, importarlos o exportarlos, probarlos en vista previa, abrir/cerrar la sala (incluso durante la partida), expulsar participantes, avanzar con atajos (`Espacio` / `→`) y descargar la clasificación final en CSV. |
| **Pantalla proyectada** | `/pantalla` | Ordenador conectado al proyector o TV | Mostrar al público el código QR (ampliable al clic) y enlace de entrada, los animales que se unen, cada pregunta con sus 4 opciones con iconos geométricos e imagen opcional, barras de votos al revelar, Top 5 intermedio, podio final, modo **pantalla completa** y **sonido opcional**. |

> **Consejo práctico para el anfitrión:** Abre `/pantalla` en una ventana del proyector (puedes hacerlo desde el botón **Abrir pantalla ↗** dentro de `/admin`) y mantén `/admin` en la pantalla privada de tu portátil o tablet para ir pasando de fase sin que el público vea tu panel.

### El ciclo completo de una partida

```mermaid
flowchart TD
  A["1. Sala de espera (QR y animales)"] --> B["2. Pregunta activa (temporizador)"]
  B --> C["3. Respuestas cerradas"]
  C --> D["4. Solución y votos"]
  D -->|Quedan preguntas| E["5. Clasificación (Top 5)"]
  E --> B
  D -->|Última pregunta| F["6. Podio final (tercero, segundo y primero)"]
  F --> G["7. Finalizar partida"]
```

1. **Preparar el cuestionario (`/admin`)**: Crea un cuestionario desde cero, edita el de ejemplo incluido (*«Un poco de todo»*) o importa un archivo CSV/JSON. Antes de jugar puedes usar **Vista previa** para comprobar cómo se verá tanto en el proyector como en el móvil sin afectar a ninguna sala.
2. **Abrir sala de espera (`Iniciar partida →`)**:
   - Cada partida hace una **copia independiente** del cuestionario. Si editas o borras el cuestionario original durante la partida, la sesión en curso no se altera.
   - En `/pantalla` y en `/admin` aparecen el **código QR** y el enlace directo.
   - Los participantes entran, escriben un apodo (entre 2 y 20 caracteres) y escogen uno de los **20 animales** ilustrados en SVG.
   - El anfitrión puede pulsar **Cerrar entrada / Abrir entrada** en cualquier momento (tanto en la sala de espera como durante la partida para permitir **entrada tardía** con 0 puntos hasta el límite de 60) o **expulsar (`×`)** a cualquier participante si hiciera falta (cerrando su sesión e impidiendo que vuelva a entrar en esa partida tanto con ese mismo apodo como desde la misma sesión/cookie).
3. **Lanzar pregunta (`Empezar primera pregunta →` / `Siguiente pregunta →`)**:
   - En `/pantalla` aparece la pregunta, la imagen (si tiene), las cuatro opciones A–D y la barra de tiempo (configurable entre 5 y 180 segundos).
   - Si el grupo necesita más margen mientras la pregunta sigue abierta, el anfitrión puede pulsar **`+10 s`** en `/admin` para añadir 10 segundos extra en directo (hasta un máximo de +120 segundos sobre el tiempo inicial o 300 segundos en total).
   - En los móviles aparecen cuatro botones grandes de colores (**A**, **B**, **C**, **D**). Cada jugador solo puede responder **una vez** por pregunta.
   - Si un jugador recarga la página por accidente, **conserva su sesión y sus puntos** automáticamente mediante una cookie. Si abre otra pestaña con la misma sesión, la pestaña anterior se cierra para evitar duplicados.
4. **Cierre de respuestas**:
   - Las respuestas se cierran automáticamente cuando **todos los jugadores han contestado** o cuando **se agota el temporizador**.
   - El anfitrión también puede cerrar antes pulsando **Cerrar respuestas**.
   - Hasta que el anfitrión no revele la solución, los jugadores no ven si acertaron ni cuántos puntos sumaron.
5. **Revelar respuesta (`Revelar respuesta ✓`)**:
   - `/pantalla` marca la opción correcta y muestra cuántos votos recibió cada opción.
   - Cada móvil muestra si acertó, cuántos puntos ganó en esa pregunta, su puntuación acumulada y su puesto actual.
6. **Clasificación entre preguntas (`Mostrar clasificación →`) o salto directo (`Siguiente pregunta →`)**:
   - Entre pregunta y pregunta, `/pantalla` muestra el **Top 5** con puesto, animal, apodo y puntos totales.
   - Si quieres agilizar cuestionarios largos, desde los resultados puedes pulsar directamente **Siguiente pregunta →** para saltarte la clasificación intermedia.
   - En `/admin` también puedes avanzar de fase con las teclas **`Espacio`** o **`→`** (cuando no estés escribiendo ni con un diálogo abierto).
   - Cada participante ve en su móvil su propio puesto exacto entre todos los jugadores, aunque no esté entre los cinco primeros.
7. **Podio final (`Preparar el podio →`)**:
   - Al terminar la última pregunta se pasa directamente al podio (sin adelantar el ganador en la clasificación).
   - El anfitrión descubre manualmente el podio paso a paso pulsando el botón correspondiente: primero el **tercer puesto**, luego el **segundo** y finalmente el **primer puesto**.
   - Desde la vista del podio en `/admin`, puedes pulsar **Descargar clasificación (CSV)** para guardar los resultados finales antes de cerrar la sala, o pulsar **Jugar otra vez** (si el cuestionario sigue en tu colección) para reiniciar directamente una nueva sala de espera con el mismo cuestionario sin volver a configurarlo.
8. **Finalizar partida**:
   - Al pulsar **Finalizar partida**, la sala se cierra y se borran los participantes y puntuaciones de esa sesión. Los cuestionarios guardados en tu colección permanecen intactos.

---

## Cómo crear o importar cuestionarios (CSV / Excel y JSON)

### Partida de prueba lista para importar (`ejemplos/`)

El repositorio incluye una partida de prueba completa en dos formatos idénticos dentro de la carpeta `ejemplos/`:

- `ejemplos/partida-de-prueba.csv` (para abrir/editar en Excel, LibreOffice Calc o Google Sheets e importar).
- `ejemplos/partida-de-prueba.json` (formato JSON listo para importar directamente).

Consta de **8 preguntas sobre cómo funciona KahUS**, pensadas para que puedas hacer una prueba real (o revisarla con **Vista previa**) nada más instalar la aplicación:

1. Entra en `/admin` e inicia sesión.
2. Pulsa **Importar plantilla** y selecciona `ejemplos/partida-de-prueba.csv` (o `.json`).
3. Revisa las preguntas en el editor y pulsa **Guardar cuestionario ✓**.
4. Pulsa **Vista previa** para simular el proyector y el móvil, o **Iniciar partida →** para probar una sala real.

---

Desde `/admin` tienes dos maneras de crear cuestionarios:

1. **Editor visual**: pulsa **＋ Crear cuestionario**, rellena título, descripción opcional, elige el **modo de puntuación** (**Rapidez: 500–1.000 puntos** o **Solo acierto: 1.000 puntos fijos**), añade las preguntas, las 4 opciones A–D, marca el círculo de la respuesta correcta, elige los segundos (5–180) y añade opcionalmente una URL HTTPS de imagen. Puedes reordenar preguntas con `↑` y `↓`, duplicar cuestionarios y probarlos con **Vista previa** antes incluso de guardarlos.
2. **Importar plantilla (CSV o JSON)**: ideal si prefieres escribir tus preguntas en **Excel**, **LibreOffice Calc** o **Google Sheets**, o pedirle a una IA que te genere el archivo listo para importar.

### Reglas de las plantillas

- Desde `/admin` puedes descargar ejemplos listos para editar con los botones **Descargar CSV** y **Descargar JSON** (también disponibles en `/plantillas/ejemplo.csv` y `/plantillas/ejemplo.json`).
- **1 archivo = 1 cuestionario**, con un máximo de **100 preguntas** y **384 KB**.
- Al pulsar **Importar plantilla**, el cuestionario se carga como **borrador** en el editor para que lo revises y pulses **Guardar cuestionario ✓**. Nunca sobrescribe un cuestionario existente.
- Puedes pulsar **Exportar** en cualquier cuestionario guardado para descargar una copia de seguridad en formato JSON y reutilizarla más adelante.

### Formato del archivo CSV (para Excel / Google Sheets)

Cada fila es una pregunta. Se admiten coma (`,`), punto y coma (`;`) o tabulador como separadores, cabeceras con o sin tildes (`titulo`/`título`, `descripcion`/`descripción`, `puntuacion`/`puntuación`), columnas vacías sobrantes al final generadas por Excel y celdas entre comillas con saltos de línea. **Guárdalo siempre como CSV UTF-8** para conservar tildes y la letra `ñ` (aunque si subes un archivo exportado en codificación Windows-1252 desde un Excel antiguo, la aplicación intentará convertirlo automáticamente).

| Columna | Obligatoria | Qué poner |
| --- | --- | --- |
| `titulo` | Recomendada | Nombre del cuestionario (2–90 caracteres). Puedes ponerlo solo en la primera fila; si se repite en más filas, debe ser idéntico. |
| `descripcion` | Opcional | Descripción breve (máximo 240 caracteres). Igual que el título, puede ir solo en la primera fila. |
| `pregunta` | Sí | Enunciado de la pregunta (1–300 caracteres). |
| `A`, `B`, `C`, `D` | Sí | Texto de cada una de las cuatro respuestas (1–160 caracteres cada una). |
| `correcta` | Sí | Letra de la respuesta correcta: `A`, `B`, `C` o `D`. |
| `segundos` | Opcional | Tiempo en segundos entre `5` y `180`. Si se deja vacío, usa `20`. |
| `imagen` | Opcional | Enlace directo `https://...` a una imagen pública (las imágenes no se suben al servidor; se cargan desde su URL). |
| `puntuacion` | Opcional | Modo de puntuación del cuestionario: `rapidez` (por defecto) o `fija`. Igual que el título, puede ir solo en la primera fila; si se repite, debe coincidir. |

### Formato del archivo JSON

En JSON, el campo `correct` es un número del `0` al `3` (`0` = A, `1` = B, `2` = C, `3` = D) y el campo opcional `scoring` admite `"speed"` (por defecto) o `"fixed"`:

```json
{
  "title": "Mi próximo reto",
  "description": "Un cuestionario para compartir.",
  "scoring": "speed",
  "questions": [
    {
      "text": "¿Cuál es el planeta más grande del sistema solar?",
      "options": ["Marte", "Júpiter", "Saturno", "Venus"],
      "correct": 1,
      "seconds": 20,
      "image": ""
    }
  ]
}
```

> **Truco con IA:** Puedes pedirle a cualquier IA: *"Genera un archivo CSV (separado por punto y coma, en UTF-8) con 10 preguntas sobre [tu tema] siguiendo exactamente estas columnas: `titulo;descripcion;pregunta;A;B;C;D;correcta;segundos;imagen`."* Luego lo importas directamente en `/admin`.

---

## Cómo desplegar KahUS gratis en Cloudflare (Guía paso a paso)

Para que los jugadores puedan entrar desde sus móviles escaneando el código QR, KahUS debe estar publicado en una dirección pública de Internet con **HTTPS**. La forma más sencilla y gratuita de hacerlo —exactamente como se diseñó la aplicación— es usando **Cloudflare Workers Free**.

- **No necesitas comprar ningún dominio** (Cloudflare te da gratis una dirección del tipo `https://kahus.<tu-subdominio>.workers.dev`).
- **No necesitas activar tarjeta de crédito ni servicios de pago** (ni Workers Paid, ni R2, ni bases de datos externas).

### Antes de empezar: qué necesitas

1. **Node.js (versión 22 o superior)**:
   - Descárgalo gratis desde [nodejs.org](https://nodejs.org/) (elige la versión **LTS** igual o superior a 22) e instálalo con las opciones por defecto.
   - Para comprobar que está instalado, abre una terminal (**PowerShell** en Windows o **Terminal** en Mac) y ejecuta:
     ```powershell
     node -v
     ```
     Debe mostrar algo como `v22.x.x` o `v24.x.x`.
2. **Este proyecto descargado en tu ordenador**:
   - Si estás en GitHub, pulsa el botón verde **`Code` → `Download ZIP`** y descomprime el archivo en una carpeta fácil de encontrar (por ejemplo, `C:\KahUS`).
   - **Comprueba la carpeta correcta al descomprimir**: entra dentro de la carpeta que contiene directamente el archivo `package.json` (a veces Windows crea una carpeta contenedora `KahUS-main\KahUS-main\`).
   - O, si tienes Git instalado:
     ```powershell
     git clone <URL-DEL-REPOSITORIO>
     cd KahUS
     ```
3. **Una cuenta gratuita en Cloudflare**:
   - Regístrate sin coste en [dash.cloudflare.com](https://dash.cloudflare.com/).
   - **Obligatorio en cuentas nuevas:** abre el correo de verificación que envía Cloudflare y confirma tu dirección de email antes de intentar crear tu subdominio `*.workers.dev` o desplegar.

### Paso 1: Confirmar que tu cuenta usa el plan gratuito (**Workers Free**)

1. Entra en [dash.cloudflare.com](https://dash.cloudflare.com/).
2. En el menú lateral izquierdo, entra en **Workers y Pages → Planes** (en inglés: *Workers & Pages → Plans*).
3. Comprueba que tu plan actual figura como **Workers Free**.
   - Si es la primera vez que entras en *Workers y Pages*, Cloudflare te pedirá elegir un nombre para tu subdominio gratuito `*.workers.dev` (por ejemplo, `tunombre.workers.dev`). Elige el que prefieras (evita datos que no quieras compartir públicamente en la URL).

> **Importante:** El script de despliegue de KahUS **nunca activa ni cambia tu plan**, pero tampoco puede comprobar automáticamente si tu cuenta ya tenía un plan de pago activo. Asegúrate manualmente de estar en **Workers Free** antes de publicar si quieres mantener el coste estrictamente en 0 €.

### Paso 2: Instalar las dependencias del proyecto

Abre la terminal **dentro de la carpeta del proyecto** (en Windows puedes hacer clic derecho dentro de la carpeta y elegir *Abrir en Terminal*) y ejecuta:

```powershell
npm install
```

Espera a que termine (puede tardar 1–2 minutos la primera vez). Al finalizar, copiará automáticamente la librería del código QR en `public/vendor/qrcode.js`.

> **Si Windows PowerShell bloquea `npm` con `ExecutionPolicy` (`no se puede cargar el archivo ... npm.ps1`):** abre **Símbolo del sistema (`cmd`)**, ejecuta `npm.cmd install`, o habilita scripts locales en PowerShell ejecutando una vez:
> ```powershell
> Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
> ```

### Paso 3 (Opcional): Personalizar el nombre de tu aplicación

Abre el archivo `wrangler.jsonc` con el Bloc de notas o cualquier editor y verás esta línea:

```jsonc
"name": "kahus",
```

Ese nombre determina el inicio de tu dirección pública: `https://kahus.<tu-subdominio>.workers.dev`.
- Si te sirve `kahus`, **no hace falta cambiar nada**.
- Si quieres otro nombre (por ejemplo `"quiz-clase"`), cámbialo **antes de publicar por primera vez** usando solo minúsculas, números y guiones. Cambiarlo después crea una aplicación separada con su propio almacenamiento vacío.

### Paso 4: Iniciar sesión en Cloudflare desde la terminal

En la misma terminal, ejecuta:

```powershell
node scripts/cloudflare.mjs login
```

- Se abrirá automáticamente una pestaña en tu navegador pidiéndote autorización para **Wrangler** (la herramienta oficial de Cloudflare).
- Pulsa **Allow** (Permitir). Cuando veas el mensaje de confirmación, vuelve a la terminal.
- **Firewall / `localhost:8976`:** durante el inicio de sesión OAuth, Wrangler abre temporalmente un puerto local en `http://localhost:8976` para recibir la confirmación del navegador. Si el Firewall de Windows pregunta, permite el acceso en redes privadas, o copia y pega en tu navegador la URL que muestra la terminal si la pestaña no se abre sola.
- *(Solo si tu usuario de Cloudflare pertenece a varias cuentas)*: configura la variable de entorno `CLOUDFLARE_ACCOUNT_ID` con el ID de tu cuenta gratuita (o añade `"account_id": "TU_ID"` en `wrangler.jsonc` sin subirlo a un repositorio público).

### Paso 5: Publicar la aplicación y definir tu contraseña de administrador

Ejecuta:

```powershell
npm run deploy
```

El script te guiará paso a paso en la terminal:

1. **Confirmación del plan gratuito**: te recordará verificar *Workers Free* y te pedirá escribir **`FREE`** (en mayúsculas) y pulsar `Enter`.
2. **Primera creación del Worker** *(solo la primera vez)*: Wrangler puede preguntar algo como:
   > `There doesn't seem to be a Worker called "kahus". Do you want to create a new Worker with that name and add secrets to it? (Y/n)`
   Escribe **`y`** y pulsa `Enter`.
3. **Contraseña del administrador**: si aún no existe en Cloudflare (o si confirmas que quieres cambiarla en un re-despliegue), el script `npm run deploy` te pedirá escribir el valor para `ADMIN_PASSWORD`.
   - Elige una contraseña única y segura de **al menos 12 caracteres** (guárdala en un gestor de contraseñas o en un lugar seguro).
   - La validación se hace de forma interactiva en **modo oculto**: mientras la escribes **no aparecerán letras ni asteriscos** por seguridad, y el propio script comprobará que tenga al menos 12 caracteres antes de enviarla a Cloudflare mediante Wrangler.
   - Cloudflare guarda esta contraseña cifrada como **secreto remoto** (nunca aparece en el código ni en archivos públicos).
4. **Publicación final**: Wrangler subirá la aplicación, configurará el almacenamiento interno (Durable Object SQLite) y al final mostrará tu dirección HTTPS lista para usar, por ejemplo:
   ```text
   https://kahus.<tu-subdominio>.workers.dev
   ```

### Paso 6: ¡Listo! Cómo entrar a tu KahUS publicado

Sustituye `<tu-url>` por la dirección que te dio Cloudflare:

- **Para los jugadores (y el QR)**: `https://<tu-url>/`
- **Para ti (panel de administración)**: `https://<tu-url>/admin` *(entra con la contraseña que definiste en el Paso 5)*
- **Para proyectar en pantalla grande**: `https://<tu-url>/pantalla`

### Operaciones habituales después de publicar

- **Actualizar la aplicación tras hacer cambios en el código** (sin cambiar la contraseña):
  ```powershell
  node scripts/cloudflare.mjs deploy
  ```
- **Cambiar solo la contraseña de administrador en Cloudflare**:
  ```powershell
  node scripts/cloudflare.mjs secret put ADMIN_PASSWORD
  ```
- **Desactivar o borrar la aplicación**: puedes eliminar el Worker en cualquier momento desde el panel de Cloudflare → **Workers y Pages → tu Worker → Configuración → Eliminar**.

### Cuotas, rendimiento y límites del plan gratuito de Cloudflare

Gratuito significa **dentro de las cuotas del plan Workers Free**, no un servicio ilimitado ni con garantía comercial de disponibilidad:

- **Posible *delay* con muchos jugadores:** al tratarse de un despliegue gratuito gestionado desde una única sala en Cloudflare (sumado a la calidad de la conexión móvil o Wi-Fi del lugar), cuando hay muchos participantes respondiendo al mismo tiempo puede notarse cierto retraso (*delay*) en la sincronización. Es totalmente normal en planes gratuitos: recomendamos usar temporizadores de al menos 15–20 segundos en eventos numerosos.
- Cloudflare ofrece actualmente **100.000 solicitudes/día** en *Workers Free* (los recursos estáticos servidos directamente mediante `public/_headers` sin pasar por el Worker ni siquiera consumen invocaciones).
- **Durable Objects con almacenamiento SQLite (plan Free)**: incluye **100.000 solicitudes/día**, **100.000 filas SQL escritas/día** y **13.000 GB-s/día** de duración de cómputo (además de 5 GB de almacenamiento total y 5 millones de filas leídas/día). KahUS guarda cuestionarios, jugadores y respuestas en filas SQL independientes para minimizar las filas escritas en cada acción y no reenviar broadcasts innecesarios a los 60 móviles mientras responden.
- KahUS utiliza la **API de hibernación de WebSockets** de Cloudflare para consumir el mínimo cuando la sala está esperando. Los mensajes WebSocket entrantes cuentan con relación 20:1 y los salientes no se cobran como solicitudes.
- En *Workers Free*, si se supera alguna cuota, Cloudflare devuelve error temporal en esa operación en lugar de cobrarte. (En cambio, una cuenta con *Workers Paid* sí podría facturar exceso de uso).
- Documentación oficial de precios y cuotas:
  - [Cloudflare Workers: precios y cuotas](https://developers.cloudflare.com/workers/platform/pricing/)
  - [Durable Objects: plan gratuito y cuotas](https://developers.cloudflare.com/durable-objects/platform/pricing/)

---

## Cómo probar KahUS en tu ordenador (Modo local)

Si quieres probar la aplicación o preparar cuestionarios sin subirla todavía a Internet, puedes ejecutarla en tu propio ordenador:

```powershell
npm install
npm run setup
npm run dev
```

1. `npm run setup` te pedirá una contraseña de administración local (mínimo 12 caracteres; aviso: se verá mientras la escribes) y la guardará en el archivo local `.dev.vars`, que está excluido de Git. Para cambiarla más adelante:
   ```powershell
   npm run setup -- --reset
   ```
2. `npm run dev` arranca el servidor local en **`http://127.0.0.1:8787/`**:
   - Jugadores: `http://127.0.0.1:8787/`
   - Administración: `http://127.0.0.1:8787/admin`
   - Pantalla: `http://127.0.0.1:8787/pantalla`

> **Nota sobre el modo local:** La dirección `127.0.0.1` y su código QR **solo funcionan en tu propio ordenador**, no desde los móviles de otras personas. Para jugar en directo con móviles necesitas desplegarlo en Cloudflare (sección anterior).

### Modo QA y prueba rápida (`smoke.mjs`)

`npm run dev:qa` arranca un servidor local en loopback (`127.0.0.1:8787`) con una credencial temporal exclusiva para pruebas locales (`preview-local-only-2026`), sin usar ni modificar `.dev.vars` ni Cloudflare. No debe exponerse a Internet.

Para ejecutar la comprobación HTTP rápida contra ese servidor:

1. En una terminal, arranca `npm run dev:qa`.
2. En otra terminal (en la carpeta del proyecto), ejecuta `node scripts/smoke.mjs` para verificar rutas HTML, cabeceras CSP/seguridad, recursos estáticos y limpieza de datos de QA.

---

## Reglas del juego, privacidad y seguridad

### Puntuación y desempates

Cada cuestionario permite elegir entre dos modos de puntuación:

- **Rapidez (500–1.000 puntos, por defecto)**: cada acierto otorga entre **500 y 1.000 puntos** según la rapidez con la que el servidor recibe la respuesta (teniendo en cuenta el tiempo añadido con **`+10 s`**, si se usó):
  $$\text{puntos} = \operatorname{redondear}\!\left(500 + 500 \times \left(1 - \frac{\text{tiempo}}{\text{duración}}\right)\right)$$
- **Solo acierto (1.000 puntos fijos)**: cada acierto dentro del tiempo otorga **1.000 puntos fijos**, sin penalizar por responder más despacio.
- **Fallo o sin respuesta**: **0 puntos** en ambos modos.
- **Desempates**:
  1. Menor tiempo total acumulado en respuestas acertadas.
  2. Orden de entrada en la sala.
  3. Identificador interno estable.

### Privacidad y moderación

- **Sin cuentas de usuario ni historial**: las partidas, apodos y puntuaciones se eliminan al finalizar la partida o automáticamente a las **12 horas**. Solo los cuestionarios permanecen guardados.
- **Filtro local de apodos**: incluye una lista local ampliable en `src/core.js` que cubre español y términos frecuentes en inglés (normalizando tildes con preservación de la `ñ`, mayúsculas, separadores y sustituciones como `0→o`, `3→e`, etc., evitando falsos positivos en palabras comunes). No es infalible; por eso el anfitrión también puede expulsar jugadores manualmente (bloqueando tanto su apodo como su sesión/cookie para impedir que reentren en esa partida). No se envían datos a servicios externos.
- **Imágenes**: se cargan directamente desde las URLs HTTPS que indiques en cada pregunta (no se suben archivos al servidor). Si el servidor externo retira o bloquea la imagen, se muestra un aviso discreto.
- **Visibilidad pública**: el enlace de entrada (`/`) y `/pantalla` son públicos. Cerrar la entrada impide nuevos jugadores, pero la URL no es una invitación privada.

### Medidas de seguridad técnicas

- Contraseña de administrador almacenada exclusivamente como secreto en Cloudflare (`ADMIN_PASSWORD`) o en `.dev.vars` local (ignorado por Git).
- Límite de intentos fallidos de inicio de sesión (con pausas progresivas por IP y almacenamiento acotado) y límite anti-inundación en `/api/join` compatible con redes NAT compartidas de aula.
- Cookies de sesión `HttpOnly` y `SameSite=Strict` (y `Secure` en HTTPS), con revocación al cerrar sesión.
- Validación estricta de cabecera `Origin` en escrituras y WebSockets.
- Todas las validaciones y cálculos de puntuación se ejecutan en el servidor, con control de versión monotónico en avances del anfitrión.
- Contenido de texto escapado contra XSS y cabecera `Content-Security-Policy` restrictiva (`frame-ancestors 'none'` y `connect-src` limitado al origen y su esquema `ws:`/`wss:`).
- Almacenamiento nativo en tablas SQLite (`quizzes`, `kv`, `room_players`) dentro del Durable Object, con carga perezosa de cuestionarios y migración automática desde documentos KV anteriores.

---

## Estructura del proyecto y comprobaciones técnicas

### Estructura de carpetas

- `src/core.js`: reglas del juego, validaciones, filtro de apodos, puntuación y estado público por rol.
- `src/worker.js`: Worker de Cloudflare, rutas HTTP/API, autenticación, sesiones, persistencia en Durable Object SQLite y WebSockets con hibernación.
- `public/`: interfaz web sin frameworks (`index.html`, `app.js`, `styles.css`, `animals.js`, `leaderboard.js`, `preview.js`, `quiz-format.js`, `templates.js`, `favicon.svg`, `_headers` y `plantillas/ejemplo.{csv,json}`).
- `scripts/`: comprobación de entorno (`env-check.mjs`), configuración local (`setup.mjs`), ejecución (`dev.mjs`), envoltorio de Wrangler (`cloudflare.mjs`), despliegue (`deploy.mjs`), copia de dependencias locales (`vendor.mjs`) y prueba rápida HTTP (`smoke.mjs`).
- `tests/`: pruebas unitarias y de integración (`core.test.js`, `leaderboard.test.js`, `templates.test.js`, `integration.test.js`).
- `ejemplos/`: partida de prueba lista para importar (`partida-de-prueba.csv` y `partida-de-prueba.json`) que explica el funcionamiento de la aplicación mientras se juega.
- `wrangler.jsonc`: configuración del Worker y del Durable Object SQLite para Cloudflare Workers Free.

### Comprobaciones y pruebas automáticas

```powershell
# Comprobar sintaxis y pruebas unitarias
npm run check

# Ejecutar toda la suite (incluye simulación real con 60 jugadores y 60 WebSockets en Miniflare)
npm test

# Validar el paquete de despliegue sin publicar en Cloudflare
node scripts/cloudflare.mjs deploy --dry-run --outdir .wrangler/build
```

> Una simulación local valida la lógica y la concurrencia, pero conviene hacer siempre una prueba real de 1 minuto con un par de móviles conectados a la red Wi-Fi o datos del lugar del evento.

---

## Solución de problemas frecuentes

- **`"node"` o `"npm"` no se reconoce como un comando**: Node.js no está instalado o abriste la terminal antes de instalarlo. Instala Node.js 22+ desde [nodejs.org](https://nodejs.org/), cierra la terminal y ábrela de nuevo.
- **PowerShell dice que `npm.ps1` está bloqueado (`ExecutionPolicy`)**: usa `cmd` (`npm.cmd install`) o ejecuta `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` en PowerShell.
- **`package.json` no encontrado al ejecutar `npm install`**: comprueba que estás dentro de la carpeta descomprimida que contiene `package.json` (no en una carpeta padre vacía).
- **Cloudflare no permite crear `*.workers.dev` o falla el primer despliegue**: verifica tu dirección de correo electrónico desde el email de confirmación de Cloudflare.
- **Al entrar en `/admin` dice que falta configurar la contraseña**: ejecuta `npm run setup` (en local) o `node scripts/cloudflare.mjs secret put ADMIN_PASSWORD` (en Cloudflare) con una contraseña de al menos 12 caracteres.
- **El código QR no funciona en los móviles**: estás usando el modo local (`http://127.0.0.1:8787/`). Para conectar móviles necesitas desplegar en Cloudflare (`npm run deploy`) y abrir la URL `https://...workers.dev`.
- **Al importar un CSV desde Excel salen caracteres raros (`Ã¡`, `Ã±`)**: vuelve a guardar el archivo en Excel eligiendo el formato **CSV UTF-8 (delimitado por comas)**.
- **La imagen de una pregunta muestra «La imagen no está disponible»**: asegúrate de usar una URL directa a la imagen que empiece por `https://` y que el sitio de origen permita mostrarla públicamente.
- **Al ejecutar `npm run deploy` por primera vez, Wrangler pregunta si crear un Worker nuevo**: responde **`y`** (Sí) y pulsa `Enter`.
- **En `npm run deploy` aparece un error indicando que no hay sesión iniciada**: ejecuta primero `node scripts/cloudflare.mjs login`, acepta en el navegador y vuelve a ejecutar `npm run deploy`.

---

## Personalización y licencias de terceros

Puedes descargar y modificar libremente todo el proyecto para adaptarlo a tu asociación u organización estudiantil:

- **Nombre y textos de cabecera:** en `public/index.html` y `wrangler.jsonc`.
- **Colores e identidad visual:** variables CSS al inicio de `public/styles.css` (`--primary`, `--secondary`, `--paper`, etc.).
- **Reglas del juego, límite de jugadores y filtro de apodos:** en `src/core.js`.

### Licencias de terceros

- El generador de códigos QR incluido localmente al instalar dependencias es **qrcode-generator** de Kazuhiko Arase, distribuido bajo licencia **MIT** (sus avisos de copyright y licencia se conservan en el archivo copiado en `public/vendor/qrcode.js`).
