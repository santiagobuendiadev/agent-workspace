# Agent Workspace

An isometric office where your AI agents work in plain sight. You hand a
request to the coordinator, it splits the work across the team in as few steps
as possible, and the scene shows who is doing what, how work moves between
them and what each one delivers. You talk to the agents like in a chat, they
ask when something is missing, and you approve or ask for changes in the same
place.

It runs on your computer with no packages to install (Node and a web page
with no libraries) and uses your own subscription: Claude Code, Codex CLI,
Gemini CLI, Antigravity CLI or any OpenAI-compatible API (including local
models with Ollama or LM Studio). The interface and the agents speak Spanish.

![The office with a request in progress: Ana split the work and Bruno writes his delivery](docs/img/office.webp)

## Get started

```bash
git clone https://github.com/santiagobuendiadev/agent-workspace.git
cd agent-workspace
npm start
```

The first time, it asks whether to set up your office now or look at the
practice one first. Setup is a four-step assistant:

1. It finds which AI you have on your computer (Claude Code, Codex, Gemini,
   Antigravity, Ollama, LM Studio or an API key) and lets you choose one.
2. If it is not installed, it installs it; if you have not signed in, it opens
   the sign-in. Before each step it shows you the command and asks.
3. It builds your team of agents (minimal, content or software).
4. It installs the `office` command in your terminal, checks that everything is
   fine and opens the office in the browser.

It never asks for a key: if the AI needs one, it tells you where to get it and
how to set it in your terminal. To run the assistant again (to change the AI,
for example): `npm run setup` or `office setup`.

In the practice office the agents work without using any AI, and a five-step
tour shows you around the screen.

The assistant installs the `office` command, so you do not depend on an open
terminal. If you skipped it, install it like this:

```bash
npm run install-command
```

From then on, in any folder:

| Command | What it does |
|---|---|
| `office` | Opens it in the background (if it was not open) and opens the browser |
| `office restart` | Restarts it to pick up changes, without cutting anyone off: waits for those working to finish |
| `office stop` | Shuts it down (it also waits; with `--now`, it does not) |
| `office status` | Whether it is open and who is working |
| `office log` | The last lines it wrote, to look at an error |
| `office setup` | The assistant: changes the AI or builds your team |
| `office update` | Pulls the new version, runs the tests (if they fail, goes back to the previous one) and restarts it without cutting anyone off |
| `office uninstall` | Removes the `office` command; your team and your data stay in the folder |

The command is also installed as `oficina`, with the Spanish subcommands
(`oficina reiniciar`, `oficina detener`, `oficina estado`…), and the `npm run`
scripts keep their Spanish names too (`npm run configurar`, `npm run enlace`…).

In **Configuración** (top bar, next to Oficina/Texto) you change the office's
details, add, edit or remove agents and choose among four themes, each with its
own scenery: an office, a hero base, a magic academy and an orbital station.
Changes apply right away.

![The four themes](docs/img/themes.webp)

| Command | What for |
|---|---|
| `npm start` | Opens the office in this terminal (simulated if you have no team yet; `npm start -- --real` to force the AI) |
| `npm run install-command` | Makes the `office` command available in any terminal |
| `npm run simulated` | Opens the practice office, using no AI |
| `npm run setup` | The assistant: chooses and installs the AI, signs in with your account and builds your team |
| `npm run init` | Only creates the team, with no questions if you give it options (`--team`, `--engine`…) |
| `npm run doctor` | Checks that everything is ready and which AI is on this computer |
| `npm run link` | Shows the office's private link again |
| `npm test` | Automatic tests |

## What you need

- macOS or Linux. On Windows, inside [WSL](https://learn.microsoft.com/windows/wsl/install).
- Node 20.3 or newer.
- For real agents, one AI for the whole office:
  [Claude Code](https://claude.com/claude-code) 2.1.290 or newer (the default
  and the one that allows the most), Codex CLI, Gemini CLI, Antigravity CLI or
  an OpenAI-compatible API. How to install them, choose one and what changes, in
  [docs/engines.md](docs/engines.md). Each agent uses your plan or your key.
- Optional: the Claude in Chrome extension, for agents that use your browser
  (Claude Code only).

## Security in short

- It only listens on your computer (`127.0.0.1`) and opens with a private link.
- Each agent works with permissions by template: read only, writes in its
  folder, researches on the web or uses your Chrome.
- No agent reads outside its folders or opens keys, credentials or `.env`
  files, and none can change the office's code or configuration. Claude Code
  enforces all of this; with another AI there are differences, which
  `npm run doctor` points out ([details](docs/engines.md#permissions-with-each-ai)).
- Your team (`team/`), your data (`data/`) and your agents' work
  (`workspaces/`) never go to git.
- **Privacy:** nothing leaves your computer except what the agents send to the
  AI you chose, and what they look up on the web if you allow it. No telemetry,
  no accounts and no Agent Workspace servers.
- **Spending:** what is billed to an API key has a daily cap (US$ 5, or one
  million tokens if the AI does not report the cost). When it is reached,
  whatever is working finishes and anything new waits until tomorrow. It is
  changed in Configuración → Oficina; what your Claude or ChatGPT plan uses
  does not count.

Details and known limits in [docs/security.md](docs/security.md).

## Updating from 0.2

Version 0.3 moved the code, folders and files to English names. Your
installation is converted on the first start: `equipo/` becomes `team/`,
`datos/` becomes `data/`, `espacios/` becomes `workspaces/`, and the team file
and the saved state get the new field names. A copy of your old team file is
kept in `team/versions/`. The Spanish commands, flags and environment variables
keep working. If you update with `oficina actualizar` from 0.2, open the office
again with `oficina` afterwards.

## More

- [Using the office](docs/usage.md): requests, conversation, orders, scheduler and history.
- [The office's AI](docs/engines.md): Claude Code, Codex, Gemini, Antigravity or an API; how to see which ones you have and choose.
- [Your team of agents](docs/team.md): permissions, folders, skills and how work is dispatched.
- [Rehearsals and metrics](docs/rehearsals.md): test without producing anything and measure times and usage.
- [Agents that use your Chrome](docs/browser.md)
- [Themes](docs/themes.md): how the office looks and talks.
- [If something does not work](docs/troubleshooting.md)
- [Development](docs/development.md): code structure and tests.
- [Security and how to report a flaw](SECURITY.md) · [How to contribute](CONTRIBUTING.md) · [Changes](CHANGELOG.md)

MIT license.

En español: [README.es.md](README.es.md).
