# Cambios

## 0.2.0

- La oficina trabaja con otras IA además de Claude Code: Codex CLI, Gemini CLI,
  Antigravity CLI o cualquier API compatible con OpenAI (OpenAI, OpenRouter,
  DeepSeek, Ollama, LM Studio). Una para toda la oficina, en `motor.tipo`.
- `npm run doctor` muestra qué IA hay en el computador, su versión y con qué
  cuenta trabaja, y cómo instalar las que faltan. `npm run init` propone la
  primera instalada.
- Con otra IA, la skill del agente va escrita en sus instrucciones y el prompt
  no nombra herramientas que no existen. La revisión avisa qué permisos cambian.
- Guía: [docs/motores.md](docs/motores.md).
- `npm run configurar` (u `oficina configurar`): un asistente que elige la IA,
  la instala y abre su inicio de sesión si hace falta (preguntando antes de cada
  cosa), arma el equipo o le cambia la IA, deja el comando `oficina` y abre la
  oficina. `npm start` lo ofrece la primera vez.
- Codex, Gemini, Antigravity y la API se marcan «en prueba»; al elegir una, el
  asistente dice qué cambia en los permisos y pide confirmar.
- Tope de gasto diario de lo que se cobra a una llave de API (US$ 5 o un millón
  de tokens por defecto), con aviso desde el 80 % y freno al 100 %. Se cambia en
  Configuración → Oficina.
- `oficina actualizar`: baja la versión nueva, corre las pruebas, vuelve atrás
  si fallan y reinicia sin cortar a nadie. `oficina desinstalar` quita el comando.
- Node 20.3 o más reciente, revisado al arrancar. Mac y Linux; en Windows, WSL.

## 0.1.0

Primera versión pública.

- Oficina isométrica con agentes de Claude Code que reparten y consolidan el
  trabajo, conversan, preguntan con opciones y aceptan rondas de cambios.
- Equipo editable desde la interfaz, con permisos por plantilla y vista previa
  de la apariencia; cambios aplicados en vivo.
- Cuatro temas con escenografía propia (muros, pisos, muebles, decoración y
  exterior): Oficina, Cuartel de héroes, Academia arcana y Estación orbital.
- Configuración en la barra de arriba, con los datos de la oficina, el tema
  (con miniaturas y vista previa antes de guardar) y el equipo.
- Arranque guiado: modo simulado sin equipo, `npm run init`, `npm run doctor`,
  `npm run enlace` y recorrido de bienvenida.
- Seguridad: solo local, enlace privado, cerco de lectura, secretos cerrados,
  carpetas de solo lectura, aviso contra textos maliciosos y registro de lo que
  Claude Code niega.
- Ensayos (trabajo real en solo lectura) y medición de tiempos y uso.
- Agenda de tareas programadas, órdenes a la oficina e historial.
