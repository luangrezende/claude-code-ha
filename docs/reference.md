# Reference

Configuration and sensor format for [claude-code-ha](../README.md).

## Configuration

Environment variables override `config.json`, which overrides defaults. `install-task.ps1` writes `config.json`
for you.

| Setting | Environment variable | `config.json` key | Default |
| --- | --- | --- | --- |
| Home Assistant URL | `CLAUDE_CODE_HA_URL` | `haUrl` | `http://homeassistant.local:8123` |
| Webhook id | `CLAUDE_CODE_HA_WEBHOOK_ID` | `webhookId` | required |
| Machine label | `CLAUDE_CODE_HA_LABEL` | `label` | host name |
| Data folder | `CLAUDE_CODE_HA_HOME` | n/a | `%LOCALAPPDATA%\claude-code-ha` (or `~/.claude-code-ha`) |
| Claude Code folder | `CLAUDE_CONFIG_DIR` | n/a | `~/.claude` |

`config.json` lives in the data folder. Without a webhook id the collector exits with code 2.

## Sensor

State: number of sessions working now. Attributes:

| Attribute | Content |
| --- | --- |
| `machine` | Label of the reporting machine |
| `version` | Collector version |
| `sessions` | Up to 8 of `{ project, title, model, effort, state, text, ctx, last }`; `state` is `working`, `waiting` or `idle`; `effort` is `low`, `medium`, `high`, `xhigh`, `max` or `null` (collector 0.3.0+) |
| `today` | `{ sessions, messages, outputTokens, byHour, day }`; `byHour` has 24 output-token totals by local hour (collector 0.2.0+) |
| `status` | `{ level: ok / partial / major, incidents: [{ name, state }], degraded: [{ name, status }] }` |
| `sent_at` | When the collector last posted; the page treats more than 3 min as "collector stopped" |

[`ha/lovelace-card.yaml`](../ha/lovelace-card.yaml) is a working example of a card built from these attributes.

## How states are inferred

Claude Code's transcript has no "waiting for approval" marker. An edit, read or search with no result after 30 s is
shown as "waiting for approval"; a command running for more than 2 min becomes "command or approval".
