import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapStatus } from '../src/status.mjs';

const comps = (o = {}) => [
  { name: 'claude.ai', status: 'operational' },
  { name: 'Claude API (api.anthropic.com)', status: 'operational' },
  { name: 'Claude Code', status: 'operational' },
  { name: 'Claude for Government', status: 'major_outage' },
].map((c) => ({ ...c, status: o[c.name] ?? c.status }));

test('all relevant components operational: ok, no incidents', () => {
  const s = mapStatus({ status: { indicator: 'none' }, incidents: [], components: comps() });
  assert.deepEqual(s, { level: 'ok', incidents: [], degraded: [] });
});

test('degraded relevant component is listed with a short name', () => {
  const s = mapStatus({ incidents: [],
    components: comps({ 'Claude Code': 'degraded_performance', 'Claude API (api.anthropic.com)': 'partial_outage' }) });
  assert.equal(s.level, 'partial');
  assert.deepEqual(s.degraded, [{ name: 'API', status: 'partial outage' }, { name: 'Claude Code', status: 'slow' }]);
});

test('major outage is level major', () => {
  const s = mapStatus({ incidents: [], components: comps({ 'claude.ai': 'major_outage' }) });
  assert.equal(s.level, 'major');
  assert.deepEqual(s.degraded, [{ name: 'claude.ai', status: 'down' }]);
});

test('open incidents: at most 2; resolved ones are left out', () => {
  const s = mapStatus({ components: comps(), incidents: [
    { name: 'Elevated errors on Claude Opus', impact: 'major', status: 'investigating' },
    { name: 'Old thing', impact: 'minor', status: 'resolved' },
    { name: 'Slow Claude Code', impact: 'minor', status: 'identified' },
    { name: 'Third', impact: 'minor', status: 'monitoring' },
  ] });
  assert.deepEqual(s.incidents, [
    { name: 'Elevated errors on Claude Opus', state: 'investigating' },
    { name: 'Slow Claude Code', state: 'identified' },
  ]);
  assert.equal(s.level, 'major');
});

test('components outside the list do not count', () => {
  assert.equal(mapStatus({ incidents: [], components: comps() }).level, 'ok');
});

test('odd responses do not throw', () => {
  assert.deepEqual(mapStatus({}), { level: 'ok', incidents: [], degraded: [] });
  assert.deepEqual(mapStatus(null), { level: 'ok', incidents: [], degraded: [] });
});

test('long incident names are cut to 80 characters', () => {
  const s = mapStatus({ components: comps(), incidents: [{ name: 'x'.repeat(200), impact: 'minor', status: 'investigating' }] });
  assert.equal(s.incidents[0].name.length, 80);
});
