import { createServer } from 'node:net';

function tryPort(port) {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(null));
    s.listen({ port, host: '127.0.0.1', exclusive: true }, () => resolve(s));
  });
}

// A loopback port is released by the OS when the process dies, so no stale lock file is left behind.
export async function acquireLock(port, { waitMs = 0 } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const s = await tryPort(port);
    if (s) return { release: () => new Promise((resolve) => s.close(() => resolve())) };
    if (Date.now() >= deadline) return null;
    await new Promise((r) => setTimeout(r, 200));
  }
}
