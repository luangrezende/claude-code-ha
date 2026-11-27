// Collects local Claude Code activity plus the public Anthropic status and posts it to a Home Assistant
// webhook (one webhook per machine), which feeds sensor.claude_code_<label>.
//
// Usage: node src/collector.mjs          (keeps running)
//        node src/collector.mjs --once   (one full cycle; exit 0 if it was sent, 1 if not)

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.mjs';
import { TranscriptReader } from './reader.mjs';
import { SessionVerifier } from './open-sessions.mjs';
import { fetchStatus } from './status.mjs';
import { buildPayload } from './payload.mjs';
import { acquireLock } from './lock.mjs';

const LOCK_PORT = 47900;
const RESEND_MS = 60_000;
const STATUS_MS = 120_000;
const TICK_MS = 30_000;
const OPEN_SESSIONS_MS = 10_000;
const MIN_SEND_GAP_MS = 1_500;

const config = loadConfig();
const version = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version;
const LOG = join(config.dataDir, 'collector.log');
const ONCE = process.argv.includes('--once');

function log(msg) {
  try {
    mkdirSync(config.dataDir, { recursive: true });
    appendFileSync(LOG, `${new Date().toISOString()} ${msg}\n`);
    const lines = readFileSync(LOG, 'utf8').split('\n');
    if (lines.length > 600) writeFileSync(LOG, lines.slice(-500).join('\n'));
  } catch { /* logging never takes the collector down */ }
}

if (!config.webhookId) {
  console.error(`Missing webhook id. Set CLAUDE_CODE_HA_WEBHOOK_ID or "webhookId" in ${join(config.dataDir, 'config.json')}.`);
  process.exit(2);
}

const reader = new TranscriptReader(join(config.claudeDir, 'projects'));
const verifier = new SessionVerifier(join(config.claudeDir, 'sessions'));
let openIds = null;
let status = null;

// On failure the status disappears from the screen (null) instead of showing a stale one.
async function pollStatus() {
  try {
    status = await fetchStatus();
  } catch (e) {
    if (status) log(`status: ${e.message}`);
    status = null;
  }
}

function snapshot(now = new Date()) {
  return buildPayload({
    label: config.label, version, status, now,
    sessions: reader.summaries(now, openIds), today: reader.today(now),
  });
}

let lastSent = '';
let lastSentAt = 0;
let scheduled = null;
let inFlight = false;
let resend = false;
let sendError = null;

async function send() {
  scheduled = null;
  if (inFlight) { resend = true; return true; }
  const json = JSON.stringify(snapshot());
  if (json === lastSent) return true;
  inFlight = true;
  try {
    const body = JSON.stringify({ ...JSON.parse(json), sent_at: new Date().toISOString() });
    const r = await fetch(`${config.haUrl}/api/webhook/${config.webhookId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`Home Assistant answered ${r.status}`);
    lastSent = json;
    lastSentAt = Date.now();
    if (sendError) log('send: working again');
    sendError = null;
    return true;
  } catch (e) {
    if (e.message !== sendError) log(`send: ${e.message}`);
    sendError = e.message;
    return false;
  } finally {
    inFlight = false;
    if (resend) { resend = false; scheduleSend(); }
  }
}

// At most one send per MIN_SEND_GAP_MS and one at a time; bursts of changes collapse into one send.
function scheduleSend() {
  if (scheduled) return;
  const wait = Math.max(0, MIN_SEND_GAP_MS - (Date.now() - lastSentAt));
  scheduled = setTimeout(send, wait);
}

// Unexpected failure: log and exit non-zero; the scheduled task starts the collector again.
process.on('uncaughtException', (e) => { log(`failure: ${e?.stack ?? e}`); process.exit(1); });
process.on('unhandledRejection', (e) => { log(`failure: ${e?.stack ?? e}`); process.exit(1); });

// One collector per machine: the scheduled task retries every 5 min and exits quietly if one is running.
if (!ONCE && !(await acquireLock(LOCK_PORT))) process.exit(0);

await reader.readAll();
try { openIds = verifier.open(); } catch (e) { log(`open sessions: ${e.message}`); }
await pollStatus();

if (ONCE) {
  const ok = await send();
  process.exit(ok ? 0 : 1);
}

log(`started (version ${version}, machine ${config.label})`);
await send();
reader.watch(scheduleSend, 400, (e) => log(`watch: ${e?.code ?? e?.message ?? e}`));
// Resend even without changes: Home Assistant answers 200 to a webhook that is not registered yet
// (right after a restart) and the post is lost silently. It doubles as a heartbeat for the screen.
setInterval(() => { lastSent = ''; scheduleSend(); }, RESEND_MS);
setInterval(async () => { await pollStatus(); scheduleSend(); }, STATUS_MS);
setInterval(async () => {
  try { await reader.reconcile(); } catch (e) { log(`re-read: ${e.message}`); }
  reader.prune();
  scheduleSend();
}, TICK_MS);
let openSignature = JSON.stringify([...(openIds ?? [])].sort());
setInterval(() => {
  try {
    openIds = verifier.open();
    const next = JSON.stringify([...(openIds ?? [])].sort());
    if (next !== openSignature) { openSignature = next; scheduleSend(); }
  } catch (e) { log(`open sessions: ${e.message}`); }
}, OPEN_SESSIONS_MS);
