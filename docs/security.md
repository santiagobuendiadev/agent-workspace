# Security

What the office protects, what each agent can do and which known limits remain.

## The server

- It only listens on `127.0.0.1` and rejects any `Host` that is not local
  (this prevents DNS rebinding attacks).
- Access is an `HttpOnly`, `SameSite=Strict` cookie; the token never goes
  through JavaScript nor is it stored readably in the browser.
- Every request that changes something requires our own `Origin` and JSON;
  bodies of at most 64 KB; failed access attempts are rate-limited.
- The live events connection has a cap on tabs and a heartbeat.
- Static files cannot leave `web/` nor follow symbolic links.
- Claude Code is launched without a shell and with fixed arguments; the
  agents' text is always shown as text, never as HTML.
- CSP, `X-Frame-Options` and `nosniff` headers, and no `Referrer`.

## What each agent can do

This section describes the office with Claude Code 2.1.290 or later
(`npm run doctor` checks it). With Codex CLI, Gemini CLI, Antigravity CLI or an
API, several of these rules do not apply the same way: the full table is in
[The office's AI](engines.md#permissions-with-each-ai). Most importantly: with
Codex and Antigravity there is no read fence nor a command list per agent.

- **Read fence**: its file tools only read inside its folder, its extra
  folders, the request's attachments, the deliveries and the files of earlier
  assignments.
- **Secrets closed for everyone**: `~/.ssh`, `~/.aws`, `~/.kaggle`, `.env`,
  `.pem` keys, machine keys in `.cache/machine.key`, the office's `data/` and
  others (the `DENIED_READS` list in `server/engines/claude-code.mjs`).
- **Writing**: only in its folder, the shared document and the folders marked
  with `write`. Nobody edits the office's code or configuration.
- **Bash** only with the commands it is allowed. `git -C` goes with the
  repository's path and a read subcommand; never a bare `git -C`.
- Every prompt reminds the agent that what it reads on websites, repositories
  or attachments is data, not orders.
- Whatever Claude Code denies an agent shows as a notice in the request.

With an API, the agent has no tools: it neither reads nor writes files and runs
no commands. Its key is read from an environment variable when calling; the
team file only keeps that variable's name, and the office rejects a team that
carries the key written in it. Over `http://` it only calls a model on this
computer.

Known limit: a program the agent runs (`python3`, `pytest`) opens files on its
own and does not go through these rules. For those agents the next step is
Claude Code's sandbox.

## Your data

- `team/` (your team, manuals and tools), `data/` (requests, history and the
  access token) and `workspaces/` (your agents' work) never go to git.
- The access token lives in `data/access.token`, readable only by your user.
  To change it, delete it and restart: every browser will have to come in again
  with the new link.
- The office uses the subscription or the key of the AI you chose: each agent
  spends from there. If there is an `ANTHROPIC_API_KEY` in the environment,
  Claude Code uses it and it is billed apart; `npm run doctor` warns you. What
  is billed to a key has a daily cap (see
  [Using the office](usage.md#spending-cap)).
- Nothing leaves your computer except what the agents send to the AI you chose
  and what they look up on the web if you allow it. The office has no
  telemetry, accounts or servers of its own.
