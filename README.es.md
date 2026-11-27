# Agent Workspace

Una oficina isométrica donde tus agentes de IA trabajan a la vista. Le
dejas una petición a quien coordina, la reparte en el equipo con los menos
pasos posibles y ves en la maqueta quién hace qué, cómo se pasan el trabajo y
qué entrega cada uno. Les hablas como en una conversación, te preguntan cuando
falta algo y apruebas o pides cambios en el mismo lugar.

Corre en tu computador, sin instalar paquetes (Node y una página web sin
librerías), y usa tu propia suscripción: Claude Code, Codex CLI, Gemini CLI,
Antigravity CLI o cualquier API compatible con OpenAI (también modelos locales
con Ollama o LM Studio).

![La oficina con una petición en marcha: Ana repartió el trabajo y Bruno escribe su entrega](docs/img/office.webp)

## Empezar

```bash
git clone https://github.com/santiagobuendiadev/agent-workspace.git
cd agent-workspace
npm start
```

La primera vez te pregunta si configuras tu oficina ahora o ves primero la de
práctica. Si la configuras, un asistente de cuatro pasos:

1. Busca qué IA tienes en el computador (Claude Code, Codex, Gemini,
   Antigravity, Ollama, LM Studio o una llave de API) y te deja elegir una.
2. Si no está instalada, la instala; si no has entrado con tu cuenta, abre el
   inicio de sesión. Antes de cada cosa te muestra el comando y te pregunta.
3. Arma tu equipo de agentes (mínimo, contenido o software).
4. Deja el comando `oficina` en tu terminal, revisa que todo esté bien y abre la
   oficina en el navegador.

Nunca te pide una llave: si la IA necesita una, te dice dónde sacarla y cómo
ponerla en tu terminal. Para volver a correr el asistente (por ejemplo, para
cambiar de IA): `npm run configurar` u `oficina configurar`.

En la oficina de práctica los agentes trabajan sin usar IA y un recorrido de
cinco pasos te muestra la pantalla.

El asistente deja instalado el comando `oficina`, para no depender de una
terminal abierta. Si no lo dejaste, instálalo así:

```bash
npm run instalar
```

Desde entonces, en cualquier carpeta:

| Comando | Qué hace |
|---|---|
| `oficina` | La abre en segundo plano (si no estaba abierta) y abre el navegador |
| `oficina reiniciar` | La reinicia para tomar cambios, sin cortar a nadie: espera a que terminen los que trabajan |
| `oficina detener` | La apaga (también espera; con `--ya`, no) |
| `oficina estado` | Si está abierta y quién trabaja |
| `oficina registro` | Lo último que escribió, para ver un error |
| `oficina configurar` | El asistente: cambia la IA o arma tu equipo |
| `oficina actualizar` | Baja la versión nueva, corre las pruebas (si fallan, vuelve a la anterior) y la reinicia sin cortar a nadie |
| `oficina desinstalar` | Quita el comando; tu equipo y tus datos se quedan en la carpeta |

El código está en inglés, así que cada comando tiene también su nombre en
inglés: `office`, `office restart`, `office stop`, `office status`… Los dos
funcionan igual.

En **Configuración** (arriba, junto a Oficina/Texto) cambias los datos de la
oficina, sumas, editas o retiras agentes y eliges entre cuatro temas, cada uno
con su propia escenografía: Oficina, Cuartel de héroes, Academia arcana y
Estación orbital. Los cambios se aplican al momento.

![Los cuatro temas](docs/img/themes.webp)

| Comando | Para qué |
|---|---|
| `npm start` | Abre la oficina en esta terminal (simulada si aún no tienes equipo; `npm start -- --real` para forzar la IA) |
| `npm run instalar` | Deja el comando `oficina` disponible en cualquier terminal |
| `npm run simulado` | Abre la oficina de práctica, sin gastar uso |
| `npm run configurar` | El asistente: elige e instala la IA, entra con tu cuenta y arma tu equipo |
| `npm run init` | Solo crea el equipo, sin preguntas si le das opciones (`--team`, `--engine`…) |
| `npm run doctor` | Revisa que todo esté listo y qué IA hay en este computador |
| `npm run enlace` | Vuelve a mostrar el enlace privado de la oficina |
| `npm test` | Pruebas automáticas |

