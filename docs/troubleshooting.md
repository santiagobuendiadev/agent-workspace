# If something does not work

Always first: `npm run doctor`. It checks Node, the office's AI, your team, the
theme, the folders and the port, and says how to fix each thing.

The messages are in Spanish, as they appear on screen.

| What you see | What is going on | What to do |
|---|---|---|
| «Falta el enlace de acceso» | You opened the address without the token | `npm run link` shows you the link again |
| «El puerto 4700 ya está en uso» | The office is already running in another terminal, or another app uses that port | Use the one already open, or `PORT=4701 npm start` |
| «Hay otra oficina abierta desde esta carpeta» | A 0.2 office is still open while the new version starts | `oficina detener` (or `office stop`) and open it again: on start your folders move to the new names |
| It starts «en modo simulado» without asking | You have no team of your own and the example one is used | `npm run setup`, or `npm start -- --real` to use the example with the AI |
| «No se encontró el comando claude» | Claude Code is not installed or not on the PATH | Install it, open `claude` once and sign in |
| «No se encontró el comando codex» (or `gemini`, `agy`) | The AI chosen in `engine.type` is not installed | `npm run doctor` says how to install it; or go back to Claude Code with `"engine": { "type": "claude-code" }` |
| «Falta la llave de …» | With a cloud API, the variable with the key is not in the terminal that opened the office | `export OPENAI_API_KEY=…` (or the one it names) and `office restart` |
| «Se llegó al tope de gasto de hoy» | What was billed to your API key reached the daily cap | Wait until tomorrow or raise it in Configuración → Oficina |
| «No responde http://127.0.0.1:11434/v1» | Ollama (or LM Studio) is not open | Open it and load the model in `engine.model` |
| An agent fails with «No existe la carpeta de trabajo» | Its project folder was moved or deleted | Fix it in its profile (Configuración → Equipo) or in `team/team.json` |
| An agent says it has no permission | What it tried is not in its template, or it is a protected file | Look at the notice in the request: it says what was denied. Change its template if it really needs it |
| The screen asks for a restart | The code changed or you edited `team/team.json` by hand | `office restart` (waits for those working to finish) and reload the page. What you change from Configuración does not ask for a restart |
| Usage is billed apart from your plan | There is an `ANTHROPIC_API_KEY` in the environment | Remove it and sign in with `/login` in `claude` |
| An agent with Chrome stops | A sign-in, a CAPTCHA or a missing permission in the extension showed up | Solve it in Chrome and ask for the work again |
| «Aviso: no se movió …» when starting after updating | A folder already existed under its new name, so the old one was left in place | Compare both folders, keep what you need in the new one and remove the old one |

If none of this helps, run `node server/index.mjs --check` (it opens a short
Claude Code session to see which tools it has) and look at the terminal where
the office runs (or `office log`): the errors are there.
