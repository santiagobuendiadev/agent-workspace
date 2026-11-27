# Changes

## 0.3.0

- The code is now in English: folders, file names, variables, data fields,
  comments, tests and documentation. What people read (the interface, the
  terminal messages and the agents' prompts) stays in Spanish. The main README
  is in English; [README.es.md](README.es.md) is the Spanish one.
- New names: `server/`, `tests/`, `themes/`, `team/team.json`,
  `data/state.json`, `workspaces/deliveries/`… An installation from 0.2 is
  converted on the first start (`equipo/` → `team/`, `datos/` → `data/`,
  `espacios/` → `workspaces/`, and the team file and the saved state get the
  English fields), never overwriting and keeping a copy of the old team file
  in `team/versions/`. It does not move anything while a 0.2 office is still
  running from the same folder.
- The command is `office` (`office restart`, `office stop`…) and is also
  installed as `oficina`. The Spanish subcommands, `npm run` scripts, flags
  (`--ya`, `--simulado`, `--sobre`…) and environment variables (`PUERTO`,
  `DATOS`…) keep working. Restarting from the new version also waits for the
  agents of a 0.2 office that is still running.
- Agents now write their blocks as ```` ```delegate ````, ```` ```question ````
  and ```` ```return ```` with English keys; the Spanish ones from 0.2 are still
  read. Themes made for 0.2 (`tema.json`) still load.
- Fixed: when the consolidation of a request failed (for example, an
  authentication error), the office opened a new consolidation every second
  without end. Now the request fails once, with the reason.

## 0.2.0

- The office works with other AIs besides Claude Code: Codex CLI, Gemini CLI,
  Antigravity CLI or any OpenAI-compatible API (OpenAI, OpenRouter, DeepSeek,
  Ollama, LM Studio). One for the whole office, in `engine.type`.
- `npm run doctor` shows which AI is on the computer, its version and the
  account it works with, and how to install the missing ones. `npm run init`
  suggests the first installed one.
- With another AI, the agent's skill is written into its instructions and the
  prompt does not name tools that do not exist. The preflight check says which
  permissions change.
- Guide: [docs/engines.md](docs/engines.md).
- `npm run setup` (or `office setup`): an assistant that chooses the AI,
  installs it and opens its sign-in if needed (asking before each step), builds
  the team or changes its AI, installs the `office` command and opens the
  office. `npm start` offers it the first time.
- Codex, Gemini, Antigravity and the API are marked «in trial»; when one is
  chosen, the assistant says what changes in the permissions and asks to
  confirm.
- Daily spending cap on what is billed to an API key (US$ 5 or one million
  tokens by default), with a notice from 80 % and a brake at 100 %. Changed in
  Configuración → Oficina.
- `office update`: pulls the new version, runs the tests, goes back if they
  fail and restarts without cutting anyone off. `office uninstall` removes the
  command.
- Node 20.3 or newer, checked at start. macOS and Linux; on Windows, WSL.

## 0.1.0

First public version.

- Isometric office with Claude Code agents that dispatch and consolidate the
  work, talk, ask with options and accept rounds of changes.
- Team editable from the interface, with permissions by template and a preview
  of the appearance; changes applied live.
- Four themes with their own scenery (walls, floors, furniture, decoration and
  outside): Office, Hero headquarters, Magic academy and Orbital station.
- Settings on the top bar, with the office's details, the theme (with
  thumbnails and a preview before saving) and the team.
- Guided start: simulated mode without a team, `npm run init`,
  `npm run doctor`, `npm run link` and a welcome tour.
- Security: local only, private link, read fence, closed secrets, read-only
  folders, a warning against malicious texts and a log of what Claude Code
  denies.
- Rehearsals (real work in read-only mode) and metrics of times and usage.
- Scheduler of scheduled tasks, orders to the office and history.
