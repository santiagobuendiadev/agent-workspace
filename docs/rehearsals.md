# Rehearsals and metrics

Test the office's work without producing or publishing anything, and measure
how long it takes and how much it uses.

To measure what the office can do without finishing the process, tick
**Ensayo** (rehearsal) in the request box (top right) and send the request as
usual. For example: «Carla, escribe un post sobre el lanzamiento».

- It is real work: real Claude Code sessions, with the real skills, models and
  data, and the same dispatch and consolidation.
- It stops before what is expensive or cannot be undone. Rehearsal sessions
  only have read tools (no Write or Edit, no ffmpeg, python3 or node, no
  writing to connectors or triggering tasks) and run without accepting edits on
  their own. Each agent delivers in full what it would have saved (brief,
  script, report, JSON) and describes under «Lo que haría» (what I would do) the
  steps it skipped: tool, resulting file and estimated time.
- It does not wait for your approval. When it ends it leaves in
  `workspaces/rehearsals/<folio>-<title>/` each assignment's delivery and the
  metrics (`metrics.md` and `metrics.json`), and adds a row to
  `workspaces/rehearsals/metrics.csv` to compare rehearsals with each other.
- The metrics separate the time spent dispatching, the specialists' time, the
  time consolidating, the time waiting for your answer and the queue and
  handoff time; they count sessions, turns, tokens, the API equivalent,
  questions and returns, and break it down by agent with its model. For any
  request (rehearsal or not) they are in Proceso → Medición.

Rehearsals can also arrive as files: every `.json` dropped in
`data/pending-rehearsals/` (`{"text": "…", "agent": "…", "priority": "normal"}`)
runs as a rehearsal, and its receipt is left in `pending-rehearsals/taken/`.
