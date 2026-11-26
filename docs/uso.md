# Usar la oficina

Pedir trabajo, conversar con los agentes, dar órdenes y programar tareas.

## El proceso de una petición

1. **Recibida.** Recibe un folio (P-0001) y entra a la fila del responsable.
2. **Análisis.** El director la lee y decide: la resuelve, la reparte o pregunta.
3. **Ejecución.** Cada encargo (P-0001.1, P-0001.2…) espera su turno y sus
   dependencias. Cada agente recibe las entregas de las que depende.
4. **Consolidación.** Solo si hubo varios encargos: el director reúne las
   entregas de su equipo. Si hubo uno solo, su entrega pasa tal cual
   («Entrega directa»), sin otra sesión del coordinador.
5. **Entrega.** Te llega con tres secciones (Resumen, Entregables, Pendientes)
   y la lista de archivos que los agentes realmente escribieron.
6. **Tu revisión.** La apruebas o pides cambios; los cambios abren otra ronda
   con el mismo responsable, que parte de la entrega anterior.

Quien coordina manda directo al especialista lo que resuelve uno solo y pasa
por un director solo cuando hay que coordinar a varios. Si la petición empieza
con el nombre de un agente («Carla, …»), va directo a él. Dos encargos seguidos al mismo agente se juntan en uno.

Antes de consolidar, un director puede **devolver un encargo** a su autor una
sola vez, con el motivo; el autor corrige sobre su entrega anterior y el
director vuelve a revisar.

Si a un agente le falta un dato imprescindible, **te pregunta** (máximo dos
veces por tarea), queda "esperando tu respuesta" y mientras tanto sigue con su
fila. Al responder retoma la misma sesión de Claude Code. Todo lo que necesita
de ti aparece arriba del tablero en «Necesitan tu atención».

En modo simulado cada agente sigue el guion fijo de su oficio (sin azar) y
escribe un archivo real con la estructura de su entrega, marcado como
simulación. Una petición demasiado corta o sin área clara provoca una pregunta.

## Hablar con los agentes

Es una conversación. Los agentes responden como en un chat: un mensaje corto,
de tú, con lo importante y lo que necesitan de ti. Lo técnico (entregables,
tablas, rutas, supuestos) va después de «## Detalle» y en la pantalla queda
plegado en «Ver el detalle». Cuando les falta algo, preguntan una sola cosa,
corta, y si hay respuestas posibles salen como botones para tocar.

Para adjuntar, usa el clip (en la caja de pedidos y en la conversación):
imágenes o archivos (PNG, JPG, GIF, WebP, PDF, texto; hasta 20 MB) o una
carpeta de tu Mac. Las imágenes también se pueden pegar o arrastrar. Los
archivos quedan en `espacios/adjuntos/<fecha>/`; las carpetas no se copian:
los agentes de la petición las leen donde están. Solo se aceptan carpetas
dentro de tu carpeta personal, sin carpetas ocultas (como ~/.ssh) ni
~/Library. Todo el equipo de la petición ve lo adjuntado.

En la petición, al pie, hay una sola caja: si alguien te preguntó, ahí le
respondes; si ya te respondieron, ahí les escribes lo que quieras cambiar o
seguir (abre otra ronda). «Me sirve, aprobar» queda al lado. Enter envía y
Mayúsculas+Enter hace un salto de línea.

El panel lateral se ensancha o se angosta arrastrando su borde izquierdo (o
con las flechas, con el foco en él); doble clic lo devuelve a su tamaño. Se
recuerda entre visitas.

## La pantalla

- **Caja de abajo, modo Petición:** escribe la petición, elige para quién es y
  su prioridad (urgente, normal, baja). Por defecto va a quien coordina, que
  la reparte; también puedes encargarle algo directo a un agente.
  Con «Una tarea por línea» le dejas varias tareas de una vez. Enter envía; Mayúsculas+Enter hace otra línea.
- **Caja de abajo, modo En cadena:** agrega participantes en orden; trabajan
  uno tras otro sobre el mismo documento (`espacios/colaborativas/…/documento.md`).
- **Fila de cada agente:** cada uno hace una tarea a la vez. Las urgentes pasan
  primero; en su ficha puedes subir o bajar tareas de la fila.
- **Agenda:** tareas programadas. Peticiones a un agente (usan IA),
  recordatorios, revisar que una web responda y comandos del catálogo (estas
  tres no usan IA; las hace el autómata del equipo). Cada una tiene historial, se puede pausar,
  ejecutar a mano, editar o eliminar. Si una revisión o comando falla, aparece
  una alerta en el tablero; si se recupera, la alerta se cierra sola.
- **Maqueta:** arrastra para moverte, rueda para acercar, `Q` / `E` o los
  botones para girar. Haz clic en un agente para ver su ficha.
- **Tablero:** lo que se está haciendo, lo que espera a su equipo, la cola, lo
  que falló y lo terminado. Cada tarea muestra su resultado, sus encargos y un
  registro paso a paso; se puede cancelar o reintentar.
- **Texto:** la misma oficina en tablas, para leer rápido o con lector de
  pantalla.
- **Actividad en vivo:** agrupada por petición (cada una con su etapa y lo
  último que pasó), por agente o seguida en el tiempo. Cada grupo muestra lo
  más reciente y deja abrir lo anterior.
- **La oficina:** un solo edificio con una plaza al centro (árbol, café, sala
  de estar y una pantalla con lo que está en marcha, por revisar y cuántos
  trabajan). Alrededor, un departamento por área con la oficina de vidrio de
  su director; arriba la dirección general, operaciones y reuniones; abajo la
  recepción y la entrada. Los agentes descansan en la plaza.
