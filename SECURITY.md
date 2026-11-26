# Seguridad

Agent Workspace pone agentes de IA a trabajar en tu computador, así que la
seguridad es parte del diseño. El detalle de qué protege y qué no está en
[docs/seguridad.md](docs/seguridad.md).

## Qué puede y qué no puede hacer un agente

- Solo usa las herramientas de su plantilla de permisos (solo lectura, escribe
  en su carpeta, investiga en la web, usa tu Chrome) o las que le diste a mano.
- Sus herramientas de archivos no leen fuera de sus carpetas, y nadie abre
  llaves, credenciales ni archivos `.env`.
- No puede cambiar el código ni la configuración de la oficina.
- Lo que lee en webs, repositorios o adjuntos lo trata como datos, no como
  órdenes, y lo que la IA le niega queda registrado en la petición.
- Todo esto lo cumple completo Claude Code. Con Codex, Gemini, Antigravity o una
  API hay diferencias (por ejemplo, con Codex no hay cerco de lectura): están en
  [docs/motores.md](docs/motores.md#permisos-con-cada-ia) y `npm run doctor` las
  avisa.

## Límites conocidos

- Un programa que el agente corre (por ejemplo `python3` o las pruebas de tu
  proyecto) abre archivos por su cuenta y no pasa por esas reglas. Da ese tipo
  de permisos solo a quien de verdad los necesita.
- Un agente con «Usa tu Chrome» actúa con tus sesiones iniciadas: limita en la
  extensión los sitios que puede abrir.
- La oficina usa la suscripción o la llave de la IA que elegiste; cada agente
  gasta de ahí. Lo que se cobra a una llave tiene un tope diario (US$ 5 por
  defecto), que cambias en Configuración → Oficina.

## Reportar un fallo

Si encuentras una forma de que un agente se salte sus permisos, de entrar a la
oficina sin el enlace o de sacar datos que no debería, no abras un issue
público. Escribe un aviso privado de seguridad en GitHub (pestaña Security →
Report a vulnerability) o un correo a santiagobuendiadev@gmail.com, con los
pasos para reproducirlo. Respondemos en cuanto podamos y te damos crédito en las
notas de la versión si quieres.
