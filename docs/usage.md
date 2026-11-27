# Using the office

Asking for work, talking to the agents, giving orders and scheduling tasks.
The interface is in Spanish; its labels are quoted here as they appear on
screen.

## The life of a request

1. **Received.** It gets a folio (P-0001) and joins the queue of its owner.
2. **Analysis.** The director reads it and decides: solves it, dispatches it or asks.
3. **Execution.** Each assignment (P-0001.1, P-0001.2…) waits for its turn and
   its dependencies. Each agent receives the deliveries it depends on.
4. **Consolidation.** Only if there were several assignments: the director
   gathers the team's deliveries. If there was only one, its delivery goes
   through as it is («Entrega directa»), without another coordinator session.
5. **Delivery.** It reaches you as a message, with the detail apart and the
   list of files the agents actually wrote.
6. **Your review.** You approve it or ask for changes; changes open another
   round with the same owner, who starts from the previous delivery.

The coordinator sends straight to the specialist whatever one person can
solve, and goes through a director only when several have to be coordinated.
If the request starts with an agent's name («Carla, …»), it goes straight to
that agent. Two consecutive assignments to the same agent are merged into one.

Before consolidating, a director can **return an assignment** to its author
once, with the reason; the author corrects on top of the previous delivery and
the director reviews again.

If an agent is missing an essential piece of information, **it asks you** (up
to three times per task), stays "waiting for your answer" and meanwhile keeps
going with its queue. When you answer, it resumes the same session. Everything
that needs you shows above the board in «Necesitan tu atención».

In simulated mode each agent follows the fixed script of its craft (no
randomness) and writes a real file with the structure of its delivery, marked
as a simulation. A request that is too short or has no clear area triggers a
question.

## Talking to the agents

It is a conversation. Agents answer like in a chat: a short message, with what
matters and what they need from you. The technical part (deliverables, tables,
paths, assumptions) goes after «## Detalle» and on screen it is folded into
«Ver el detalle». When something is missing, they ask one short thing, and if
there are possible answers they show up as buttons to tap.

To attach, use the paperclip (in the request box and in the conversation):
images or files (PNG, JPG, GIF, WebP, PDF, text; up to 20 MB) or a folder on
your Mac. Images can also be pasted or dropped. Files are saved in
`workspaces/attachments/<date>/`; folders are not copied: the request's agents
read them where they are. Only folders inside your home folder are accepted,
with no hidden folders (like ~/.ssh) and not ~/Library. The whole team of the
request sees what you attached.

At the foot of a request there is a single box: if someone asked you
something, you answer there; if they already answered, you write there what
you want changed or what comes next (it opens another round). «Me sirve,
aprobar» (approve) sits next to it. Enter sends and Shift+Enter adds a line
break.

The side panel gets wider or narrower by dragging its left edge (or with the
arrow keys, with the focus on it); a double click brings it back to its size.
It is remembered between visits.

## The screen

- **Bottom box, «Petición» mode:** write the request, choose who it is for and
  its priority (urgent, normal, low). By default it goes to the coordinator,
  who dispatches it; you can also hand something straight to an agent. With
  «Una por línea» you leave several tasks at once.
- **Bottom box, «En cadena» mode:** add participants in order; they work one
  after another on the same document
  (`workspaces/collaborative/…/document.md`).
- **Each agent's queue:** each one does one task at a time. Urgent ones go
  first; in an agent's profile you can move tasks up or down the queue.
