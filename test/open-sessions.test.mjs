import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filetimeToMs, openSessions } from '../src/open-sessions.mjs';

test('filetimeToMs converts procStart (100 ns since 1601) to Unix ms', () => {
  assert.equal(new Date(filetimeToMs('134399155971005133')).toISOString(), '2026-11-23T13:53:17.100Z');
  assert.equal(filetimeToMs('junk'), null);
  assert.equal(filetimeToMs(undefined), null);
});

const reg = (pid, sessionId, procStart) => ({ pid, sessionId, procStart });
const START_A = '134399155971005133'; // 13:53:17.100Z

test('open session: process exists and started at the recorded time', () => {
  const open = openSessions([reg(18144, 'aaa', START_A)], { startOf: () => Date.parse('2026-11-23T13:53:17.100Z') });
  assert.deepEqual([...open], ['aaa']);
});

test('pid reused by another program does not count', () => {
  const open = openSessions([reg(3732, 'bbb', START_A)], { startOf: () => Date.parse('2026-11-23T11:32:06.898Z') });
  assert.deepEqual([...open], []);
});

test('process that no longer exists does not count', () => {
  assert.deepEqual([...openSessions([reg(1, 'ccc', START_A)], { startOf: () => null })], []);
});

test('tolerates up to 2 s between record and process', () => {
  const open = openSessions([reg(1, 'ddd', START_A)], { startOf: () => Date.parse('2026-11-23T13:53:18.900Z') });
  assert.deepEqual([...open], ['ddd']);
});

test('record without procStart: only existence is trusted', () => {
  assert.deepEqual([...openSessions([reg(1, 'eee', undefined)], { startOf: () => 123 })], ['eee']);
});

test('process exists but start time unknown: counts as open', () => {
  assert.deepEqual([...openSessions([reg(1, 'ggg', START_A)], { startOf: () => true })], ['ggg']);
});

test('same session in two processes, one dead: still open', () => {
  const open = openSessions([reg(1, 'fff', START_A), reg(2, 'fff', START_A)],
    { startOf: (pid) => (pid === 2 ? Date.parse('2026-11-23T13:53:17.100Z') : null) });
  assert.deepEqual([...open], ['fff']);
});
