# Your team of agents

How the team is built, what each agent can do and how work is dispatched.

## Engine, theme and team

The office has three parts that do not mix:

| Part | Where | What it decides |
|---|---|---|
| Engine | `server/`, `web/` | The request process, permissions, rehearsals and the interface |
| Theme | `themes/<id>/theme.json` | The scene's palette, room names, how each person is built and the vocabulary. Never touches permissions |
| Team | `team/team.json` | Your agents, areas, tools, folders, scheduled tasks, who uses the office (`office.person`), the theme (`office.theme`) and the example requests (`office.examples`) |

The team file is looked up in this order: the `CONFIG` variable,
`team/team.json`, `config/agentes.json` (an older format) and, if there is
none, `config/example-team.json` (four generic agents and an automaton).
`team/` is not versioned: it also holds your agents' manuals (a relative
`definition` is looked up next to `team.json`), their tools, the simulated
mode's script (`team/simulation.json`) and your own tests
(`team/tests/*.test.mjs`, which `npm test` also runs).

A new theme goes in `themes/<id>/theme.json` and only brings what changes; the
rest comes from `themes/office`. It is validated at start: `#RRGGBB` colors,
only known keys and only hairstyles and accessories the scene knows how to
draw.

## Editing the team from the office

![An agent's profile in the editor](img/editor.webp)

In **Configuración**, on the top bar next to Oficina/Texto. It has three
sections: **Oficina** (name, company, your name and the example requests),
**Tema** and **Equipo**, with the list of agents by area to add, edit or
remove. From an agent's profile, «Editar ficha» opens it right there. You can
change name, role, area, what it does, instructions, model, permissions, extra
folders and appearance (the person changes in the scene while you choose). On
saving:

- `team/team.json` is written (if you started with the example team, it is
  created there the first time) and the previous version is kept in
  `team/versions/` (the last 20).
- It is validated with the same rules as at start; if something does not fit,
  it is not saved and it tells you why.
- The office applies it at once, without restarting. A session that is already
  running ends as it started.

Permissions are chosen by template: **Solo lectura** (read only), **Escribe en
su carpeta** (writes in its folder), **Investiga en la web** (researches on the
web) and **Usa tu Chrome** (uses your Chrome). An agent with a hand-made tool
list shows as «Personalizada» (custom) and the editor does not touch it.
Removing someone does not delete their deliveries; you cannot remove whoever
receives the requests, anyone with open work or anyone with scheduled tasks.

## Agents and skills

Everything is in `team/team.json`: areas, colors, agents, whom each
coordinator can delegate to and each one's skill. Each agent asks Claude Code
to load its skill (`code-review`, for example). For that to work, the skills
must be installed where Claude Code finds them
(`~/.claude/skills/<name>/SKILL.md`). If they are not, the agent works only
with its role and its description.

Each agent works in its folder (`workspaces/<area>` by default, or whatever you
put in `folder`). For safety, no folder can be outside `allowed_roots` (by
default `~/Proyectos`).

Per agent you can also set:

- `instructions`: how it works (the directors bring their own).
- `extra_folders`: other folders it can read. They are **read only**; for it
  to write in one too, put it as `{ "path": "~/Proyectos/voices", "write": true }`.
- `unrestricted_read`: `true` removes the read fence (see Security). Use it only
  if the agent really needs to read outside its folders.
- `tools`: its own list (the usual thing is to choose a template in the
  editor). A reviewer without Write or Edit works **read only** and delivers its
  report in its answer.
- `definition`: a manual in a file, read in every session.
- `model`, `max_turns`, `max_minutes`: its own model and limits.
- `browser`: `true` to use your Chrome ([browser.md](browser.md)).
- `rehearsal_allows`: read-only checkers it may also run in a rehearsal.

The simulation never writes in project folders: only in `workspaces/`.

Engine settings (`engine` in the configuration):

| Key | What for |
|---|---|
| `binary` | Path of the `claude` command if it is not on the PATH |
| `model` | Model for everyone (each agent can have its own `model`) |
| `permission_mode` | `acceptEdits` by default: it can edit files in its folder without asking |
| `tools` | Allowed tools (each agent can have its own). `Bash` is out by default |
| `max_turns`, `max_minutes`, `max_cost_usd` | Limits per task |

## How work is dispatched

1. The request reaches a coordinator (whoever receives the requests, or an area's director).
2. If it needs others, it answers with a `delegate` block that lists the
   assignments, whom they go to and which depend on which.
3. Each assignment starts when the ones it needs are done; it receives the
   earlier results in its instructions.
4. When they are all done, the coordinator receives the results and writes the
   final answer.

Rules: an agent does one thing at a time; at most 3 work with AI at the same
time (`concurrency.global`); delegation has two levels (coordinator →
director → their team); if an assignment fails, the ones that depend on it are
not done and the coordinator consolidates anyway with what there is (if the
consolidation itself fails, the request fails). When a failed assignment is
retried, whatever depended on it goes back to the queue.

The `delegate` block is JSON inside a fenced code block:

````
```delegate
{"subtasks":[{"key":"a","agent":"research","title":"…","instructions":"…","depends_on":[]}]}
```
````

Blocks written by 0.2 agents (```` ```delegar ```` with Spanish keys) are still
read.
