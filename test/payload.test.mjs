import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPayload, MAX_SESSIONS } from '../src/payload.mjs';

const S = (state, i = 0) => ({ project: `p${i}`, state, text: '', ctx: 0, last: '2026-11-23T19:49:00Z' });
const NOW = new Date('2026-11-23T19:50:00Z');
const TODAY = { sessions: 1, messages: 2, outputTokens: 3 };

test('state counts sessions working now', () => {
  const p = buildPayload({ label: 'main', version: '1', sessions: [S('working'), S('waiting'), S('working'), S('idle')], today: TODAY, status: null, now: NOW });
  assert.equal(p.state, 2);
  assert.equal(p.machine, 'main');
});

test('sessions are capped and today carries the local day', () => {
  const many = Array.from({ length: MAX_SESSIONS + 5 }, (_, i) => S('idle', i));
  const p = buildPayload({ label: 'm', version: '1', sessions: many, today: TODAY, status: { level: 'ok' }, now: NOW });
  assert.equal(p.sessions.length, MAX_SESSIONS);
  assert.match(p.today.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(p.status, { level: 'ok' });
});

test('payload has no fields beyond the documented ones', () => {
  const p = buildPayload({ label: 'm', version: '1', sessions: [], today: TODAY, status: null, now: NOW });
  assert.deepEqual(Object.keys(p).sort(), ['machine', 'sessions', 'state', 'status', 'today', 'version']);
});
