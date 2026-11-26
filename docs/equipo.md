# Tu equipo de agentes

Cómo se arma el equipo, qué puede hacer cada agente y cómo se reparte el trabajo.

## Motor, tema y equipo

La oficina tiene tres partes que no se mezclan:

| Parte | Dónde | Qué decide |
|---|---|---|
| Motor | `servidor/`, `web/` | El proceso de las peticiones, permisos, ensayos y la interfaz |
| Tema | `temas/<id>/tema.json` | Paleta de la escena, nombres de las salas, cómo se arma a cada persona y vocabulario. Nunca toca permisos |
| Equipo | `equipo/equipo.json` | Tus agentes, áreas, herramientas, carpetas, tareas programadas, quién usa la oficina (`oficina.persona`), el tema (`oficina.tema`) y los ejemplos de pedidos (`oficina.ejemplos`) |

El archivo del equipo se busca en este orden: la variable `CONFIG`,
`equipo/equipo.json`, `config/agentes.json` (formato anterior) y, si no hay
ninguno, `config/equipo-ejemplo.json` (cuatro agentes genéricos y un autómata).
`equipo/` no se versiona: ahí van también los manuales de tus agentes (una
`definicion` relativa se busca junto a `equipo.json`), sus herramientas, el
guion del modo simulado (`equipo/simulacion.json`) y pruebas propias
(`equipo/pruebas/*.test.mjs`, que `npm test` también corre).

Un tema nuevo va en `temas/<id>/tema.json` y solo trae lo que cambia; el resto
sale de `temas/oficina`. Se valida al arrancar: colores `#RRGGBB`, solo claves
conocidas y solo peinados y accesorios que la escena sabe dibujar.

## Editar el equipo desde la oficina

![Editor de la ficha de un agente](img/editor.webp)

En **Configuración**, en la barra de arriba junto a Oficina/Texto. Tiene tres
secciones: **Oficina** (nombre, empresa, tu nombre y los ejemplos de pedidos),
**Tema** y **Equipo**, con la lista de agentes por área para sumar, editar o
retirar. Desde la ficha de un agente, «Editar ficha» abre ahí mismo su ficha.
Se cambia nombre, rol, área, qué hace,
instrucciones, modelo, permisos, carpetas adicionales y apariencia (la persona
cambia en la escena mientras eliges). Al guardar:

- Se escribe `equipo/equipo.json` (si arrancaste con el equipo de ejemplo, se
  crea ahí la primera vez) y la versión anterior queda en `equipo/versiones/`
  (las últimas 20).
- Se valida con las mismas reglas del arranque; si algo no cuadra, no se guarda
  y te dice por qué.
- La oficina lo aplica al momento, sin reiniciar. Una sesión que ya corre
  termina como empezó.

Los permisos se eligen por plantilla: **Solo lectura**, **Escribe en su
carpeta**, **Investiga en la web** y **Usa tu Chrome**. Un agente con una
lista de herramientas hecha a mano aparece como «Personalizada» y el editor no
la toca. Retirar a alguien no borra sus entregas; no se puede retirar a quien
recibe las peticiones, a quien tiene trabajo abierto ni a quien tiene tareas
programadas.

## Agentes y skills

Todo está en `equipo/equipo.json`: áreas, colores, agentes, a quién puede
delegar cada coordinador y la skill de cada uno. Cada agente le pide a Claude
Code que cargue su skill (por ejemplo `revision-de-codigo`). Para que eso
funcione, las skills deben estar instaladas donde Claude Code las encuentra
(`~/.claude/skills/<nombre>/SKILL.md`). Si no están, el agente trabaja solo
con su rol y su descripción.

Cada agente trabaja en su carpeta (`espacios/<área>` por defecto, o la que
pongas en `carpeta`). Por seguridad, ninguna carpeta puede quedar fuera de
`raices_permitidas` (por defecto `~/Proyectos`).

Por agente también se puede poner:

- `instrucciones`: cómo trabaja (los directores traen las suyas).
- `carpetas_extra`: otras carpetas que puede leer. Son de **solo lectura**; para
  que también escriba en una, ponla como `{ "ruta": "~/Proyectos/voces", "escritura": true }`.
- `lectura_libre`: `true` quita el cerco de lectura (ver Seguridad). Úsalo solo si
  el agente de verdad necesita leer fuera de sus carpetas.
- `herramientas`: su propia lista (lo normal es elegir una plantilla en el
  editor). Un revisor sin Write ni Edit trabaja en **solo lectura** y entrega
  su informe en la respuesta.

La simulación nunca escribe en carpetas de proyectos: solo en `espacios/`.

Ajustes del motor (`motor` en la configuración):

| Clave | Para qué |
|---|---|
| `binario` | Ruta del comando `claude` si no está en el PATH |
| `modelo` | Modelo para todos (cada agente puede tener su `modelo`) |
| `modo_permisos` | `acceptEdits` por defecto: puede editar archivos de su carpeta sin preguntar |
| `herramientas` | Herramientas permitidas (cada agente puede tener las suyas). `Bash` está fuera por defecto |
| `max_turnos`, `tiempo_max_min`, `max_costo_usd` | Topes por tarea |

## Cómo reparten el trabajo

1. La petición llega a un coordinador (quien recibe las peticiones o el director de un área).
2. Si necesita a otros, responde con un bloque `delegar` que lista los
   encargos, a quién van y cuáles dependen de cuáles.
3. Cada encargo arranca cuando terminan los que necesita; recibe los
   resultados previos en su instrucción.
4. Cuando todos terminan, el coordinador recibe los resultados y escribe la
   respuesta final.

Reglas: un agente hace una cosa a la vez; como máximo 3 trabajan con IA al
mismo tiempo (`concurrencia.global`); la delegación tiene dos niveles (quien coordina →
director → su equipo); si un encargo falla, los que dependen de él no se hacen
y el coordinador igual consolida con lo que hay. Al reintentar un encargo
fallido, lo que dependía de él vuelve a la fila.

