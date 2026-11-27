// Screen logic for claude-code.html. No DOM access: it also runs under Node for the tests.

const SESSION_ACTIVE_MS = 15 * 60 * 1000;
const SESSION_WAITING_MS = 60 * 60 * 1000;
// The collector resends every 60 s; no report for over 3 min means it stopped.
const COLLECTOR_STOPPED_MS = 3 * 60 * 1000;
const CTX_WARNING = 200_000;

// Cap that fits `max` rows: with sessions left over, the last row becomes "+N other sessions".
export function limitSessions(sessions, max) {
  const list = sessions ?? [];
  if (list.length <= max) return { visible: list, extras: 0, extrasText: '' };
  const visible = list.slice(0, max - 1);
  const extras = list.length - visible.length;
  return { visible, extras, extrasText: `+${extras} other sessions` };
}

const parts = (d, tz) => {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

export function compact(n) {
  const v = Number(n) || 0;
  if (v < 1000) return String(Math.round(v));
  if (v < 1e6) return `${Math.round(v / 1e3)}k`;
  return `${(v / 1e6).toFixed(1)}M`;
}

const asList = (v) => {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return []; } }
  return Array.isArray(v) ? v : [];
};

const asObject = (v) => {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  return v && typeof v === 'object' ? v : null;
};
const ms = (iso) => (iso ? Date.parse(iso) || 0 : 0);

// Merges the sensors of several machines (sensor.claude_code_<label>) into one.
// Sessions: only machines that reported recently. Today: sum over all machines (a machine that was
// switched off still counts what it did today). Status: from the machine that reported last.
export function combineSensors(sensors, now = new Date(), tz) {
  const valid = (sensors ?? []).filter((s) => s?.attributes);
  if (!valid.length) return null;
  const attrs = valid.map((s) => s.attributes);

  const alive = attrs.filter((a) => !a.sent_at || now - ms(a.sent_at) <= COLLECTOR_STOPPED_MS);
  const sessions = alive
    .flatMap((a) => asList(a.sessions).map((s) => ({ ...s, machine: a.machine ?? '' })))
    .sort((x, y) => ms(y.last) - ms(x.last));

  const todayKey = parts(now, tz).day;
  const days = attrs.map((a) => asObject(a.today)).filter((h) => h && (!h.day || h.day === todayKey));
  const today = days.length ? days.reduce((t, h) => ({
    sessions: t.sessions + (Number(h.sessions) || 0), messages: t.messages + (Number(h.messages) || 0),
    outputTokens: t.outputTokens + (Number(h.outputTokens) || 0), day: todayKey,
  }), { sessions: 0, messages: 0, outputTokens: 0, day: todayKey }) : null;

  const sentAt = (alive.length ? alive : attrs).map((a) => a.sent_at).filter(Boolean)
    .sort((x, y) => ms(y) - ms(x))[0] ?? null;

  const withStatus = attrs.filter((a) => asObject(a.status));
  const status = withStatus.length
    ? asObject(withStatus.reduce((x, y) => (ms(y.sent_at) > ms(x.sent_at) ? y : x)).status) : null;

  return {
    attributes: {
      sessions, today, status, sent_at: sentAt, multiMachine: new Set(alive.map((a) => a.machine ?? '')).size > 1,
    },
  };
}

function prepareWaiting(sessions, now) {
  const waiting = asList(sessions).filter((s) => s?.state === 'waiting' && now - ms(s.last) <= SESSION_WAITING_MS);
  if (!waiting.length) return null;
  const oldest = waiting.reduce((x, y) => (ms(y.last) < ms(x.last) ? y : x));
  const min = Math.floor((now - ms(oldest.last)) / 60_000);
  return {
    title: `${waiting.length} ${waiting.length === 1 ? 'session' : 'sessions'} waiting for you`,
    detail: `${oldest.project || oldest.title || 'session'} · ${min < 1 ? 'now' : `${min} min ago`}`,
  };
}

function prepareStatus(st) {
  st = asObject(st);
  if (!st || !st.level || st.level === 'ok') return null;
  const color = st.level === 'major' ? 'bad' : 'warn';
  const incidents = asList(st.incidents);
  const degraded = asList(st.degraded).map((d) => `${d.name} ${d.status}`);
  if (incidents.length) return { color, title: incidents[0].name, detail: [incidents[0].state, ...degraded].filter(Boolean).join(' · ') };
  if (degraded.length) return { color, title: degraded.join(', '), detail: 'status.claude.com' };
  return null;
}

function prepareSessions(sessions, now, multiMachine) {
  return asList(sessions)
    .filter((s) => s && now - new Date(s.last) <= (s.state === 'waiting' ? SESSION_WAITING_MS : SESSION_ACTIVE_MS))
    .map((s) => ({
      machine: multiMachine ? (s.machine ?? '') : '',
      project: s.project || s.title || 'session', title: s.title ?? '', model: s.model ?? '', state: s.state, text: s.text ?? '',
      ctxText: compact(s.ctx), ctxColor: (Number(s.ctx) || 0) >= CTX_WARNING ? 'warn' : 'ok',
    }));
}

function prepareToday(h, todayKey) {
  h = asObject(h);
  if (!h) return null;
  if (h.day && h.day !== todayKey) return null;
  return {
    sessions: String(h.sessions ?? 0),
    messages: (Number(h.messages) || 0).toLocaleString('en-US'),
    tokens: compact(h.outputTokens),
  };
}

export function prepareScreen(sensor, now = new Date(), tz) {
  const a = sensor?.attributes;
  const empty = { sessions: [], today: null, waiting: null, status: null };
  if (!a) return { ...empty, notice: 'waiting for the first data' };
  const sent = a.sent_at ? new Date(a.sent_at) : null;
  if (sent && now - sent > COLLECTOR_STOPPED_MS) {
    return { ...empty, notice: `collector stopped since ${parts(sent, tz).time}` };
  }
  return {
    sessions: prepareSessions(a.sessions, now, Boolean(a.multiMachine)),
    today: prepareToday(a.today, parts(now, tz).day),
    waiting: prepareWaiting(a.sessions, now),
    status: prepareStatus(a.status),
    notice: null,
  };
}
