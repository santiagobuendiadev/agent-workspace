# Desarrollo

Cómo está organizado el código y cómo se prueba.

## Estructura

```
equipo/                    TU equipo: equipo.json, manuales, herramientas y pruebas propias (no se versiona)
config/equipo-ejemplo.json equipo de ejemplo, el que se usa si no tienes equipo/
temas/<id>/tema.json       cómo se ve y cómo habla la oficina (temas/oficina es el base)
servidor/temas.mjs         carga y valida los temas
servidor/equipo.mjs        editor del equipo (crear, cambiar y retirar agentes)
scripts/                   npm run init, doctor, enlace, exportar y el corredor de pruebas
docs/                      esta documentación
servidor/index.mjs         arranque
servidor/http.mjs          servidor web, eventos en vivo y seguridad
servidor/orquestador.mjs   tareas, filas con prioridad, delegación, cadenas y consolidación
servidor/agenda.mjs        tareas programadas, avisos y alertas
servidor/cron.mjs          horarios cron
servidor/prompts.mjs       lo que recibe cada agente y lectura del bloque delegar
servidor/motores/          Claude Code y simulado
web/                       interfaz (maqueta isométrica propia, paneles)
web/oficina/escena.mjs     plano: departamentos, oficinas, cocina, descanso…
web/oficina/rutas.mjs      caminos (A*) para que los agentes esquiven muros y muebles
pruebas/                   pruebas automáticas (npm test)
datos/                     estado de las tareas y token de acceso (no se versiona)
```

## Pruebas

```bash
npm test
```

Cubren la delegación con dependencias, fallas en cadena, reintentos,
cancelaciones, filas con prioridad, tareas en cadena sobre un documento,
horarios cron, la agenda (recordatorios, revisión de webs, comandos y alertas),
recuperación tras reinicio, la lectura de la salida de Claude Code (con un
Claude falso) y las reglas de seguridad del servidor.

## Publicar una copia

```bash
npm run exportar -- ~/Proyectos/agent-workspace-publico
```

Copia solo lo público (nunca `equipo/`, `datos/` ni `espacios/`), busca
tokens, llaves, rutas de tu computador y los nombres de tu equipo (más lo que
pongas en `equipo/privado.txt`, una palabra o frase por línea), corre las
pruebas en la copia, agrega las pruebas automáticas de GitHub
(`scripts/ci/pruebas.yml` → `.github/workflows/`) y hace el primer commit. No sube nada: revísala y súbela tú.
