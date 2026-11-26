# Cómo contribuir

¡Gracias por querer sumar! Antes de empezar:

1. `npm test` debe pasar (no hay dependencias que instalar).
2. Prueba tu cambio en modo simulado (`npm run simulado`) y, si toca a los
   agentes de verdad, con un ensayo.
3. Un cambio por pull request, con una descripción corta de qué y por qué.

## Lo que más ayuda

- **Temas nuevos** en `temas/<id>/tema.json` (formato en
  [docs/temas.md](docs/temas.md)).
- Traducciones de la interfaz y la documentación.
- Plantillas de equipo para `npm run init` en `scripts/init.mjs`.
- Pruebas para casos que hoy no se cubren.

## Reglas para los temas

- Nada de personajes, nombres, logos, uniformes ni escenarios reconocibles de
  franquicias o marcas (películas, series, cómics, videojuegos, empresas). Los
  temas son por género: una base de héroes, una academia de magia, una
  estación espacial, con lo propio de cada una. Una prueba revisa los nombres
  más comunes, pero la responsabilidad es de quien aporta.
- Colores con contraste suficiente para leer las etiquetas de día y de noche.
- El tema solo cambia apariencia y palabras; nunca permisos ni proceso.

## Reglas para el código

- Sin dependencias nuevas: Node puro y una página web sin librerías.
- Lo que cambie permisos, rutas o lo que ve un agente necesita su prueba en
  `pruebas/`. Si es un tema de seguridad, lee antes [SECURITY.md](SECURITY.md).
- Textos para personas en español claro, como el resto de la interfaz.

## Tu equipo no se sube

`equipo/` y `datos/` están en `.gitignore`: ahí van tus agentes, manuales,
herramientas y peticiones. No los incluyas en un pull request.
