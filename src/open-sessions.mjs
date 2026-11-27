// Which Claude Code sessions are open right now, from the registry Claude Code keeps in
// <claude dir>/sessions/<pid>.json ({ pid, sessionId, procStart, ... }). A file can outlive a closed
// session and the pid can be reused by another program, so the real process start time must match
// procStart (FILETIME: 100 ns ticks since 1601-01-01 UTC).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const FILETIME_EPOCH_MS = 11644473600000n;
const TOLERANCE_MS = 2000;

export function filetimeToMs(v) {
  if (!/^\d{15,20}$/.test(String(v ?? ''))) return null;
  return Number(BigInt(v) / 10000n - FILETIME_EPOCH_MS);
}

// startOf(pid) -> Unix ms when the process started; null if it does not exist; true if it exists but
// the start time could not be read (then only existence is trusted, so an open session is never hidden).
export function openSessions(records, { startOf }) {
  const open = new Set();
  for (const r of records) {
    if (!r?.sessionId || !Number.isInteger(r.pid)) continue;
    const real = startOf(r.pid);
    if (real == null) continue;
    if (real === true) { open.add(r.sessionId); continue; }
    const expected = filetimeToMs(r.procStart);
    if (expected != null && Math.abs(real - expected) > TOLERANCE_MS) continue; // pid reused
    open.add(r.sessionId);
  }
  return open;
}

export function readRegistry(dir) {
  let names = [];
  try { names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch { return null; }
  const records = [];
  for (const n of names) {
    try { records.push(JSON.parse(readFileSync(join(dir, n), 'utf8'))); } catch { /* being written */ }
  }
  return records;
}

const exists = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// Caches each checked process's start time so PowerShell runs only for new pids. While a process
// exists its pid cannot be reused, so checking that it still exists is enough.
export class SessionVerifier {
  constructor(dir) { this.dir = dir; this.starts = new Map(); }

  #fetchStarts(pids) {
    if (!pids.length || process.platform !== 'win32') return;
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id)|$($_.StartTime.ToUniversalTime().ToString('o'))" }`],
    { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    for (const line of (r.stdout || '').split(/\r?\n/)) {
      const [id, start] = line.trim().split('|');
      if (id && start) this.starts.set(Number(id), Date.parse(start));
    }
  }

  // Set of open session ids, or null when there is no registry to consult (nobody is hidden then).
  open() {
    const records = readRegistry(this.dir);
    if (!records) return null;
    for (const pid of [...this.starts.keys()]) if (!exists(pid)) this.starts.delete(pid);
    const fresh = [...new Set(records.map((r) => r.pid))].filter((p) => Number.isInteger(p) && !this.starts.has(p) && exists(p));
    this.#fetchStarts(fresh);
    return openSessions(records, { startOf: (pid) => (exists(pid) ? this.starts.get(pid) ?? true : null) });
  }
}
