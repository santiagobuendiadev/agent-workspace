# Security

Agent Workspace puts AI agents to work on your computer, so security is part of
the design. The details of what it protects and what it does not are in
[docs/security.md](docs/security.md).

## What an agent can and cannot do

- It only uses the tools of its permission template (read only, writes in its
  folder, researches on the web, uses your Chrome) or the ones you gave it by
  hand.
- Its file tools do not read outside its folders, and nobody opens keys,
  credentials or `.env` files.
- It cannot change the office's code or configuration.
- It treats what it reads on websites, repositories or attachments as data, not
  orders, and whatever the AI denies it is logged in the request.
- Claude Code enforces all of this. With Codex, Gemini, Antigravity or an API
  there are differences (with Codex, for example, there is no read fence):
  they are in [docs/engines.md](docs/engines.md#permissions-with-each-ai) and
  `npm run doctor` points them out.

## Known limits

- A program the agent runs (`python3` or your project's tests, for example)
  opens files on its own and does not go through those rules. Give that kind of
  permission only to whoever really needs it.
- An agent with «Usa tu Chrome» acts with your sign-ins: limit in the extension
  the sites it can open.
- The office uses the subscription or the key of the AI you chose; each agent
  spends from there. What is billed to a key has a daily cap (US$ 5 by
  default), which you change in Configuración → Oficina.

## Reporting a flaw

If you find a way for an agent to get around its permissions, to get into the
office without the link or to take out data it should not, do not open a
public issue. Send a private security advisory on GitHub (Security tab →
Report a vulnerability) or an email to santiagobuendiadev@gmail.com, with the
steps to reproduce it. We answer as soon as we can and credit you in the
release notes if you wish.
