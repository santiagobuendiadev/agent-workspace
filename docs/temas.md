# Temas

Un tema decide cómo se ve y cómo habla la oficina: la escenografía (muros,
pisos, muebles, decoración de cada sala y lo que rodea al edificio), la paleta,
los nombres de las salas, con qué se arma a cada persona y el vocabulario.
Nunca toca agentes, permisos ni el proceso de las peticiones. El plano es el
mismo en todos los temas: cada agente conserva su puesto y sus caminos.

## Dónde viven

Cada tema es una carpeta `temas/<id>/` con un `tema.json`. El tema base es
`temas/oficina`: trae todos los valores. Cualquier otro tema solo trae lo que
cambia; el resto sale del base. El equipo elige su tema en
`equipo/equipo.json` → `oficina.tema`.

## Los temas incluidos

| Tema | Escena | Cómo habla |
|---|---|---|
| Oficina (`oficina`) | Vidrio y madera, escritorios con monitor, una plaza con un árbol | petición, oficina, agente, director |
| Cuartel de héroes (`cuartel`) | Hormigón con franjas de peligro, rejas de acero, mesas tácticas, casilleros, cajas de suministros, garita, patio de formación, asfalto con helipuerto y torres de luz | misión, cuartel, agente, comandante |
| Academia arcana (`academia`) | Muros de piedra con vitrales, claustro de columnas con prados, libros que brillan en vez de monitores, velas, libreros, chimenea, mesa larga del consejo, taberna, torres con tejado y bosque alrededor | encargo, academia, mago, maestro |
| Estación orbital (`estacion`) | Casco blanco con escotillas, tabiques de energía, pantallas holográficas, núcleos de datos, columnas hidropónicas, ventanal al espacio, esclusa con lanzadera acoplada y paneles solares sobre un fondo de estrellas | solicitud, estación, tripulante, comandante |

![Los cuatro temas](img/temas.webp)

## Formato

| Clave | Qué es |
|---|---|
| `id`, `nombre` | Obligatorios. El `id` es el nombre de la carpeta: minúsculas, números y guiones |
| `descripcion`, `version`, `autor`, `licencia` | Opcionales, para quien lo comparte |
| `paleta` | Colores de la escena, `#RRGGBB` (muros, vidrio, madera, plantas, luces…). Solo las claves del tema base |
| `textos` | Nombres de las salas: `recepcion`, `plaza`, `reuniones`, `servidores`, `oficina` y `oficina_de` (debe llevar `{nombre}`) |
| `personajes` | Listas de `pieles` y `pelos` (colores), `peinados`, `accesorios` y `prendas` (solo los que la escena sabe dibujar) y `saco`, el color base de la ropa |
| `escena` | `estilo`: la escenografía (`oficina`, `cuartel`, `academia` o `estacion`); `centro`: la pieza del centro de la plaza (`arbol`, `estandarte`, `cristal` u `holograma`). Se pueden combinar: un tema nuevo puede usar el estilo `academia` con su propia paleta |
| `vocabulario` | Cómo se llaman las cosas en la interfaz: `peticion`, `nueva_peticion`, `enviar`, `a_la_oficina`, `de_la_oficina`, `agente`, `director`… Las formas con artículo (`al cuartel`, `del cuartel`) van completas para que la frase quede bien |

Ejemplo de un tema que solo cambia dos cosas:

```json
{
  "id": "estacion",
  "nombre": "Estación orbital",
  "textos": { "plaza": "Anillo central", "recepcion": "Esclusa de entrada" },
  "paleta": { "madera": "#5A6B85", "planta": "#3FA796" }
}
```

## Reglas

- Se valida al arrancar; si algo está mal, la oficina no arranca y dice qué
  clave arreglar (`npm run doctor` también lo revisa).
- Sin personajes, nombres, logos ni diseños de franquicias o marcas: los temas
  usan géneros (una base de héroes, una academia de magia, una estación
  espacial), con personajes y escenarios propios.
- Se elige en **Configuración → Tema**, en la barra de arriba junto a
  Oficina/Texto. Cada tema muestra una miniatura de tu propia oficina; al
  elegir uno, la oficina cambia para que lo veas, y solo queda si pulsas
  «Usar». Si cierras sin guardar, vuelve el tema que tenías. Se aplica al
  momento en todas las pantallas, sin reiniciar.