## Qué necesitas

- Mac o Linux. En Windows, dentro de [WSL](https://learn.microsoft.com/windows/wsl/install).
- Node 20.3 o más reciente.
- Para el modo real, una IA (una para toda la oficina):
  [Claude Code](https://claude.com/claude-code) 2.1.290 o más reciente (la
  predeterminada y la que más permite), Codex CLI, Gemini CLI, Antigravity CLI o
  una API compatible con OpenAI. Cómo instalarlas, elegirla y qué cambia en
  [docs/engines.md](docs/engines.md). Cada agente gasta de tu plan o tu llave.
- Opcional: la extensión Claude in Chrome, para agentes que usan tu navegador
  (solo con Claude Code).

## Seguridad en corto

- Solo escucha en tu computador (`127.0.0.1`) y se abre con un enlace privado.
- Cada agente trabaja con permisos por plantilla: solo lectura, escribe en su
  carpeta, investiga en la web o usa tu Chrome.
- Ningún agente lee fuera de sus carpetas ni abre llaves, credenciales o `.env`,
  y ninguno puede cambiar el código ni la configuración de la oficina. Esto lo
  cumple completo Claude Code; con otra IA hay diferencias, que `npm run doctor`
  avisa ([detalle](docs/engines.md#permissions-with-each-ai)).
- Tu equipo (`team/`), tus datos (`data/`) y el trabajo de tus agentes
  (`workspaces/`) no se suben a git.
- **Privacidad:** nada sale de tu computador salvo lo que los agentes le mandan a
  la IA que elegiste, y lo que ellos mismos busquen en la web si se lo permites.
  Sin telemetría, sin cuentas y sin servidores de Agent Workspace.
- **Gasto:** lo que se cobra a una llave de API tiene un tope diario (US$ 5 o un
  millón de tokens, si la IA no informa el costo). Al llegar, lo que trabaja
  termina y lo nuevo espera a mañana. Se cambia en Configuración → Oficina; lo
  que usa tu plan de Claude o ChatGPT no cuenta.

Detalle y límites conocidos en [docs/security.md](docs/security.md).

## Si vienes de la versión 0.2

En la 0.3 el código, las carpetas y los archivos pasaron a nombres en inglés.
Tu instalación se convierte sola la primera vez que abres la oficina:
`equipo/` pasa a `team/`, `datos/` a `data/`, `espacios/` a `workspaces/`, y el
archivo del equipo y el estado guardado quedan con los campos nuevos. La copia
de tu equipo anterior queda en `team/versions/`. Los comandos, opciones y
variables en español siguen funcionando. Si actualizas con
`oficina actualizar` desde la 0.2, después ábrela otra vez con `oficina`.

## Más

La documentación está en inglés:

- [Usar la oficina](docs/usage.md): peticiones, conversación, órdenes, agenda e historial.
- [La IA de la oficina](docs/engines.md): Claude Code, Codex, Gemini, Antigravity o una API.
- [Tu equipo de agentes](docs/team.md): permisos, carpetas, skills y cómo se reparte el trabajo.
- [Ensayos y medición](docs/rehearsals.md): probar sin producir nada y medir tiempos y uso.
- [Agentes que usan tu Chrome](docs/browser.md)
- [Temas](docs/themes.md): cómo se ve y cómo habla la oficina.
- [Si algo no funciona](docs/troubleshooting.md)
- [Desarrollo](docs/development.md): estructura del código y pruebas.
- [Seguridad y cómo reportar un fallo](SECURITY.md) · [Cómo contribuir](CONTRIBUTING.md) · [Cambios](CHANGELOG.md)

Licencia MIT.

English: [README.md](README.md).
