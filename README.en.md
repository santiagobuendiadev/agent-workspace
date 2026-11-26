# Agent Workspace

An isometric office where your AI agents work in plain sight. You hand
a request to the coordinator, it splits the work across the team in as few
steps as possible, and the scene shows who is doing what, how work moves
between them and what each one delivers. You talk to agents like in a chat,
they ask when something is missing, and you approve or request changes in the
same place.

It runs on your computer with no packages to install (Node and a plain web
page) and uses your own subscription: Claude Code, Codex CLI, Gemini CLI,
Antigravity CLI or any OpenAI-compatible API (including local models through
Ollama or LM Studio). The interface is in Spanish.

![The office with a request in progress](docs/img/oficina.webp)

## Get started

```bash
git clone <this repository> agent-workspace
cd agent-workspace
npm start
```

On the first run it asks whether to set up your office now or look at the
practice one first. Setup is a four-step assistant: it finds the AI tools on
your computer (Claude Code, Codex, Gemini, Antigravity, Ollama, LM Studio or an
API key) and lets you pick one; installs it and opens its sign-in if needed,
showing each command and asking first; builds your team; and installs the
`oficina` command, checks everything and opens the office. It never asks for a
key: it tells you where to get one and how to set it in your shell. Run it again
any time with `npm run configurar`.

In the practice office agents work without calling any AI and a five-step tour
walks you through the screen.

To run it in the background from any folder, install the `oficina` command once
(`npm run instalar`): then `oficina` opens it, `oficina reiniciar` restarts it
without interrupting agents at work, and `oficina detener` stops it.

From **Configuración** (top bar, next to Oficina/Texto) you can change the
office details, add, edit or remove agents, and pick one of four themes, each
with its own scenery (an office, a hero base, a magic academy and an orbital
station). Changes apply right away.

## Requirements

- macOS or Linux. On Windows, inside [WSL](https://learn.microsoft.com/windows/wsl/install).
- Node 20.3 or newer.
- For real agents, one AI for the whole office: [Claude Code](https://claude.com/claude-code)
  2.1.290 or newer (the default, and the one with the tightest permissions),
  Codex CLI, Gemini CLI, Antigravity CLI or an OpenAI-compatible API. Setup,
  choice and differences in [docs/motores.md](docs/motores.md) (Spanish).
- Optional: the Claude in Chrome extension, for agents that use your browser
  (Claude Code only).

## Security in short

- Listens only on your machine (`127.0.0.1`) and opens with a private link.
- Each agent gets a permission template: read only, writes in its folder,
  researches the web, or uses your Chrome.
- No agent reads outside its folders or opens keys, credentials or `.env`
  files, and none can change the office's code or configuration. Claude Code
  enforces all of this; other AI tools enforce less, and `npm run doctor` says
  what changes.
- Your team (`equipo/`) and data (`datos/`) stay out of git.
- **Privacy:** nothing leaves your computer except what agents send to the AI
  you chose, and what they look up on the web if you allow it. No telemetry, no
  accounts, no Agent Workspace servers.
- **Spending:** usage billed to an API key has a daily cap (US$ 5, or one million
  tokens when the AI does not report cost). When it is reached, running work
  finishes and new work waits until tomorrow. Change it in Configuración →
  Oficina; usage on your Claude or ChatGPT plan does not count.
- Update with `oficina actualizar` (runs the tests and rolls back if they fail);
  remove the command with `oficina desinstalar`.

Details (in Spanish) in [docs/](docs/).

MIT license. Security reports: see [SECURITY.md](SECURITY.md).