- **«Agenda» (scheduler):** scheduled tasks. Requests to an agent (they use
  AI), reminders, checking that a website answers and catalog commands (these
  three use no AI; the team's automaton does them). Each one has a history and
  can be paused, run by hand, edited or deleted. If a check or a command fails,
  an alert shows on the board; if it recovers, the alert closes on its own.
- **Scene:** drag to move, wheel to zoom, `Q` / `E` or the buttons to rotate.
  Click an agent to see its profile.
- **«Tablero» (board):** what is being done, what waits for its team, the
  queue, what failed and what is finished. Each task shows its result, its
  assignments and a step-by-step log; it can be cancelled or retried.
- **«Texto»:** the same office in tables, to read quickly or with a screen
  reader.
- **Live activity:** grouped by request (each with its stage and the last thing
  that happened), by agent or along time. Each group shows the most recent and
  lets you open the earlier ones.
- **The office:** a single building with a plaza in the middle (a tree, a café,
  a lounge and a screen with what is in progress, what waits for review and how
  many are working). Around it, one department per area with its director's
  glass office; at the top the general direction, operations and meetings; at
  the bottom reception and the entrance. Agents rest in the plaza.
- **Day and night:** the sun or moon button changes the light. Without a choice
  it follows the clock (from 19:00 to 7:00 it is night). At night the screens
  of those working, lamps and light strips in each area's color turn on.
- **How each agent looks:** in `team/team.json`, `appearance` with `skin`,
  `hair` (colors), `hairstyle` (short, quiff, bangs, curly, long, ponytail,
  bun), `outfit` (blazer, sweater, shirt), `clothes` (color) and `accessory`
  (glasses, headphones, badge, beard or none). Or from Configuración → Equipo.
- **Names in the office:** each agent carries a label with its name; with the
  camera far away the short name is shown. Room signs stay on screen when you
  zoom in.
- **Folding the request box:** the arrow in its corner folds it into a single
  bar to see the whole office; the office reframes itself. It is remembered
  between visits.
- **Several deliveries at once:** when three or more wait for review they are
  grouped in one card, with a row per delivery and «Aprobar todas» (it asks to
  confirm).
- **Restart notice:** if the program or `team/team.json` changes while the
  server is running, the screen says it needs a restart (`office restart`,
  which waits for those working to finish). What runs does not change until
  then.

## Spending cap

What is billed to an API key (Claude Code, Codex or Gemini with a key, or the
OpenAI, OpenRouter or DeepSeek API) has a cap per day: US$ 5 if the AI reports
the cost and, otherwise, one million tokens. What your Claude or ChatGPT plan
uses, or a model on your computer, does not count.

- From 80 % a notice shows above the office.
- At 100 %, whatever is working finishes; what waits in the queue does not
  start and new requests are rejected. At midnight it goes back to zero and the
  queue moves on.
- It is changed in **Configuración → Oficina** (empty or 0: no cap) or in the
  team file: `"daily_limit": { "usd": 5, "tokens": 1000000 }`.

## The building

Each area has its open department and its director a private office with glass
walls. There is a kitchen, a rest area, a meeting room, a server room (where
the automaton works) and a reception with the coordinator's office. Free agents
take breaks in the kitchen or on the sofas and go back to their desk when work
arrives. How everything looks depends on the theme (`themes/`); you choose the
names and the looks of each person.

## Orders

In the request box, the «Orden» mode commands the whole office, an area or an
agent:

- **Rest («A descansar»):** they finish what they are doing and start nothing
  new. They go to the kitchen or the rest area.
- **Stop now («Detener ahora»):** what is in progress is also interrupted. The
  task is not lost: it goes back to its place in the queue and resumes its
  session when work resumes.
- **Resume («Reanudar»):** back to work.

Orders are saved: if you close the office while resting, it opens resting.
While the automaton rests, its scheduled checks and commands do not run. From
an agent's profile you can also send it to rest, stop it or resume it.

**Editing:** a request or assignment that is still in the queue can be edited
from its «Proceso» view (title, instructions and owner). If it is in progress,
stop the agent first.

## Commands and scheduled tasks

The commands the automaton can run are only defined in `team/team.json`,
`commands` section (for safety, the browser can only pick from the catalog):

```json
{ "id": "pull-app", "name": "Traer cambios de la app",
  "command": ["git", "pull", "--ff-only"], "folder": "~/Proyectos/my-app",
  "max_seconds": 120 }
```

They run without a shell (no `|`, `&&` or wildcards) and the folder must be
inside `allowed_roots`. The `jobs` section brings examples that are added only
once; after that everything is handled from the «Agenda» tab and kept in
`data/scheduler.json`. Schedules are 5-field cron in the Mac's time; if the
office was off at the given time, that run is not recovered.

## History, archive and deletion

- Everything that happens with a request (assignments, questions, deliveries,
  log) is kept in `data/state.json` while it is on the board.
- A closed request (approved, cancelled or failed) can be **archived** from its
  «Proceso» view, or all at once with «Archivar las cerradas» on the board. To
  delete everything closed at once without archiving it (the tests, for
  example), start with `--clear-board`. Whatever was closed more than 7 days
  ago is archived on its own (`history.archive_days` in the configuration; 0
  turns it off).
- The archive lives in `data/history/YYYY-MM.jsonl`, one request per line, with
  an index for searching. It is never deleted on its own.
- **Actividad → Historial** searches by folio, text or agent among what is
  closed, whether on the board or in the archive. Archived requests open
  read-only.
- **Delete** («Eliminar», in the «Proceso» view, with confirmation) permanently
  removes a closed request with its assignments and its log. One in progress
  has to be cancelled first. The files the agents wrote are not touched.
- Backup: copying the `data/` folder is enough.
