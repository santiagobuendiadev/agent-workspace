# Themes

A theme decides how the office looks and talks: the scenery (walls, floors,
furniture, each room's decoration and what surrounds the building), the
palette, the room names, how each person is built and the vocabulary. It never
touches agents, permissions or the request process. The floor plan is the same
in every theme: each agent keeps its workstation and its paths.

## Where they live

Each theme is a folder `themes/<id>/` with a `theme.json`. The base theme is
`themes/office`: it has every value. Any other theme only brings what changes;
the rest comes from the base. The team chooses its theme in
`team/team.json` → `office.theme`.

## The included themes

The words each theme uses are Spanish, because the interface is.

| Theme | Scene | How it talks |
|---|---|---|
| Oficina (`office`) | Glass and wood, desks with monitors, a plaza with a tree | petición, oficina, agente, director |
| Cuartel de héroes (`headquarters`) | Concrete with hazard stripes, steel fences, tactical tables, lockers, supply crates, a guard booth, a parade ground, asphalt with a helipad and light towers | misión, cuartel, agente, comandante |
| Academia arcana (`academy`) | Stone walls with stained glass, a cloister of columns with lawns, glowing books instead of monitors, candles, bookcases, a fireplace, a long council table, a tavern, roofed towers and a forest around | encargo, academia, mago, maestro |
| Estación orbital (`station`) | A white hull with portholes, energy partitions, holographic screens, data cores, hydroponic columns, a window onto space, an airlock with a docked shuttle and solar panels over a starry background | solicitud, estación, tripulante, comandante |

![The four themes](img/themes.webp)

## Format

| Key | What it is |
|---|---|
| `id`, `name` | Required. The `id` is the folder's name: lowercase letters, numbers and dashes |
| `description`, `version`, `author`, `license` | Optional, for whoever shares it |
| `palette` | Scene colors, `#RRGGBB` (walls, glass, wood, plants, lights…). Only the base theme's keys |
| `texts` | Room names: `reception`, `plaza`, `meetings`, `servers`, `office` and `office_of` (must contain `{name}`) |
| `characters` | Lists of `skins` and `hairs` (colors), `hairstyles`, `accessories` and `outfits` (only the ones the scene knows how to draw) and `blazer`, the base color of the clothes |
| `scene` | `style`: the scenery (`office`, `headquarters`, `academy` or `station`); `center`: the piece in the middle of the plaza (`tree`, `flag`, `crystal` or `hologram`). They can be combined: a new theme can use the `academy` style with its own palette |
| `vocabulary` | What things are called in the interface: `request`, `new_request`, `send`, `to_the_office`, `of_the_office`, `agent`, `director`… The forms with an article (`al cuartel`, `del cuartel`) go in full so the sentence reads right |

Example of a theme that only changes two things:

```json
{
  "id": "my-station",
  "name": "Mi estación",
  "texts": { "plaza": "Anillo central", "reception": "Esclusa de entrada" },
  "palette": { "wood": "#5A6B85", "plant": "#3FA796" }
}
```

Themes made for 0.2 (`tema.json` with Spanish keys) still load.

## Rules

- It is validated at start; if something is wrong, the office does not start
  and says which key to fix (`npm run doctor` also checks it).
- No characters, names, logos or designs from franchises or brands: the themes
  use genres (a hero base, a magic academy, a space station), with their own
  characters and settings.
- It is chosen in **Configuración → Tema**, on the top bar next to
  Oficina/Texto. Each theme shows a thumbnail of your own office; when you
  choose one, the office changes so you can see it, and it only stays if you
  press «Usar». If you close without saving, the theme you had comes back. It
  applies at once on every screen, without restarting.
