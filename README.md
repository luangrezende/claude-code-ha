# claude-code-ha

[![CI](https://github.com/luangrezende/claude-code-ha/actions/workflows/ci.yml/badge.svg)](https://github.com/luangrezende/claude-code-ha/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

See which [Claude Code](https://claude.com/claude-code) session is waiting for you, on every PC, from a
[Home Assistant](https://www.home-assistant.io) screen on the wall.

A small Node.js collector runs in the background on each PC, reads Claude Code's local session files, and posts a
summary to a Home Assistant webhook on your LAN. Home Assistant turns it into `sensor.claude_code_<label>`, and a
bundled page shows it on a wall tablet, an Echo Show or any browser.

![The bundled page at 960x480: clock, Anthropic status and machines on top; sessions waiting for you, today's totals with output tokens per hour, the current session's model and effort in large type, and the other live sessions of two machines](docs/screenshot.png)

*Sample data from two machines.*

**Status:** early beta (0.3.0, December 2026), actively maintained. I use it every day on Windows; the tests also
pass on Ubuntu in CI. Bug reports and ideas go in [issues](https://github.com/luangrezende/claude-code-ha/issues).

**You need:** Home Assistant on your LAN and Node.js 20+ on each PC. The one-command installer is for Windows.
Setup is clone, add the webhook sensor, run the installer: see [Quick start](#quick-start).

## Why not ccusage or Claude Code's own notifications?

[ccusage](https://github.com/ryoppippi/ccusage) reports cost and tokens, and Claude Code's terminal notifications
work while you sit at that machine. This is for the other case: live state of several sessions on one or more PCs,
seen from across the room, and it never reads your Claude login.

## What it shows

- **Now**: the most recent session on top, with its model in large type, the reasoning effort (low to max, with a
  five-step meter) and context size; below it, the other open sessions with project folder, model, effort and a
  live state (thinking, running command, editing file, question for you, waiting for approval, idle...). Context
  bars turn amber from 200k and red from 500k tokens. The header counts sessions working and waiting.
- **Waiting for you**: how many sessions finished a turn or asked something, and the oldest one.
- **Today**: sessions, replies and output tokens since midnight, plus a bar per hour of output tokens.
- **Anthropic status**: only when `claude.ai`, the API or Claude Code has an incident or is degraded.
- **Several PCs**: each machine posts to its own webhook; the page merges them, labels each session and shows
  which machines are reporting.

The page is dark, and colour always means something: one colour per model family (Opus violet, Sonnet blue, Haiku
teal, Fable coral), green for working, amber for waiting and red for alerts. It reloads itself within a minute when
you copy a new version to `<config>/www/`, which matters on kiosk browsers that keep the same tab open for days.

## What it does not do

- Show plan usage limits or costs.
- Install itself on macOS or Linux: the collector runs there (tests pass on Ubuntu), but you start
  `node src/collector.mjs` yourself.
- Stay stable by contract: it reads Claude Code's undocumented local files, which can change between versions.

Not affiliated with Anthropic.

## Quick start

No npm dependencies. Home Assistant's webhooks must be reachable from the PC.

```powershell
git clone https://github.com/luangrezende/claude-code-ha
cd claude-code-ha
```

### Home Assistant setup

1. Generate a webhook id per machine, for example `node -e "console.log(crypto.randomUUID())"`, and add it to
   `secrets.yaml`:
   ```yaml
   claude_code_webhook_main: 3f0c0b0e-0000-0000-0000-000000000000
   ```
2. Merge [`ha/configuration.yaml`](ha/configuration.yaml) into your `configuration.yaml`. It defines a
   trigger-based template sensor fed by the webhook, and excludes it from the recorder. For a second PC copy the
   block with another webhook secret, name and `unique_id` (`claude_code_laptop`...). Entity ids must start with
   `sensor.claude_code`.
3. Restart Home Assistant (or reload template entities).
4. Pick a display:
   - **Bundled page**: copy `ha/www/claude-code.html` and `ha/www/claude-code.js` to `<config>/www/`, then add the
     dashboard from [`ha/dashboard.yaml`](ha/dashboard.yaml). It opens at `/local/claude-code.html`, is laid out
     for 960x480 and scales with the screen width. The page uses your browser's time zone; some kiosk browsers run
     in UTC, so append `?tz=Area/City` to the URL.
   - **Plain card**: paste [`ha/lovelace-card.yaml`](ha/lovelace-card.yaml), a markdown card that needs no files.

### Collector (Windows)

In an elevated PowerShell, from the repository folder:

```powershell
.\scripts\install-task.ps1 -HaUrl 'http://homeassistant.local:8123' -WebhookId '<webhook-id>' -Label 'main'
```

This writes `%LOCALAPPDATA%\claude-code-ha\config.json`, sends one test report, and registers a Scheduled Task
(`ClaudeCodeHA`) that starts at boot, runs without a window and is started again if it dies. Run the script again
to change settings. Remove the task with `.\scripts\uninstall-task.ps1`. Logs are in
`%LOCALAPPDATA%\claude-code-ha\collector.log`.

To run it by hand: `node src/collector.mjs` (keeps running) or `node src/collector.mjs --once` (one report, exit
code 0 when Home Assistant accepted it).

Environment variables, `config.json` keys and the sensor attributes for building your own card:
[docs/reference.md](docs/reference.md).

## Privacy

Only two things leave your machine: a POST to **your** Home Assistant webhook (LAN) and a GET to the public page
`https://status.claude.com/api/v2/summary.json`. It reads Claude Code's local files under `~/.claude` and keeps
aggregates only (project folder, session title, model, context size, state, daily counters); prompts, replies, file
contents and command arguments are never stored or sent. No Claude credentials are read.

The webhook id works like a password for your sensor: keep it out of git and keep `local_only: true`.

## Updating

`git pull` in the repository folder; the task picks up the new code on its next restart (or run
`Stop-ScheduledTask ClaudeCodeHA; Start-ScheduledTask ClaudeCodeHA`). There is no self-updater for the collector.

For the page, copy `ha/www/claude-code.html` and `ha/www/claude-code.js` to `<config>/www/` again; open screens
pick them up within a minute. The per-hour chart needs collector 0.2.0 or later and the effort needs 0.3.0 or later; with an older collector they
are simply not drawn.

## Development

```
node --test
```

CI runs the tests on Windows and Ubuntu with Node 20 and 22. `run.cmd` runs the tests and prints the install
command.

## License

[MIT](LICENSE).
