// Screen logic for claude-code.html. No DOM access: it also runs under Node for the tests.

const SESSION_ACTIVE_MS = 15 * 60 * 1000;
const SESSION_WAITING_MS = 60 * 60 * 1000;
// The collector resends every 60 s; no report for over 3 min means it stopped.
const COLLECTOR_STOPPED_MS = 3 * 60 * 1000;
const CTX_WARNING = 200_000;
const CTX_HIGH = 500_000;
const CTX_WINDOW = 1_000_000;

const parts = (d, tz) => {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: Number(p.hour) };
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
    byHour: t.byHour.map((v, i) => v + (Number(asList(h.byHour)[i]) || 0)),
  }), { sessions: 0, messages: 0, outputTokens: 0, day: todayKey, byHour: new Array(24).fill(0) }) : null;

  const sentAt = (alive.length ? alive : attrs).map((a) => a.sent_at).filter(Boolean)
    .sort((x, y) => ms(y) - ms(x))[0] ?? null;

  const withStatus = attrs.filter((a) => asObject(a.status));
  const status = withStatus.length
    ? asObject(withStatus.reduce((x, y) => (ms(y.sent_at) > ms(x.sent_at) ? y : x)).status) : null;

  return {
    attributes: {
      sessions, today, status, sent_at: sentAt, multiMachine: new Set(alive.map((a) => a.machine ?? '')).size > 1,
      machines: attrs.length > 1
        ? attrs.map((a) => ({ name: a.machine ?? '', online: alive.includes(a) })).sort((x, y) => x.name.localeCompare(y.name))
        : [],
    },
  };
}

function prepareWaiting(sessions, now) {
  const waiting = asList(sessions).filter((s) => s?.state === 'waiting' && now - ms(s.last) <= SESSION_WAITING_MS);
  if (!waiting.length) return null;
  const oldest = waiting.reduce((x, y) => (ms(y.last) < ms(x.last) ? y : x));
  const min = Math.floor((now - ms(oldest.last)) / 60_000);
  return {
    count: waiting.length,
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
  const short = [...degraded, incidents.length ? `${incidents.length} ${incidents.length === 1 ? 'incident' : 'incidents'}` : ''].filter(Boolean).join(' · ');
  if (incidents.length) return { color, short, title: incidents[0].name, detail: [incidents[0].state, ...degraded].filter(Boolean).join(' · ') };
  if (degraded.length) return { color, short, title: degraded.join(', '), detail: 'status.claude.com' };
  return null;
}

function ctxColor(ctx) {
  const n = Number(ctx) || 0;
  if (n >= CTX_HIGH) return 'bad';
  return n >= CTX_WARNING ? 'warn' : 'ok';
}

export function modelFamily(name) {
  const m = /(opus|sonnet|haiku|fable)/i.exec(String(name ?? ''));
  return m ? m[1].toLowerCase() : 'other';
}

const EFFORTS = { low: 'low', medium: 'medium', high: 'high', xhigh: 'extra high', max: 'max' };

function effortOf(e) {
  const text = EFFORTS[e];
  return text ? { text, level: Object.keys(EFFORTS).indexOf(e) + 1 } : null;
}

function prepareSessions(sessions, now, multiMachine) {
  return asList(sessions)
    .filter((s) => s && now - new Date(s.last) <= (s.state === 'waiting' ? SESSION_WAITING_MS : SESSION_ACTIVE_MS))
    .map((s) => ({
      machine: multiMachine ? (s.machine ?? '') : '',
      project: s.project || s.title || 'session', title: s.title ?? '', model: s.model ?? '', state: s.state, text: s.text ?? '',
      family: modelFamily(s.model), effort: effortOf(s.effort),
      ctxText: compact(s.ctx), ctxColor: ctxColor(s.ctx),
      ctxPct: Math.min(100, Math.round(((Number(s.ctx) || 0) / CTX_WINDOW) * 100)),
    }));
}

// Bars of output tokens per hour: height relative to the busiest hour; hours still to come stay blank.
export function hoursOfDay(byHour, currentHour) {
  const v = asList(byHour);
  if (v.length !== 24) return [];
  const max = Math.max(...v.map((x) => Number(x) || 0));
  return v.map((x, i) => ({
    height: max > 0 ? Math.round(((Number(x) || 0) / max) * 100) : 0,
    when: i < currentHour ? 'past' : i === currentHour ? 'now' : 'future',
  }));
}

function prepareToday(h, todayKey, currentHour) {
  h = asObject(h);
  if (!h) return null;
  if (h.day && h.day !== todayKey) return null;
  return {
    sessions: String(h.sessions ?? 0),
    messages: (Number(h.messages) || 0).toLocaleString('en-US'),
    tokens: compact(h.outputTokens),
    hours: hoursOfDay(h.byHour, currentHour),
  };
}

export function prepareScreen(sensor, now = new Date(), tz) {
  const a = sensor?.attributes;
  const empty = { sessions: [], today: null, waiting: null, status: null, counts: { working: 0, waiting: 0 } };
  if (!a) return { ...empty, machines: [], notice: 'waiting for the first data' };
  const machines = asList(a.machines);
  const sent = a.sent_at ? new Date(a.sent_at) : null;
  if (sent && now - sent > COLLECTOR_STOPPED_MS) {
    return { ...empty, machines, notice: `collector stopped since ${parts(sent, tz).time}` };
  }
  const sessions = prepareSessions(a.sessions, now, Boolean(a.multiMachine));
  const counts = { working: 0, waiting: 0 };
  for (const s of sessions) if (s.state in counts) counts[s.state] += 1;
  const nowParts = parts(now, tz);
  return {
    sessions,
    counts,
    machines,
    today: prepareToday(a.today, nowParts.day, nowParts.hour),
    waiting: prepareWaiting(a.sessions, now),
    status: prepareStatus(a.status),
    notice: null,
  };
}
