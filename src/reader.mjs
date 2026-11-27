// Reads Claude Code transcripts incrementally: keeps a byte offset per file, reads only new bytes and
// holds back the last line until it is complete. Only top-level files of each project
// (<root>/<project>/<session>.jsonl) count; subagent transcripts are ignored.

import { open, readdir, stat } from 'node:fs/promises';
import { watch } from 'node:fs';
import { join, relative, sep, basename } from 'node:path';
import { newSession, applyLine, summarize, todayStats, localDay, WAITING_WINDOW_MS } from './activity.mjs';

const CHUNK = 4 * 1024 * 1024;
const RECENT_MS = 2 * 60_000;
const NL = 0x0a;

export class TranscriptReader {
  constructor(root) {
    this.root = root;
    this.files = new Map(); // path -> { offset, rest: Buffer, session }
    this.queue = new Map(); // path -> read in progress
  }

  accepts(path) {
    const parts = relative(this.root, path).split(sep);
    return parts.length === 2 && parts[1].endsWith('.jsonl') && !parts[0].startsWith('..');
  }

  // One read per file at a time: two parallel reads would start from the same offset.
  read(path) {
    const previous = this.queue.get(path) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(() => this.#readNow(path));
    this.queue.set(path, current);
    current.finally(() => { if (this.queue.get(path) === current) this.queue.delete(path); }).catch(() => {});
    return current;
  }

  async #readNow(path) {
    let info;
    try { info = await stat(path); } catch { this.files.delete(path); return false; }
    let f = this.files.get(path);
    if (!f || info.size < f.offset) {
      f = { offset: 0, rest: Buffer.alloc(0), session: newSession(path) };
      this.files.set(path, f);
    }
    if (info.size === f.offset) return false;
    return this.#readNew(path, f, info.size);
  }

  async #readNew(path, f, until) {
    const fh = await open(path, 'r');
    try {
      while (f.offset < until) {
        const size = Math.min(CHUNK, until - f.offset);
        const buf = Buffer.alloc(size);
        const { bytesRead } = await fh.read(buf, 0, size, f.offset);
        if (!bytesRead) break;
        f.offset += bytesRead;
        const joined = Buffer.concat([f.rest, buf.subarray(0, bytesRead)]);
        const end = joined.lastIndexOf(NL);
        if (end < 0) { f.rest = joined; continue; }
        f.rest = Buffer.from(joined.subarray(end + 1));
        for (const text of joined.subarray(0, end).toString('utf8').split('\n')) {
          if (!text) continue;
          try { applyLine(f.session, JSON.parse(text)); } catch { /* broken line */ }
        }
      }
    } finally { await fh.close(); }
    return true;
  }

  // Reads the files modified today (all that matters for "Now" and "Today").
  async readAll(now = new Date()) {
    const today = localDay(now);
    let changed = false;
    let projects = [];
    try { projects = await readdir(this.root, { withFileTypes: true }); } catch { return false; }
    for (const p of projects.filter((d) => d.isDirectory())) {
      const dir = join(this.root, p.name);
      let names = [];
      try { names = await readdir(dir); } catch { continue; }
      for (const n of names.filter((x) => x.endsWith('.jsonl'))) {
        const path = join(dir, n);
        try { if (localDay((await stat(path)).mtimeMs) === today) changed = (await this.read(path)) || changed; } catch { /* file vanished */ }
      }
    }
    return changed;
  }

  // Re-reads without depending on events (Windows drops events when the watch buffer overflows).
  async reconcile(now = new Date()) {
    let changed = false;
    for (const path of [...this.files.keys()]) {
      try { changed = (await this.read(path)) || changed; } catch { /* try again later */ }
    }
    return (await this.readAll(now)) || changed;
  }

  // Drops counters from other days and forgets stale sessions with nothing from today, so memory
  // does not grow without bound. A session from yesterday that is still active stays.
  prune(now = new Date()) {
    const today = localDay(now);
    for (const [path, f] of this.files) {
      for (const d of Object.keys(f.session.days)) if (d !== today) delete f.session.days[d];
      if (!Object.keys(f.session.days).length && now - f.session.last > WAITING_WINDOW_MS) this.files.delete(path);
    }
  }

  // open: Set of session ids Claude Code reports as open (null = no registry, nobody is hidden).
  // A session missing from the registry is listed only if it wrote in the last 2 min (covers resumed
  // sessions with a new id and registry lag).
  summaries(now = new Date(), open = null) {
    return [...this.files.entries()]
      .filter(([path, f]) => !open || open.has(basename(path, '.jsonl')) || now - f.session.last < RECENT_MS)
      .map(([, f]) => summarize(f.session, now)).filter(Boolean)
      .sort((x, y) => Date.parse(y.last) - Date.parse(x.last));
  }

  today(now = new Date()) {
    return todayStats([...this.files.values()].map((f) => f.session), now);
  }

  // Watches the root and calls onChange() after reading what changed (bursts are grouped into one
  // pass every `delay` ms). A nameless event (overflowed buffer) triggers a full re-read. Watcher
  // errors (folder removed, folder not created yet) go to onError and the watcher is recreated 10 s later.
  watch(onChange, delay = 400, onError = () => {}) {
    const pending = new Set();
    let full = false;
    let timer = null;
    let retry = null;
    let w = null;
    let stopped = false;

    const flush = async () => {
      const list = [...pending]; pending.clear();
      let changed = false;
      if (full) { full = false; changed = await this.reconcile(); }
      for (const x of list) { try { changed = (await this.read(x)) || changed; } catch { /* next event retries */ } }
      if (changed) onChange();
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => { flush().catch(onError); }, delay); };
    const restart = () => {
      if (stopped) return;
      clearTimeout(retry);
      retry = setTimeout(() => { full = true; schedule(); start(); }, 10_000);
    };
    const start = () => {
      try {
        w = watch(this.root, { recursive: true }, (_ev, name) => {
          if (!name) { full = true; schedule(); return; }
          const path = join(this.root, name.toString());
          if (!this.accepts(path)) return;
          pending.add(path);
          schedule();
        });
        w.on('error', (e) => { onError(e); try { w.close(); } catch { /* already closed */ } restart(); });
      } catch (e) {
        onError(e);
        restart();
      }
    };

    start();
    return () => { stopped = true; clearTimeout(timer); clearTimeout(retry); try { w?.close(); } catch { /* already closed */ } };
  }
}
