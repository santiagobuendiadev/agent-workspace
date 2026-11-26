# Si algo no funciona

Lo primero siempre: `npm run doctor`. Revisa Node, la IA de la oficina, tu equipo, el
tema, las carpetas y el puerto, y dice cómo arreglar cada cosa.

| Lo que ves | Qué pasa | Qué hacer |
|---|---|---|
| «Falta el enlace de acceso» | Abriste la dirección sin el token | `npm run enlace` te vuelve a mostrar el enlace |
| «El puerto 4700 ya está en uso» | La oficina ya corre en otra terminal, u otra app usa ese puerto | Usa la que ya está abierta, o `PUERTO=4701 npm start` |
| Arranca «en modo simulado» sin pedirlo | No tienes equipo propio y se usa el de ejemplo | `npm run init`, o `npm start -- --real` para usar el ejemplo con Claude |
| «No se encontró el comando claude» | Claude Code no está instalado o no está en el PATH | Instálalo, abre `claude` una vez e inicia sesión |
| «No se encontró el comando codex» (o `gemini`, `agy`) | La IA elegida en `motor.tipo` no está instalada | `npm run doctor` dice cómo instalarla; o vuelve a Claude Code con `"motor": { "tipo": "claude-code" }` |
| «Falta la llave de …» | Con una API en la nube, la variable con la llave no está en la terminal que abrió la oficina | `export OPENAI_API_KEY=…` (o la que diga) y `oficina reiniciar` |
| «Se llegó al tope de gasto de hoy» | Lo cobrado a tu llave de API llegó al tope diario | Espera a mañana o súbelo en Configuración → Oficina |
| «No responde http://127.0.0.1:11434/v1» | Ollama (o LM Studio) no está abierto | Ábrelo y carga el modelo de `motor.modelo` |
| Un agente falla con «No existe la carpeta de trabajo» | Se movió o se borró la carpeta de su proyecto | Corrígela en su ficha (Configuración → Equipo) o en `equipo/equipo.json` |
| Un agente dice que no tiene permiso | Lo que intentó no está en su plantilla, o es un archivo protegido | Mira el aviso en la petición: dice qué se negó. Cambia su plantilla si de verdad lo necesita |
| La pantalla pide reiniciar | Cambió el código o editaste `equipo/equipo.json` a mano | `oficina reiniciar` (espera a que terminen los que trabajan) y recarga la página. Lo que cambias desde Configuración no pide reiniciar |
| Se cobra uso aparte de tu plan | Hay una `ANTHROPIC_API_KEY` en el entorno | Quítala y entra con `/login` en `claude` |
| Un agente con Chrome se detiene | Apareció un inicio de sesión, un CAPTCHA o falta permiso en la extensión | Resuélvelo en Chrome y vuelve a pedirle el trabajo |

Si nada de esto ayuda, corre `node servidor/index.mjs --revisar` (abre una
sesión corta de Claude Code para ver qué herramientas tiene) y revisa la
terminal donde corre la oficina: ahí quedan los errores.
