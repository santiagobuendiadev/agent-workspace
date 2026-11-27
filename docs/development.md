# Development

How the code is organized and how it is tested.

## Structure

```
team/                         YOUR team: team.json, manuals, tools and your own tests (not versioned)
config/example-team.json      example team, used when you have no team/
themes/<id>/theme.json        how the office looks and talks (themes/office is the base)
server/index.mjs              start
server/http.mjs               web server, live events and security
server/orchestrator.mjs       tasks, priority queues, delegation, chains and consolidation
server/prompts.mjs            what each agent receives and reading of the delegate block
server/config.mjs             loads and validates the team file
server/team.mjs               team editor (create, change and remove agents)
server/themes.mjs             loads and validates the themes
server/scheduler.mjs          scheduled tasks, notices and alerts
server/cron.mjs               cron schedules
server/rehearsal.mjs          rehearsals and metrics
server/engines/               Claude Code, Codex, Gemini, Antigravity, API and simulated
server/legacy.mjs             reads files written by 0.2 (Spanish names)
server/migrate.mjs            moves a 0.2 installation to the new names on start
server/compat.mjs             old command, flag and environment variable names
scripts/                      office command, setup, init, doctor, link, export and the test runner
web/                          interface (own isometric scene, panels)
web/office/scene.mjs          floor plan: departments, offices, kitchen, rest areas…
web/office/pathfinding.mjs    paths (A*) so the agents avoid walls and furniture
tests/                        automatic tests (npm test)
data/                         task state, history and access token (not versioned)
workspaces/                   the agents' work: deliveries, attachments, rehearsals (not versioned)
docs/                         this documentation
```

The code, file names and data fields are in English. What people read (the
interface, the messages in the terminal and what the agents are told) is in
Spanish.

## Tests

```bash
npm test
```

They cover delegation with dependencies, chained failures, retries,
cancellations, priority queues, chain tasks on a document, cron schedules, the
scheduler (reminders, website checks, commands and alerts), recovery after a
restart, reading the output of each engine (with fake programs), the server's
security rules, the export and the migration from 0.2.

## Publishing a copy

```bash
npm run export -- ~/agent-workspace-public --author "Your Name <email>"
```

It copies only what is public (never `team/`, `data/` or `workspaces/`), looks
for tokens, keys, paths on your computer and the names of your team (plus
whatever you put in `team/private.txt`, one word or phrase per line), runs the
tests in the copy, adds GitHub's automatic tests
(`scripts/ci/tests.yml` → `.github/workflows/`) and makes the first commit in
the name of `--author` (without it, with your global git identity, which
becomes public). It uploads nothing: review it and push it yourself.

For the following versions, over the copy you already published:

```bash
npm run export -- ~/agent-workspace-public --onto --message "What changed"
```

It replaces its files with the current ones, runs the same checks and adds one
more commit (with the same author), without rewriting history: so whoever
cloned it keeps updating with `office update`. Then push it with «Push origin»
in GitHub Desktop or `git push`.
