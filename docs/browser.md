# Agents that use your Chrome

An agent with `"browser": true` starts its session with `--chrome` and uses your
Chrome, with your sign-ins, through the Claude in Chrome extension. In the
editor it is the «Usa tu Chrome» template. You need Chrome open with the
extension signed in to the same claude.ai account as Claude Code and, in the
extension, permission only for the sites that agent must open. Also say in its
instructions which sites it may use. If a sign-in or a CAPTCHA shows up, the
agent stops and tells you. In a rehearsal it only opens and reads pages: it
does not click or type.

Only with Claude Code: the other AIs have no browser.
