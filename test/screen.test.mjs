import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareScreen, combineSensors, limitSessions, compact } from '../ha/www/claude-code.js';

const TZ = 'America/Sao_Paulo';
// Monday 2026-11-23 16:50 in Sao Paulo
const NOW = new Date('2026-11-23T19:50:00Z');

const S = (o) => ({ project: 'my-project', title: 'Dashboard work', model: 'Opus 5.5', state: 'working',
  text: 'running command', ctx: 191002, last: '2026-11-23T19:49:00Z', ...o });
const sensor = (attrs = {}) => ({ state: '1', attributes: { sent_at: '2026-11-23T19:49:30Z', sessions: [], ...attrs } });
const M = (machine, attrs) => sensor({ machine, ...attrs });
const TODAY = (n) => ({ sessions: n, messages: n * 10, outputTokens: n * 1000, day: '2026-11-23' });

test('limitSessions: up to the max, the rest becomes a count', () => {
  assert.deepEqual(limitSessions([1, 2, 3], 4), { visible: [1, 2, 3], extras: 0, extrasText: '' });
  assert.deepEqual(limitSessions([1, 2, 3, 4, 5], 4), { visible: [1, 2, 3], extras: 2, extrasText: '+2 other sessions' });
  assert.deepEqual(limitSessions([1, 2, 3, 4], 3), { visible: [1, 2], extras: 2, extrasText: '+2 other sessions' });
});

test('compact numbers', () => {
  assert.deepEqual([950, 191002, 1_234_567, 'x'].map(compact), ['950', '191k', '1.2M', '0']);
});

test('no sensor yet', () => {
  const t = prepareScreen(null, NOW, TZ);
  assert.equal(t.notice, 'waiting for the first data');
  assert.deepEqual(t.sessions, []);
});

test('sessions: context in k and amber from 200k', () => {
  const t = prepareScreen(sensor({ sessions: [S(), S({ ctx: 200000 }), S({ ctx: 1_234_567 })] }), NOW, TZ);
  assert.deepEqual(t.sessions.map((s) => [s.ctxText, s.ctxColor]), [['191k', 'ok'], ['200k', 'warn'], ['1.2M', 'warn']]);
  assert.equal(t.sessions[0].text, 'running command');
});

test('a working session quiet for over 15 min disappears', () => {
  const t = prepareScreen(sensor({ sessions: [S({ last: '2026-11-23T19:34:00Z' })] }), NOW, TZ);
  assert.deepEqual(t.sessions, []);
});

test('a session waiting for 40 min stays in the list (up to 60)', () => {
  const t = prepareScreen(sensor({ sessions: [S({ state: 'waiting', last: '2026-11-23T19:10:00Z' })] }), NOW, TZ);
  assert.equal(t.sessions.length, 1);
});

test('today is formatted', () => {
  const t = prepareScreen(sensor({ today: { sessions: 8, messages: 2020, outputTokens: 1536163, day: '2026-11-23' } }), NOW, TZ);
  assert.deepEqual(t.today, { sessions: '8', messages: '2,020', tokens: '1.5M' });
});

test('today from another day is hidden', () => {
  const t = prepareScreen(sensor({ today: { ...TODAY(1), day: '2026-11-22' } }), NOW, TZ);
  assert.equal(t.today, null);
});

test('collector silent for over 3 min: hides Now and Today and warns', () => {
  const t = prepareScreen(sensor({ sent_at: '2026-11-23T19:46:30Z', sessions: [S()], today: TODAY(1) }), NOW, TZ);
  assert.deepEqual(t.sessions, []);
  assert.equal(t.today, null);
  assert.equal(t.notice, 'collector stopped since 16:46');
});

test('recent collector: no notice', () => {
  const t = prepareScreen(sensor({ sessions: [S()] }), NOW, TZ);
  assert.equal(t.notice, null);
  assert.equal(t.sessions.length, 1);
});

test('session without project falls back to the title, then to "session"', () => {
  const t = prepareScreen(sensor({ sessions: [S({ project: null }), S({ project: null, title: null })] }), NOW, TZ);
  assert.deepEqual(t.sessions.map((s) => s.project), ['Dashboard work', 'session']);
});

test('waiting: counts sessions and shows the oldest', () => {
  const t = prepareScreen(sensor({ sessions: [
    S({ state: 'waiting', project: 'a', last: '2026-11-23T19:44:00Z' }),
    S({ state: 'working', project: 'b' }),
    S({ state: 'waiting', project: 'c', last: '2026-11-23T19:20:00Z' }),
  ] }), NOW, TZ);
  assert.deepEqual(t.waiting, { title: '2 sessions waiting for you', detail: 'c · 30 min ago' });
});

