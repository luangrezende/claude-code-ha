// Summarizes the public Anthropic status page (status.claude.com/api/v2/summary.json) down to the
// products a Claude Code user cares about.

const RELEVANT = {
  'claude.ai': 'claude.ai',
  'Claude API (api.anthropic.com)': 'API',
  'Claude Code': 'Claude Code',
};
const COMPONENT_STATUS = {
  degraded_performance: 'slow', partial_outage: 'partial outage', major_outage: 'down', under_maintenance: 'under maintenance',
};
const INCIDENT_STATE = {
  investigating: 'investigating', identified: 'identified', monitoring: 'monitoring', scheduled: 'scheduled',
  in_progress: 'in progress', verifying: 'verifying',
};
const CLOSED = new Set(['resolved', 'completed', 'postmortem']);

export function mapStatus(r) {
  const components = Array.isArray(r?.components) ? r.components : [];
  const degraded = components
    .filter((c) => RELEVANT[c?.name] && c.status && c.status !== 'operational')
    .map((c) => ({ name: RELEVANT[c.name], status: COMPONENT_STATUS[c.status] ?? c.status }));

  const open = (Array.isArray(r?.incidents) ? r.incidents : []).filter((i) => i && !CLOSED.has(i.status));
  const incidents = open.slice(0, 2).map((i) => ({
    name: String(i.name ?? '').slice(0, 80), state: INCIDENT_STATE[i.status] ?? String(i.status ?? ''),
  }));

  const major = components.some((c) => RELEVANT[c?.name] && c.status === 'major_outage')
    || open.some((i) => i.impact === 'major' || i.impact === 'critical');
  const partial = degraded.length > 0 || open.length > 0;
  return { level: major ? 'major' : partial ? 'partial' : 'ok', incidents, degraded };
}

export async function fetchStatus(fetchImpl = fetch) {
  const r = await fetchImpl('https://status.claude.com/api/v2/summary.json', { signal: AbortSignal.timeout(15_000), redirect: 'error' });
  if (!r.ok) throw new Error(`status page answered ${r.status}`);
  return mapStatus(await r.json());
}
