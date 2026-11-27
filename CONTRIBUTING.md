# How to contribute

Thanks for wanting to help! Before you start:

1. `npm test` must pass (there are no dependencies to install).
2. Try your change in simulated mode (`npm run simulated`) and, if it touches
   the real agents, with a rehearsal.
3. One change per pull request, with a short description of what and why.

## What helps the most

- **New themes** in `themes/<id>/theme.json` (format in
  [docs/themes.md](docs/themes.md)).
- Translations of the interface and the documentation.
- Team templates for `npm run init` in `scripts/init.mjs`.
- Tests for cases that are not covered today.

## Rules for themes

- No characters, names, logos, uniforms or recognizable settings from
  franchises or brands (films, series, comics, video games, companies). Themes
  are by genre: a hero base, a magic academy, a space station, with what is
  their own. A test checks the most common names, but the responsibility lies
  with whoever contributes.
- Colors with enough contrast to read the labels by day and by night.
- The theme only changes looks and words; never permissions or process.

## Rules for the code

- No new dependencies: plain Node and a web page with no libraries.
- Code, file names, data fields and comments in English. Text for people (the
  interface, terminal messages and the agents' prompts) in clear Spanish, like
  the rest of the interface.
- Whatever changes permissions, paths or what an agent sees needs its test in
  `tests/`. If it is a security matter, read [SECURITY.md](SECURITY.md) first.

## Your team is not uploaded

`team/`, `data/` and `workspaces/` are in `.gitignore`: your agents, manuals,
tools, requests and their work live there. Do not include them in a pull
request.
