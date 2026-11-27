import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acquireLock } from '../src/lock.mjs';

const PORT = 47911;

test('only one instance gets the lock; after release another can', async () => {
  const a = await acquireLock(PORT);
  assert.ok(a, 'first acquires');
  assert.equal(await acquireLock(PORT), null, 'second does not');
  await a.release();
  const b = await acquireLock(PORT);
  assert.ok(b, 'after release another acquires');
  await b.release();
});

test('waiting retries until the holder releases', async () => {
  const a = await acquireLock(PORT);
  setTimeout(() => a.release(), 300);
  const b = await acquireLock(PORT, { waitMs: 3000 });
  assert.ok(b);
  await b.release();
});

test('waiting has a limit', async () => {
  const a = await acquireLock(PORT);
  const start = Date.now();
  assert.equal(await acquireLock(PORT, { waitMs: 500 }), null);
  assert.ok(Date.now() - start < 2000);
  await a.release();
});
