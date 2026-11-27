import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TranscriptReader } from '../src/reader.mjs';

const now = Date.now();
const line = (o) => JSON.stringify(o) + '\n';
const user = (sec) => ({ type: 'user', cwd: 'C:\\p\\my-project', timestamp: new Date(now - 60_000 + sec * 1000).toISOString(), message: { content: 'x' } });
const asst = (sec, id, stop = null) => ({ type: 'assistant', cwd: 'C:\\p\\my-project', timestamp: new Date(now - 60_000 + sec * 1000).toISOString(),
  message: { id, model: 'claude-opus-5-5', stop_reason: stop, content: [], usage: { output_tokens: 7 } } });

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'reader-'));
  mkdirSync(join(root, 'proj'));
  return root;
}

test('reads only what was appended and holds back an incomplete line', async () => {
  const root = makeRoot();
  const file = join(root, 'proj', 's1.jsonl');
  try {
    writeFileSync(file, line(user(0)));
    const r = new TranscriptReader(root);
    await r.readAll();
    assert.equal(r.summaries(new Date(now))[0].text, 'thinking');

    const text = line(asst(5, 'm1', 'end_turn'));
    appendFileSync(file, text.slice(0, 20));
    await r.read(file);
    assert.equal(r.summaries(new Date(now))[0].text, 'thinking');

    appendFileSync(file, text.slice(20));
    await r.read(file);
    assert.equal(r.summaries(new Date(now))[0].text, 'waiting for you');
    assert.equal(r.today(new Date(now)).messages, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a file that shrank is re-read from the start', async () => {
  const root = makeRoot();
  const file = join(root, 'proj', 's1.jsonl');
  try {
    writeFileSync(file, line(user(0)) + line(asst(1, 'a')) + line(asst(2, 'b', 'end_turn')));
    const r = new TranscriptReader(root);
    await r.readAll();
    writeFileSync(file, line(user(3)));
    await r.read(file);
    assert.equal(r.summaries(new Date(now))[0].text, 'thinking');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('ignores files below the project level and broken lines', async () => {
  const root = makeRoot();
  try {
    mkdirSync(join(root, 'proj', 'session', 'subagents'), { recursive: true });
    writeFileSync(join(root, 'proj', 'session', 'subagents', 'x.jsonl'), line(user(0)));
    writeFileSync(join(root, 'proj', 'ok.jsonl'), '{broken\n' + line(user(0)));
    const r = new TranscriptReader(root);
    await r.readAll();
    assert.equal(r.summaries(new Date(now)).length, 1);
    assert.equal(r.accepts(join(root, 'proj', 'session', 'subagents', 'x.jsonl')), false);
    assert.equal(r.accepts(join(root, 'proj', 'ok.jsonl')), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('simultaneous reads of one file neither lose lines nor pass the file size', async () => {
  const root = makeRoot();
  const file = join(root, 'proj', 's1.jsonl');
  try {
    let text = '';
    for (let i = 0; i < 3000; i += 1) text += line(asst(1, `m${i}`));
    writeFileSync(file, text);
    const r = new TranscriptReader(root);
    await Promise.all([r.read(file), r.read(file), r.read(file)]);
    assert.equal(r.today(new Date(now)).messages, 3000);
    assert.equal(r.files.get(file).offset, Buffer.byteLength(text));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('prune keeps a still-active old session and forgets a stale one', async () => {
  const root = makeRoot();
  try {
    writeFileSync(join(root, 'proj', 'a.jsonl'), line(user(0)));
    writeFileSync(join(root, 'proj', 'b.jsonl'), line(user(0)));
    const r = new TranscriptReader(root);
    await r.readAll();
    r.files.get(join(root, 'proj', 'b.jsonl')).session.last = now - 61 * 60_000;
    r.prune(new Date(now));
    assert.deepEqual([...r.files.keys()].map((k) => k.split(/[\\/]/).pop()), ['a.jsonl']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('reconcile finds a new file and re-reads changes without events', async () => {
  const root = makeRoot();
  try {
    const r = new TranscriptReader(root);
    await r.readAll();
    writeFileSync(join(root, 'proj', 'new.jsonl'), line(user(0)));
    assert.equal(await r.reconcile(), true);
    assert.equal(r.summaries(new Date(now)).length, 1);
    assert.equal(await r.reconcile(), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('summaries are ordered by most recent activity', async () => {
  const root = makeRoot();
  try {
    writeFileSync(join(root, 'proj', 'a.jsonl'), line(user(0)));
    writeFileSync(join(root, 'proj', 'b.jsonl'), line({ ...user(30), cwd: 'C:\\p\\other' }));
    const r = new TranscriptReader(root);
    await r.readAll();
    assert.deepEqual(r.summaries(new Date(now)).map((s) => s.project), ['other', 'my-project']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('with the open-sessions registry: closed hidden, open kept, recent activity kept', async () => {
  const root = makeRoot();
  try {
    // a: closed 5 min ago (waiting for you); b: open, quiet for 5 min; c: closed but active 30 s ago
    writeFileSync(join(root, 'proj', 'a.jsonl'), line(user(-300)) + line(asst(-299, 'm1', 'end_turn')));
    writeFileSync(join(root, 'proj', 'b.jsonl'), line({ ...user(-300), cwd: 'C:/p/open' }) + line({ ...asst(-299, 'm2', 'end_turn'), cwd: 'C:/p/open' }));
    writeFileSync(join(root, 'proj', 'c.jsonl'), line({ ...user(30), cwd: 'C:/p/recent' }));
    const r = new TranscriptReader(root);
    await r.readAll();
    assert.deepEqual(r.summaries(new Date(now)).map((s) => s.project).sort(), ['my-project', 'open', 'recent']);
    assert.deepEqual(r.summaries(new Date(now), new Set(['b'])).map((s) => s.project).sort(), ['open', 'recent']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a missing root yields nothing instead of throwing', async () => {
  const r = new TranscriptReader(join(tmpdir(), 'claude-code-ha-does-not-exist'));
  assert.equal(await r.readAll(), false);
  assert.deepEqual(r.summaries(), []);
});
