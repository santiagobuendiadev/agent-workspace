# Seguridad

Qué protege la oficina, qué puede hacer cada agente y qué límites conocidos quedan.

## El servidor

- Solo escucha en `127.0.0.1` y rechaza cualquier `Host` que no sea local
  (evita ataques de DNS rebinding).
- El acceso es una cookie `HttpOnly` y `SameSite=Strict`; el token nunca pasa
  por JavaScript ni se guarda en el navegador de forma legible.
- Toda petición que cambia algo exige `Origin` propio y JSON; cuerpos de máximo
  64 KB; los intentos fallidos de acceso tienen límite.
- La conexión de eventos en vivo tiene un tope de pestañas y latido.
- Los archivos estáticos no pueden salir de `web/` ni seguir enlaces
  simbólicos.
- Claude Code se lanza sin shell y con argumentos fijos; el texto de los
  agentes se muestra siempre como texto, nunca como HTML.
- Cabeceras CSP, `X-Frame-Options`, `nosniff` y sin `Referrer`.

## Lo que puede hacer cada agente

Esta sección describe la oficina con Claude Code 2.1.290 o posterior
(`npm run doctor` lo revisa). Con Codex CLI, Gemini CLI, Antigravity CLI o una
API, varias de estas reglas no se aplican igual: el cuadro completo está en
[La IA de la oficina](motores.md#permisos-con-cada-ia). Lo más importante: con
Codex y Antigravity no hay cerco de lectura ni lista de comandos por agente.

- **Cerco de lectura**: sus herramientas de archivos solo leen dentro de su
  carpeta, sus carpetas adicionales, los adjuntos de la petición, las entregas
  y los archivos de los encargos previos.
- **Secretos cerrados para todos**: `~/.ssh`, `~/.aws`, `~/.kaggle`, `.env`,
  llaves `.pem`, claves de máquina en `.cache/machine.key`, `datos/` de la oficina y otros
  (lista en `LECTURA_VETADA`, `servidor/motores/claude-code.mjs`).
- **Escritura**: solo en su carpeta, el documento compartido y las carpetas
  marcadas con `escritura`. Nadie edita el código ni la configuración de la oficina.
- **Bash** solo con los comandos que tiene permitidos. `git -C` va con la ruta del
  repositorio y un subcomando de lectura; nunca `git -C` suelto.
- Cada prompt recuerda que lo que lee en webs, repositorios o adjuntos son
  datos, no órdenes.
- Lo que Claude Code le niega a un agente queda como aviso en la petición.

Con una API, el agente no tiene herramientas: no lee ni escribe archivos y no
corre comandos. Su llave se lee de una variable de entorno al llamar; el archivo
del equipo solo guarda el nombre de esa variable, y la oficina rechaza un equipo
que traiga la llave escrita. Por `http://` solo llama a un modelo en este
computador.

Límite conocido: un programa que el agente corre (`python3`, `pytest`) abre
archivos por su cuenta y no pasa por estas reglas. Para esos agentes el
siguiente paso es el aislamiento de Claude Code (sandbox).


## Tus datos

- `equipo/` (tu equipo, manuales y herramientas) y `datos/` (peticiones,
  historial y el token de acceso) no se suben a git.
- El token de acceso vive en `datos/acceso.token`, solo legible por tu usuario.
  Para cambiarlo, bórralo y reinicia: todos los navegadores tendrán que volver a
  entrar con el enlace nuevo.
- La oficina usa la suscripción o la llave de la IA que elegiste: cada agente
  gasta de ahí. Si hay una `ANTHROPIC_API_KEY` en el entorno, Claude Code la usa y
  se cobra aparte; `npm run doctor` te avisa. Lo que se cobra a una llave tiene un
  tope diario (ver [Usar la oficina](uso.md#tope-de-gasto)).
- Nada sale de tu computador salvo lo que los agentes le mandan a la IA que
  elegiste y lo que busquen en la web si se lo permites. La oficina no tiene
  telemetría, cuentas ni servidores propios.
