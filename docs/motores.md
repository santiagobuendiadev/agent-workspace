# La IA de la oficina

Los agentes pueden trabajar con cinco IA distintas. Se elige una para toda la
oficina: todos los agentes trabajan con la misma.

| IA | De | Qué puede hacer un agente | Cómo se paga |
|---|---|---|---|
| **Claude Code** (`claude-code`, la predeterminada) | Anthropic | Archivos, comandos, web, skills, conectores de claude.ai y tu Chrome | Tu plan de claude.ai o una API key |
| **Codex CLI** (`codex`) | OpenAI | Archivos, comandos y búsqueda web | Tu plan de ChatGPT o una API key |
| **Gemini CLI** (`gemini`) | Google | Archivos, comandos y búsqueda web | Una llave de Google AI Studio |
| **Antigravity CLI** (`antigravity`) | Google | Archivos y comandos | Tu cuenta de Google |
| **API compatible con OpenAI** (`api`) | OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio… | Solo texto: no lee ni escribe archivos | Por uso, o gratis con un modelo en tu computador |

Claude Code es la que más hace y la que mejor cuida los permisos (ver
[Permisos con cada IA](#permisos-con-cada-ia)). Las demás están **en prueba**:
sus motores se probaron con programas que imitan su salida, no con cada versión
real. Antes de encargarles trabajo de verdad, haz un ensayo (`docs/ensayos.md`);
si algo falla, avisa en el repositorio. Las demás sirven si ya pagas
otra suscripción, si tu equipo usa otra IA o si quieres un modelo que corra en
tu computador.

## Lo más corto

```bash
npm run configurar
```

Busca las IA de tu computador, te deja elegir una, la instala si falta, abre su
inicio de sesión, arma tu equipo (o, si ya lo tienes, solo le cambia la IA y
guarda copia del anterior) y abre la oficina. Antes de instalar o abrir algo
muestra el comando y te pregunta; nunca pide ni guarda llaves. La primera vez
que corres `npm start` sin equipo, te lo ofrece. Lo de abajo es lo mismo, paso a
paso y a mano.

## 1. Ver qué IA tienes

```bash
npm run doctor
```

Al final muestra las IA que encontró en este computador, con su versión y con
qué cuenta trabaja cada una:

```
  IA en este computador (› la de la oficina, ✓ instalada, · no está):
  › Claude Code (Anthropic): 2.1.332 (Claude Code), si no has entrado, abre «claude» y usa /login
  ✓ Codex CLI (OpenAI): codex-cli 0.60.0, con tu cuenta de ChatGPT
  · Gemini CLI (Google): no está. Instálalo con: npm install -g @google/gemini-cli
  · Antigravity CLI (Google): no está. Instálalo con: curl -fsSL https://antigravity.google/cli/install.sh | bash
  ✓ API compatible con OpenAI: Ollama (llama3.2:3b)
```

Para las API muestra los modelos locales abiertos (Ollama, LM Studio) y las
llaves que tienes definidas, solo por su nombre: nunca lee ni muestra una llave.

## 2. Instalar y entrar

| IA | Instalar | Entrar |
|---|---|---|
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | Abre `claude` y usa `/login` |
| Codex CLI | `npm install -g @openai/codex` | `codex login` con tu cuenta de ChatGPT, o `export CODEX_API_KEY=…` |
| Gemini CLI | `npm install -g @google/gemini-cli` | `export GEMINI_API_KEY=…` (llave de [Google AI Studio](https://aistudio.google.com/apikey)) |
| Antigravity CLI | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | Abre `agy` una vez e inicia sesión |
| Ollama | [ollama.com](https://ollama.com), luego `ollama pull llama3.2` | No hace falta |
| LM Studio | [lmstudio.ai](https://lmstudio.ai), carga un modelo y abre el servidor local | No hace falta |
| OpenAI, OpenRouter, DeepSeek | Nada | `export OPENAI_API_KEY=…` (o `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`) |

Desde junio de 2026, Google atiende las cuentas personales (gratis, Google AI
Pro y Ultra) en Antigravity CLI. Gemini CLI sigue funcionando con una llave de
pago de Google AI Studio.

Las llaves van en la terminal donde abres la oficina (o en tu `~/.zshrc`),
nunca en el archivo del equipo: la oficina rechaza un equipo que traiga una.

## 3. Elegirla

Al crear el equipo, `npm run init` te muestra las IA que encontró y te propone
la primera instalada. Sin preguntas:

```bash
npm run init -- --motor codex
npm run init -- --motor api --proveedor ollama --modelo llama3.2
```

En un equipo que ya tienes, cambia `motor` en `equipo/equipo.json` y reinicia
la oficina (`oficina reiniciar`):

```json
"motor": { "tipo": "codex", "modelo": "gpt-5.1-codex" }
```

```json
"motor": { "tipo": "gemini", "modelo": "gemini-2.5-pro" }
```

```json
"motor": { "tipo": "api", "proveedor": "openrouter", "modelo": "deepseek/deepseek-chat" }
```

```json
"motor": { "tipo": "api", "url": "https://mi-servidor.ejemplo.com/v1", "clave_env": "MI_LLAVE", "modelo": "mi-modelo" }
```

- `modelo` es opcional en las IA de terminal (usan la suya) y obligatorio con
  `api`. Un agente puede tener su propio modelo en su ficha (**Configuración →
  Equipo**); los nombres de Claude (`sonnet`, `opus`…) se ignoran con otra IA.
- `binario` cambia el comando, si lo instalaste en otra ruta.
- `tiempo_max_min` vale para todas. `max_turnos`, `modo_permisos` y
  `herramientas` sin plantilla solo los usa Claude Code.
- Con `api`, `url` va con `https://`; por `http://` solo se permite un modelo
  en este computador.

Después corre `npm run doctor`: dice si la IA elegida está instalada, si
entraste y qué cambia para tus agentes.

## Permisos con cada IA

Los agentes tienen las mismas plantillas (solo lectura, escribe en su carpeta,
investiga en la web, usa tu Chrome). Cada IA las cumple a su manera:

| | Claude Code | Codex CLI | Gemini CLI | Antigravity CLI | API |
|---|---|---|---|---|---|
| Solo lectura | Lista de herramientas | Aislamiento `read-only` | Modo `default`: lo que pide aprobación se rechaza | Modo `default` | Sin archivos |
| Escribe solo en sus carpetas | Sí | Sí (aislamiento `workspace-write`) | Sí (`auto_edit`, carpetas del espacio de trabajo) | Sí (modo automático) | No escribe |
| Solo los comandos de su lista | Sí | **No**: cualquier comando dentro del aislamiento | Sí (`--allowed-tools`) | **No**: los que su modo automático considere seguros | No corre comandos |
| Cerco de lectura (no lee fuera de sus carpetas) | Sí | **No** | Para sus herramientas de archivos | No | — |
| Llaves y `.env` cerrados | Sí (lista `LECTURA_VETADA`) | **No**: se le pide en el prompt | Solo con el cerco | Se le pide en el prompt | — |
| Carpetas adicionales | Sí | Sí (las de escritura) | Sí | **No** | — |
| Skills | Herramienta Skill | Va escrita en sus instrucciones | Va escrita | Va escrita | Va escrita |
| Navegador (tu Chrome) | Sí | No | No | No | No |
| Conectores de claude.ai | Sí | No | No | No | No |

Con Codex o Antigravity, guarda las llaves y los `.env` fuera de las carpetas
de los agentes y usa esas IA con carpetas de confianza. `npm run doctor` y el
arranque lo recuerdan.

## Qué cambia en la oficina

- Arriba, junto a Conectado, se ve qué IA usa la oficina.
- Las preguntas, las rondas de cambios y la orden de detener funcionan igual:
  Codex, Gemini y Antigravity retoman la sesión; con la API la oficina vuelve a
  mandar el encargo con las respuestas.
- El costo solo aparece si la IA lo informa (Claude Code y algunas API). Los
  tokens se cuentan con todas.
- Con la API, el agente entrega todo en su respuesta y la oficina la guarda en
  `espacios/entregas/`. Si el encargo nombra un archivo, el agente dice que no
  pudo leerlo.
