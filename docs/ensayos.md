# Ensayos y medición

Probar el trabajo de la oficina sin producir ni publicar nada, y medir cuánto tarda y cuánto usa.

Para medir qué puede hacer la oficina sin terminar el proceso, marca
**Ensayo** en la caja de pedidos (arriba a la derecha) y envía la petición
como siempre. Por ejemplo: «Carla, escribe un post sobre el lanzamiento».

- Es trabajo real: sesiones reales de Claude Code, con las skills, los modelos
  y los datos reales, y el mismo reparto y la misma consolidación.
- Se frena antes de lo caro o lo que no tiene vuelta atrás. Las sesiones de
  ensayo solo tienen herramientas de lectura (sin Write ni Edit, sin
  ffmpeg, python3 ni node, sin escribir en conectores ni disparar tareas) y
  corren sin aceptar ediciones solas. Cada agente entrega completo lo que
  habría guardado (brief, guion, informe, JSON) y describe en «Lo que haría»
  los pasos que se saltó: herramienta, archivo resultante y tiempo estimado.
- No espera tu aprobación. Al terminar deja en
  `espacios/ensayos/<folio>-<título>/` la entrega de cada encargo y la
  medición (`medicion.md` y `medicion.json`), y agrega una fila a
  `espacios/ensayos/mediciones.csv` para comparar ensayos entre sí.
- La medición separa el tiempo de repartir, el de los especialistas, el de
  consolidar, el que esperaron tu respuesta y el de fila y traspasos; cuenta
  sesiones, turnos, tokens, equivalente en la API, preguntas y devoluciones,
  y lo desglosa por agente con su modelo. En cualquier petición (sea ensayo o
  no) está en Proceso, Medición.

