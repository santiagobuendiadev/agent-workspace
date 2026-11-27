# The office's AI

Agents can work with five different AIs. One is chosen for the whole office:
every agent works with the same one.

| AI | From | What an agent can do | How it is paid |
|---|---|---|---|
| **Claude Code** (`claude-code`, the default) | Anthropic | Files, commands, web, skills, claude.ai connectors and your Chrome | Your claude.ai plan or an API key |
| **Codex CLI** (`codex`) | OpenAI | Files, commands and web search | Your ChatGPT plan or an API key |
| **Gemini CLI** (`gemini`) | Google | Files, commands and web search | A Google AI Studio key |
| **Antigravity CLI** (`antigravity`) | Google | Files and commands | Your Google account |
| **OpenAI-compatible API** (`api`) | OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio… | Text only: it neither reads nor writes files | Per use, or free with a model on your computer |

Claude Code does the most and guards the permissions best (see
[Permissions with each AI](#permissions-with-each-ai)). The others are **in
trial**: their engines were tested with programs that imitate their output, not
with every real version. Before handing them real work, run a rehearsal
([rehearsals.md](rehearsals.md)); if something fails, report it in the
repository. They are useful if you already pay for another subscription, if
your team uses another AI or if you want a model that runs on your computer.

## The shortest way

```bash
npm run setup
```

It finds the AIs on your computer, lets you choose one, installs it if missing,
opens its sign-in, builds your team (or, if you already have one, only changes
its AI and keeps a copy of the previous one) and opens the office. Before
installing or opening anything it shows the command and asks; it never asks
for or stores keys. The first time you run `npm start` without a team, it
offers it. What follows is the same, step by step and by hand.

## 1. See which AI you have

```bash
npm run doctor
```

At the end it lists the AIs it found on this computer, with their version and
the account each one works with:

```
  IA en este computador (› la de la oficina, ✓ instalada, · no está):
  › Claude Code (Anthropic): 2.1.332 (Claude Code), si no has entrado, abre «claude» y usa /login
  ✓ Codex CLI (OpenAI) [en prueba]: codex-cli 0.60.0, con tu cuenta de ChatGPT
  · Gemini CLI (Google) [en prueba]: no está. Instálalo con: npm install -g @google/gemini-cli
  · Antigravity CLI (Google) [en prueba]: no está. Instálalo con: curl -fsSL https://antigravity.google/cli/install.sh | bash
  ✓ API compatible con OpenAI [en prueba]: Ollama (llama3.2:3b)
```

For APIs it shows the open local models (Ollama, LM Studio) and the keys you
have defined, only by name: it never reads or shows a key.

## 2. Install and sign in

| AI | Install | Sign in |
|---|---|---|
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | Open `claude` and use `/login` |
| Codex CLI | `npm install -g @openai/codex` | `codex login` with your ChatGPT account, or `export CODEX_API_KEY=…` |
| Gemini CLI | `npm install -g @google/gemini-cli` | `export GEMINI_API_KEY=…` (key from [Google AI Studio](https://aistudio.google.com/apikey)) |
| Antigravity CLI | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | Open `agy` once and sign in |
| Ollama | [ollama.com](https://ollama.com), then `ollama pull llama3.2` | Not needed |
| LM Studio | [lmstudio.ai](https://lmstudio.ai), load a model and start the local server | Not needed |
| OpenAI, OpenRouter, DeepSeek | Nothing | `export OPENAI_API_KEY=…` (or `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`) |

Since June 2026, Google serves personal accounts (free, Google AI Pro and
Ultra) in Antigravity CLI. Gemini CLI keeps working with a paid Google AI
Studio key.

Keys go in the terminal where you open the office (or in your `~/.zshrc`),
never in the team file: the office rejects a team that carries one.

## 3. Choose it

When creating the team, `npm run init` shows the AIs it found and suggests the
first installed one. Without questions:

```bash
npm run init -- --engine codex
npm run init -- --engine api --provider ollama --model llama3.2
```

In a team you already have, change `engine` in `team/team.json` and restart the
office (`office restart`):

```json
"engine": { "type": "codex", "model": "gpt-5.1-codex" }
```

```json
"engine": { "type": "gemini", "model": "gemini-2.5-pro" }
```

```json
"engine": { "type": "api", "provider": "openrouter", "model": "deepseek/deepseek-chat" }
```

```json
"engine": { "type": "api", "url": "https://my-server.example.com/v1", "api_key_env": "MY_KEY", "model": "my-model" }
```

- `model` is optional for the terminal AIs (they use their own) and required
  with `api`. An agent can have its own model in its profile (**Configuración →
  Equipo**); Claude names (`sonnet`, `opus`…) are ignored with another AI.
- `binary` changes the command, if you installed it somewhere else.
- `max_minutes` applies to all of them. `max_turns`, `permission_mode` and
  `tools` without a template are only used by Claude Code.
- With `api`, `url` goes with `https://`; over `http://` only a model on this
  computer is allowed.

Then run `npm run doctor`: it says whether the chosen AI is installed, whether
you are signed in and what changes for your agents.

## Permissions with each AI

Agents have the same templates (read only, writes in its folder, researches on
the web, uses your Chrome). Each AI enforces them its own way:

| | Claude Code | Codex CLI | Gemini CLI | Antigravity CLI | API |
|---|---|---|---|---|---|
| Read only | Tool list | `read-only` sandbox | `default` mode: anything that asks for approval is rejected | `default` mode | No files |
| Writes only in its folders | Yes | Yes (`workspace-write` sandbox) | Yes (`auto_edit`, workspace folders) | Yes (automatic mode) | Does not write |
| Only the commands in its list | Yes | **No**: any command inside the sandbox | Yes (`--allowed-tools`) | **No**: whatever its automatic mode deems safe | Runs no commands |
| Read fence (does not read outside its folders) | Yes | **No** | For its file tools | No | — |
| Keys and `.env` closed | Yes (`DENIED_READS` list) | **No**: it is asked to in the prompt | Only with the fence | It is asked to in the prompt | — |
| Extra folders | Yes | Yes (the writable ones) | Yes | **No** | — |
| Skills | Skill tool | Written into its instructions | Written | Written | Written |
| Browser (your Chrome) | Yes | No | No | No | No |
| claude.ai connectors | Yes | No | No | No | No |

With Codex or Antigravity, keep keys and `.env` files outside the agents'
folders and use those AIs with folders you trust. `npm run doctor` and the
start remind you.

## What changes in the office

- At the top, next to «Conectado», you see which AI the office uses.
- Questions, rounds of changes and the stop order work the same: Codex, Gemini
  and Antigravity resume the session; with the API the office sends the
  assignment again with the answers.
- The cost only shows if the AI reports it (Claude Code and some APIs). Tokens
  are counted with all of them.
- With the API, the agent delivers everything in its answer and the office
  saves it in `workspaces/deliveries/`. If the assignment names a file, the
  agent says it could not read it.
