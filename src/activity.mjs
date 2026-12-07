// Session activity derived from Claude Code transcript lines (.jsonl).
// Only aggregates are kept (project folder, title, model, context size, state, per-day counters);
// prompt text and command arguments are never stored or sent.

const MIN = 60_000;
export const ACTIVE_WINDOW_MS = 15 * MIN;
export const WAITING_WINDOW_MS = 60 * MIN;
const IDLE_MS = 2 * MIN;
const APPROVAL_MS = 30_000;
// These finish in seconds; without a result after that, they are waiting for approval.
const QUICK_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'Read', 'Grep', 'Glob', 'TodoWrite', 'Skill']);
// These can legitimately run for a long time: after 2 min the text becomes "command or approval".
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);

export function modelName(id) {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(String(id ?? ''));
  if (!m) return String(id ?? '');
  return `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}`;
}

const LABELS = {
  Bash: 'running command', PowerShell: 'running command',
  Edit: 'editing file', Write: 'editing file', NotebookEdit: 'editing file',
  Read: 'reading file', Grep: 'searching code', Glob: 'searching code',
  Agent: 'running subagent', Task: 'running subagent', Workflow: 'running subagents',
  WebSearch: 'searching the web', WebFetch: 'reading web page',
  Skill: 'loading skill', AskUserQuestion: 'asking you', TodoWrite: 'organizing tasks',
};

export function toolLabel(name) {
  if (LABELS[name]) return LABELS[name];
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(name ?? '');
  if (mcp) return `using ${mcp[1].replace(/^claude_ai_/, '').replace(/_/g, ' ')}`;
  return `using ${name}`;
}

// Machine-local day as YYYY-MM-DD (the sv-SE locale formats it that way).
export const localDay = (d) => new Date(d).toLocaleDateString('sv-SE');

export function newSession(file) {
  return { file, project: null, title: null, model: null, effort: null, ctx: 0, last: 0, tail: null, days: {} };
}

const basename = (p) => String(p).split(/[\\/]/).filter(Boolean).pop() ?? null;

export function applyLine(s, l) {
  if (!l || typeof l !== 'object') return s;
  if (l.type === 'ai-title' && l.aiTitle) { s.title = l.aiTitle; return s; }
  if (l.type !== 'user' && l.type !== 'assistant') return s;
  const t = Date.parse(l.timestamp);
  if (!Number.isFinite(t)) return s;

  // A message is logged several times while streaming; the largest output count per id wins.
  if (l.type === 'assistant' && l.message?.id) {
    const day = (s.days[localDay(t)] ??= { output: new Map(), hour: new Map() });
    const out = Number(l.message.usage?.output_tokens) || 0;
    day.output.set(l.message.id, Math.max(day.output.get(l.message.id) ?? 0, out));
    if (!day.hour.has(l.message.id)) day.hour.set(l.message.id, new Date(t).getHours());
  }
  if (l.isSidechain) return s;

  if (l.cwd && !s.project) s.project = basename(l.cwd); // folder where the session started
  if (t >= s.last) {
    s.last = t;
    if (l.type === 'user') {
      s.tail = { type: 'user' };
    } else {
      const m = l.message ?? {};
      const u = m.usage;
      if (u) s.ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (m.model && !m.model.startsWith('<')) s.model = m.model;
      const effort = l.perTurnEffort ?? l.effort;
      if (typeof effort === 'string' && effort) s.effort = effort;
      const tool = (Array.isArray(m.content) ? m.content : []).filter((c) => c?.type === 'tool_use').at(-1);
      s.tail = { type: 'assistant', stop: m.stop_reason ?? null, tool: tool?.name ?? null };
    }
  }
  return s;
}

export function summarize(s, now = new Date()) {
  if (!s.last || !s.tail) return null;
  const age = now - s.last;
  const u = s.tail;
  const tool = u.type === 'assistant' ? u.tool : null;
  const turnEnded = u.type === 'assistant' && !tool && u.stop && u.stop !== 'tool_use';
  // The transcript has no "awaiting approval" marker: a quick tool with no result for 30 s almost
  // always means that. A question to the user is a wait right away.
  const question = tool === 'AskUserQuestion';
  const approval = Boolean(tool) && QUICK_TOOLS.has(tool) && age >= APPROVAL_MS;
  const waiting = turnEnded || question || approval;
  // A session waiting for you stays listed longer: it is a reminder to go back to it.
  if (age > (waiting ? WAITING_WINDOW_MS : ACTIVE_WINDOW_MS)) return null;
  const min = Math.round(age / MIN);
  const elapsed = age >= IDLE_MS ? ` · ${min} min` : '';

  let state; let text;
  if (question) {
    state = 'waiting'; text = `question for you${elapsed}`;
  } else if (approval) {
    state = 'waiting'; text = `waiting for approval${elapsed}`;
  } else if (tool && COMMAND_TOOLS.has(tool) && age >= IDLE_MS) {
    state = 'working'; text = `command or approval${elapsed}`;
  } else if (tool) {
    state = 'working'; text = toolLabel(tool) + elapsed;
  } else if (turnEnded) {
    state = 'waiting'; text = `waiting for you${elapsed}`;
  } else if (age >= IDLE_MS) {
    state = 'idle'; text = `idle for ${min} min`;
  } else {
    state = 'working'; text = u.type === 'user' ? 'thinking' : 'writing';
  }
  return {
    project: s.project, title: s.title, model: s.model ? modelName(s.model) : null, effort: s.effort ?? null,
    state, text, ctx: s.ctx, last: new Date(s.last).toISOString(),
  };
}

export function todayStats(sessions, now = new Date()) {
  const today = localDay(now);
  let n = 0; let messages = 0; let outputTokens = 0;
  const byHour = new Array(24).fill(0);
  for (const s of sessions) {
    const d = s.days[today];
    if (!d || !d.output.size) continue;
    n += 1;
    messages += d.output.size;
    for (const [id, v] of d.output) {
      outputTokens += v;
      byHour[d.hour?.get(id) ?? 0] += v;
    }
  }
  return { sessions: n, messages, outputTokens, byHour };
}