test('waiting: singular, and null when nothing is waiting', () => {
  const one = prepareScreen(sensor({ sessions: [S({ state: 'waiting', project: 'a', last: '2026-11-23T19:49:30Z' })] }), NOW, TZ);
  assert.deepEqual(one.waiting, { title: '1 session waiting for you', detail: 'a · now' });
  assert.equal(prepareScreen(sensor({ sessions: [S()] }), NOW, TZ).waiting, null);
});

test('status ok is not shown', () => {
  const t = prepareScreen(sensor({ status: { level: 'ok', incidents: [], degraded: [] } }), NOW, TZ);
  assert.equal(t.status, null);
});

test('status with an incident shows the first one and its state', () => {
  const t = prepareScreen(sensor({ status: { level: 'major', incidents: [{ name: 'Elevated errors', state: 'investigating' }], degraded: [{ name: 'API', status: 'down' }] } }), NOW, TZ);
  assert.deepEqual(t.status, { color: 'bad', title: 'Elevated errors', detail: 'investigating · API down' });
});

test('status with only a slow component', () => {
  const t = prepareScreen(sensor({ status: { level: 'partial', incidents: [], degraded: [{ name: 'Claude Code', status: 'slow' }] } }), NOW, TZ);
  assert.deepEqual(t.status, { color: 'warn', title: 'Claude Code slow', detail: 'status.claude.com' });
});

test('attributes delivered as JSON strings also work', () => {
  const t = prepareScreen(sensor({ sessions: JSON.stringify([S()]), today: JSON.stringify(TODAY(2)) }), NOW, TZ);
  assert.equal(t.sessions.length, 1);
  assert.equal(t.today.sessions, '2');
});

test('combine: sessions of live machines together, labeled, most recent first', () => {
  const c = combineSensors([
    M('main', { sessions: [S({ project: 'a', last: '2026-11-23T19:40:00Z' })], today: TODAY(2) }),
    M('laptop', { sessions: [S({ project: 'b', last: '2026-11-23T19:48:00Z' })], today: TODAY(3) }),
  ], NOW, TZ);
  assert.deepEqual(c.attributes.sessions.map((s) => [s.project, s.machine]), [['b', 'laptop'], ['a', 'main']]);
  assert.deepEqual(c.attributes.today, { sessions: 5, messages: 50, outputTokens: 5000, day: '2026-11-23' });
});

test('combine: a stopped (switched off) machine disappears; its Today still adds up', () => {
  const c = combineSensors([
    M('main', { sessions: [S({ project: 'a' })], today: TODAY(2) }),
    M('laptop', { sent_at: '2026-11-23T18:00:00Z', sessions: [S({ project: 'b' })], today: TODAY(3) }),
  ], NOW, TZ);
  assert.deepEqual(c.attributes.sessions.map((s) => s.project), ['a']);
  assert.equal(c.attributes.today.sessions, 5);
  assert.equal(c.attributes.sent_at, '2026-11-23T19:49:30Z');
});

test('combine: Today from another day does not add up', () => {
  const c = combineSensors([M('main', { today: TODAY(2) }), M('laptop', { today: { ...TODAY(3), day: '2026-11-22' } })], NOW, TZ);
  assert.equal(c.attributes.today.sessions, 2);
});

test('combine: all stopped keeps the latest sent_at (becomes the on-screen notice)', () => {
  const c = combineSensors([
    M('main', { sent_at: '2026-11-23T18:00:00Z' }), M('laptop', { sent_at: '2026-11-23T18:30:00Z' }),
  ], NOW, TZ);
  assert.equal(prepareScreen(c, NOW, TZ).notice, 'collector stopped since 15:30');
});

test('combine: a single machine keeps session labels empty', () => {
  const c = combineSensors([M('main', { sessions: [S()] })], NOW, TZ);
  assert.equal(prepareScreen(c, NOW, TZ).sessions[0].machine, '');
});

test('screen: with two live machines, each session carries its machine label', () => {
  const c = combineSensors([M('main', { sessions: [S()] }), M('laptop', { sessions: [S()] })], NOW, TZ);
  assert.deepEqual(prepareScreen(c, NOW, TZ).sessions.map((s) => s.machine).sort(), ['laptop', 'main']);
});

test('combine: status from the machine that reported last', () => {
  const c = combineSensors([
    M('main', { sent_at: '2026-11-23T19:49:00Z', status: { level: 'ok', incidents: [], degraded: [] } }),
    M('laptop', { sent_at: '2026-11-23T19:49:40Z', status: { level: 'partial', incidents: [], degraded: [{ name: 'API', status: 'slow' }] } }),
  ], NOW, TZ);
  assert.equal(c.attributes.status.level, 'partial');
});

test('combine: empty list or null sensors', () => {
  assert.equal(combineSensors([], NOW), null);
  assert.equal(combineSensors([null, undefined], NOW), null);
});
