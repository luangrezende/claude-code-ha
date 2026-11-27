import { readFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';

export function dataDir(env = process.env, home = homedir()) {
  if (env.CLAUDE_CODE_HA_HOME) return env.CLAUDE_CODE_HA_HOME;
  return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'claude-code-ha') : join(home, '.claude-code-ha');
}

// Precedence: environment variables, then <data dir>/config.json, then defaults.
export function loadConfig({ env = process.env, home = homedir(), read = readFileSync, host = hostname() } = {}) {
  const dir = dataDir(env, home);
  let file = {};
  try { file = JSON.parse(read(join(dir, 'config.json'), 'utf8')); } catch { /* optional */ }
  if (!file || typeof file !== 'object') file = {};

  const haUrl = String(env.CLAUDE_CODE_HA_URL || file.haUrl || 'http://homeassistant.local:8123').replace(/\/+$/, '');
  const webhookId = String(env.CLAUDE_CODE_HA_WEBHOOK_ID || file.webhookId || '').trim();
  const label = String(env.CLAUDE_CODE_HA_LABEL || file.label || host).slice(0, 30);
  const claudeDir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  return { dataDir: dir, haUrl, webhookId, label, claudeDir };
}