- **Día y noche:** el botón del sol o la luna cambia la luz. Sin elegir, sigue
  la hora (de 19:00 a 7:00 es de noche). De noche se encienden las pantallas de
  quien trabaja, lámparas y tiras de luz del color de cada área.
- **Cómo se ve cada agente:** en `equipo/equipo.json`, `apariencia` con
  `piel`, `pelo` (colores), `peinado` (corto, copete, flequillo, rizado,
  largo, coleta, mono), `prenda` (saco, sueter, camisa), `ropa` (color) y
  `accesorio` (lentes, audifonos, corbata, gafete, barba o ninguno).
- **Nombres en la oficina:** cada agente lleva una etiqueta con su nombre; con
  la cámara lejos se muestra el nombre corto. Los rótulos de las salas se
  quedan dentro de la pantalla al acercar.
- **Guardar la caja de pedidos:** la flecha de su esquina la pliega a una sola
  barra para ver toda la oficina; la oficina se vuelve a encuadrar sola. Se
  recuerda entre visitas.
- **Varias entregas a la vez:** cuando hay tres o más por revisar se juntan en
  una sola tarjeta, con una fila por entrega y «Aprobar todas» (pide confirmar).
- **Aviso de reinicio:** si cambia el programa o `equipo/equipo.json` mientras
  el servidor está corriendo, la pantalla avisa que hay que reiniciarlo
  (`oficina reiniciar`, que espera a que terminen los que trabajan). Lo que corre no cambia hasta entonces.

## Tope de gasto

Lo que se cobra a una llave de API (Claude Code, Codex o Gemini con llave, o la
API de OpenAI, OpenRouter o DeepSeek) tiene un tope por día: US$ 5 si la IA
informa el costo y, si no, un millón de tokens. Lo que usa tu plan de Claude o
ChatGPT, o un modelo en tu computador, no cuenta.

- Desde el 80 % sale un aviso arriba de la oficina.
- Al 100 %, lo que está trabajando termina; lo que espera en la fila no empieza y
  las peticiones nuevas se rechazan. A medianoche vuelve a cero y la fila sigue.
- Se cambia en **Configuración → Oficina** (vacío o 0: sin tope) o en el archivo
  del equipo: `"limite_diario": { "usd": 5, "tokens": 1000000 }`.

## La oficina

Cada área tiene su departamento abierto y su director una oficina privada con
paredes de vidrio. Hay cocina, zona de descanso, sala de reuniones, sala de
servidores (donde trabaja el autómata) y recepción con la oficina de quien
coordina. Los agentes libres se toman pausas en la cocina o los sofás y vuelven
a su puesto cuando les llega trabajo. Cómo se ve todo depende del tema
(`temas/`); los nombres y la apariencia de cada persona los eliges tú.

## Órdenes

En la caja de pedidos, el modo **Orden** manda sobre toda la oficina, un área
o un agente:

- **A descansar:** terminan lo que hacen y no empiezan nada nuevo. Se van a la
  cocina o a la zona de descanso.
- **Detener ahora:** además se interrumpe lo que está en curso. La tarea no se
  pierde: vuelve a su lugar en la fila y al reanudar retoma su sesión.
- **Reanudar:** vuelven al trabajo.

Las órdenes se guardan: si cierras la oficina en descanso, abre en descanso.
Mientras el autómata descansa, sus revisiones y comandos programados no se ejecutan.
Desde la ficha de un agente también puedes mandarlo a descansar, detenerlo o
reanudarlo.

**Editar:** una petición o encargo que está en la fila se puede editar desde
su vista Proceso (título, instrucciones y responsable). Si está en curso,
primero detén al agente.

## Comandos y tareas programadas

Los comandos que puede correr el autómata solo se definen en `equipo/equipo.json`,
sección `comandos` (por seguridad, el navegador solo elige del catálogo):

```json
{ "id": "pull-app", "nombre": "Traer cambios de la app",
  "comando": ["git", "pull", "--ff-only"], "carpeta": "~/Proyectos/mi-app",
  "tiempo_max_seg": 120 }
```

Se ejecutan sin shell (no hay `|`, `&&` ni comodines) y la carpeta debe estar
dentro de `raices_permitidas`. La sección `programaciones` trae ejemplos que se
agregan una sola vez; después todo se maneja desde la pestaña Agenda y queda en
`datos/agenda.json`. Los horarios son cron de 5 campos en la hora del Mac; si
la oficina estaba apagada a la hora indicada, esa ejecución no se recupera.

## Historial, archivo y eliminación

- Todo lo que pasa con una petición (encargos, preguntas, entregas, registro)
  se guarda en `datos/estado.json` mientras está en el tablero.
- Una petición cerrada (aprobada, cancelada o fallida) se puede **archivar**
  desde su vista Proceso, o todas de una vez con «Archivar las cerradas» en el
  tablero. Para borrar de una vez todo lo cerrado sin archivarlo (por ejemplo,
  las pruebas), arranca con `--limpiar-tablero`. Lo cerrado hace más de 7 días se archiva solo
  (`historial.archivar_dias` en la configuración; 0 lo desactiva).
- El archivo vive en `datos/historial/AAAA-MM.jsonl`, una petición por línea,
  con un índice para buscar. No se borra nunca por su cuenta.
- **Actividad, Historial** busca por folio, texto o agente entre lo cerrado,
  esté en el tablero o en el archivo. Lo archivado se abre en solo lectura.
- **Eliminar** (vista Proceso, con confirmación) borra para siempre una
  petición cerrada con sus encargos y su registro. Una en marcha hay que
  cancelarla primero. Los archivos que escribieron los agentes no se tocan.
- Copia de seguridad: basta copiar la carpeta `datos/`.

