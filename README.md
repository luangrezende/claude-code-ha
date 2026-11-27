# claude-code-ha

Show what your local [Claude Code](https://claude.com/claude-code) sessions are doing, and whether Anthropic is
having an incident, on a Home Assistant dashboard (a wall tablet, an Echo Show, any browser).

A small Node.js collector runs in the background on each PC, reads Claude Code's local session files, and posts a
summary to a Home Assistant webhook on your LAN. Home Assistant turns it into `sensor.claude_code_<label>`.

![The bundled page on a 1024x600 screen: clock, a session waiting for you, today's totals, and the live sessions of two machines](docs/screenshot.png)

*Sample data from two machines.*

## What it shows

- **Now**: each open session with project folder, title, model, context size and a live state
  (thinking, running command, editing file, waiting for you, waiting for approval, idle...).
- **Waiting for you**: how many sessions finished a turn or asked something, and the oldest one.
- **Today**: sessions, replies and output tokens since midnight.
- **Anthropic status**: only when `claude.ai`, the API or Claude Code has an incident or is degraded.
- **Several PCs**: each machine reports on its own webhook; the page merges them and labels sessions by machine.

It does not show plan usage limits or costs.

## Privacy

- Everything stays on your machine except two things: a POST to **your** Home Assistant webhook (LAN) and a GET to
  the public page `https://status.claude.com/api/v2/summary.json`.
- It does **not** read or use Claude credentials, tokens or accounts, and calls no authenticated Anthropic API.
- It reads only Claude Code's local transcript files and session registry under `~/.claude`, and keeps aggregates:
  project folder name, session title, model, context size, state, per-day counters. Prompt text, replies, file
  contents and command arguments are never stored or sent.
- The webhook id works like a password for your sensor: keep it out of git and use `local_only: true`.

## Requirements

- Node.js 20 or newer. No npm dependencies.
- Home Assistant with webhooks reachable from the PC.
- Windows for the installer (`install-task.ps1`). The collector itself (`node src/collector.mjs`) has no
  Windows-only dependency besides an optional process start-time check, so it should run on macOS and Linux too,
  but it has only been used on Windows so far.

## Home Assistant setup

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
     dashboard from [`ha/dashboard.yaml`](ha/dashboard.yaml). It opens at `/local/claude-code.html` and is made
     for 960x480. The page uses your browser's time zone; some kiosk browsers run in UTC, so append
     `?tz=Area/City` to the URL.
   - **Plain card**: paste [`ha/lovelace-card.yaml`](ha/lovelace-card.yaml), a markdown card that needs no files.

### Sensor attributes

State: number of sessions working now. Attributes:

| Attribute | Content |
| --- | --- |
| `machine` | Label of the reporting machine |
| `version` | Collector version |
| `sessions` | Up to 8 of `{ project, title, model, state, text, ctx, last }`; `state` is `working`, `waiting` or `idle` |
| `today` | `{ sessions, messages, outputTokens, day }` |
| `status` | `{ level: ok / partial / major, incidents: [{ name, state }], degraded: [{ name, status }] }` |
| `sent_at` | When the collector last posted; the page treats more than 3 min as "collector stopped" |

## Install the collector (Windows)

In an elevated PowerShell, from the repository folder:

```powershell
.\scripts\install-task.ps1 -HaUrl 'http://homeassistant.local:8123' -WebhookId '<webhook-id>' -Label 'main'
```

This writes `%LOCALAPPDATA%\claude-code-ha\config.json`, sends one test report, and registers a Scheduled Task
(`ClaudeCodeHA`) that starts at boot, runs without a window and is restarted if it dies. Run the script again to
change settings. Remove the task with `.\scripts\uninstall-task.ps1`. Logs are in
`%LOCALAPPDATA%\claude-code-ha\collector.log`.

To run it by hand: `node src/collector.mjs` (keeps running) or `node src/collector.mjs --once` (one report, exit
code 0 when Home Assistant accepted it).

### Configuration

Environment variables override `config.json`, which overrides defaults.

| Setting | Environment variable | `config.json` key | Default |
| --- | --- | --- | --- |
| Home Assistant URL | `CLAUDE_CODE_HA_URL` | `haUrl` | `http://homeassistant.local:8123` |
| Webhook id | `CLAUDE_CODE_HA_WEBHOOK_ID` | `webhookId` | required |
| Machine label | `CLAUDE_CODE_HA_LABEL` | `label` | host name |
| Data folder | `CLAUDE_CODE_HA_HOME` | n/a | `%LOCALAPPDATA%\claude-code-ha` (or `~/.claude-code-ha`) |
| Claude Code folder | `CLAUDE_CONFIG_DIR` | n/a | `~/.claude` |

## Updating

`git pull` in the repository folder; the task picks up the new code on its next restart (or run
`Stop-ScheduledTask ClaudeCodeHA; Start-ScheduledTask ClaudeCodeHA`). There is no self-updater.

## Development

```
node --test
```

Runs on Node 20 and 22 (see `.github/workflows/ci.yml`). `run.cmd` runs the tests and prints the install command.

## Limitations

- "Waiting for approval" is inferred: Claude Code's transcript has no such marker, so a quick tool without a result
  after 30 s is reported that way.
- Session state comes from Claude Code's undocumented local file formats, which can change between versions.
- This is an unofficial community project, not affiliated with Anthropic.

## License

MIT
