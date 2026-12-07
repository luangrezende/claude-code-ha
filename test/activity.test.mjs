import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSession, applyLine, summarize, todayStats, modelName, toolLabel } from '../src/activity.mjs';

const T0 = Date.parse('2026-11-23T18:00:00Z');
const ts = (sec) => new Date(T0 + sec * 1000).toISOString();
const CWD = 'C:\\work\\my-project';

const user = (sec, extra = {}) => ({ type: 'user', isSidechain: false, cwd: CWD, timestamp: ts(sec), message: { role: 'user', content: 'x' }, ...extra });
const asst = (sec, { id = 'm1', stop = null, tool = null, out = 100, ctx = [2, 1000, 190000], model = 'claude-opus-5-5', side = false } = {}) => ({
  type: 'assistant', isSidechain: side, cwd: CWD, timestamp: ts(sec),
  message: {
    id, model, stop_reason: stop,
    content: tool ? [{ type: 'tool_use', name: tool }] : [{ type: 'text', text: 'hi' }],
    usage: { input_tokens: ctx[0], cache_creation_input_tokens: ctx[1], cache_read_input_tokens: ctx[2], output_tokens: out },
  },
});

const build = (lines) => lines.reduce((s, l) => applyLine(s, l), newSession('a.jsonl'));
const at = (sec) => new Date(T0 + sec * 1000);

test('modelName', () => {
  assert.equal(modelName('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(modelName('claude-fable-5-2'), 'Fable 5.2');
  assert.equal(modelName('claude-sonnet-5-5-20261001'), 'Sonnet 5.5');
  assert.equal(modelName('other'), 'other');
});

test('toolLabel', () => {
  assert.equal(toolLabel('Bash'), 'running command');
  assert.equal(toolLabel('PowerShell'), 'running command');
  assert.equal(toolLabel('Edit'), 'editing file');
  assert.equal(toolLabel('Write'), 'editing file');
  assert.equal(toolLabel('Read'), 'reading file');
  assert.equal(toolLabel('Grep'), 'searching code');
  assert.equal(toolLabel('Agent'), 'running subagent');
  assert.equal(toolLabel('WebSearch'), 'searching the web');
  assert.equal(toolLabel('mcp__playwright__browser_click'), 'using playwright');
  assert.equal(toolLabel('Other'), 'using Other');
});

test('session with a tool in progress', () => {
  const s = build([{ type: 'ai-title', aiTitle: 'Dashboard work' }, user(0), asst(5, { tool: 'Bash' })]);
  const r = summarize(s, at(10));
  assert.deepEqual(
    { project: r.project, title: r.title, model: r.model, state: r.state, text: r.text, ctx: r.ctx },
    { project: 'my-project', title: 'Dashboard work', model: 'Opus 5.5', state: 'working', text: 'running command', ctx: 191002 },
  );
});

test('effort comes from the latest reply: perTurnEffort before effort; none, null', () => {
  assert.equal(summarize(build([user(0), asst(5)]), at(10)).effort, null);
  assert.equal(summarize(build([user(0), { ...asst(5), effort: 'high' }]), at(10)).effort, 'high');
  const s = build([user(0), { ...asst(5), effort: 'high' }, { ...asst(8, { id: 'm2' }), effort: 'high', perTurnEffort: 'low' }]);
  assert.equal(summarize(s, at(10)).effort, 'low');
});

test('long-running tool shows how many minutes', () => {
  const r = summarize(build([user(0), asst(5, { tool: 'WebSearch' })]), at(5 + 190));
  assert.equal(r.text, 'searching the web · 3 min');
  assert.equal(r.state, 'working');
});

test('end of turn becomes waiting for you', () => {
  const r = summarize(build([user(0), asst(5, { stop: 'end_turn' })]), at(60));
  assert.equal(r.state, 'waiting');
  assert.equal(r.text, 'waiting for you');
});

test('after a user message or tool result: thinking', () => {
  const r = summarize(build([user(0), asst(5, { tool: 'Read' }), user(6)]), at(8));
  assert.equal(r.text, 'thinking');
});

test('no end of turn and more than 2 min quiet becomes idle', () => {
  const r = summarize(build([user(0)]), at(200));
  assert.equal(r.state, 'idle');
  assert.equal(r.text, 'idle for 3 min');
});

test('more than 15 min without activity leaves the list', () => {
  assert.equal(summarize(build([user(0), asst(5, { tool: 'Bash' })]), at(5 + 15 * 60 + 1)), null);
});

test('waiting for you stays up to 60 min and says for how long', () => {
  const s = build([user(0), asst(5, { stop: 'end_turn' })]);
  const r = summarize(s, at(5 + 30 * 60));
  assert.equal(r.state, 'waiting');
  assert.equal(r.text, 'waiting for you · 30 min');
  assert.equal(summarize(s, at(5 + 60 * 60 + 1)), null);
});

test('subagent lines change neither state nor model', () => {
  const r = summarize(build([user(0), asst(5, { stop: 'end_turn' }), asst(9, { tool: 'Grep', model: 'claude-haiku-5-5', side: true })]), at(10));
  assert.equal(r.text, 'waiting for you');
  assert.equal(r.model, 'Opus 5.5');
});

test('today: messages deduplicated by id and output tokens use the largest value', () => {
  const s = build([user(0), asst(5, { id: 'a', out: 10 }), asst(6, { id: 'a', out: 120, tool: 'Bash' }), user(7), asst(9, { id: 'b', out: 30, stop: 'end_turn' })]);
  const { byHour, ...today } = todayStats([s], at(20));
  assert.deepEqual(today, { sessions: 1, messages: 2, outputTokens: 150 });
  assert.equal(byHour.length, 24);
  assert.equal(byHour.reduce((a, b) => a + b, 0), 150);
});

test('today ignores earlier days and sessions with no activity today', () => {
  const yesterday = (sec) => new Date(T0 - 86400e3 + sec * 1000).toISOString();
  const old = build([{ ...asst(0, { id: 'v', out: 999 }), timestamp: yesterday(0) }]);
  const fresh = build([asst(0, { id: 'n', out: 5 })]);
  const { byHour, ...today } = todayStats([old, fresh], at(20));
  assert.deepEqual(today, { sessions: 1, messages: 1, outputTokens: 5 });
  assert.equal(byHour.reduce((a, b) => a + b, 0), 5);
});

test('today by hour: tokens land in the local hour the reply started', () => {
  const s = build([asst(0, { id: 'a', out: 10 }), asst(3600, { id: 'b', out: 30 }), asst(3700, { id: 'b', out: 40 })]);
  const { byHour } = todayStats([s], at(3800));
  const h0 = new Date(T0).getHours();
  assert.equal(byHour[h0], 10);
  assert.equal(byHour[(h0 + 1) % 24], 40);
});

test('project is the folder where the session started, not the last cd', () => {
  const r = summarize(build([user(0), { ...user(3), cwd: 'C:\\work\\my-project\\sub\\dir' }]), at(4));
  assert.equal(r.project, 'my-project');
});

test('quick tool without a result for 30 s or more: waiting for approval', () => {
  const s = build([user(0), asst(5, { tool: 'Edit' })]);
  assert.deepEqual([summarize(s, at(20)).state, summarize(s, at(20)).text], ['working', 'editing file']);
  assert.deepEqual([summarize(s, at(35)).state, summarize(s, at(35)).text], ['waiting', 'waiting for approval']);
  assert.equal(summarize(s, at(5 + 180)).text, 'waiting for approval · 3 min');
});

test('waiting for approval stays up to 60 min in the list', () => {
  const s = build([user(0), asst(5, { tool: 'Write' })]);
  assert.equal(summarize(s, at(5 + 40 * 60)).state, 'waiting');
});

test('question from Claude: waiting right away', () => {
  const r = summarize(build([user(0), asst(5, { tool: 'AskUserQuestion' })]), at(8));
  assert.deepEqual([r.state, r.text], ['waiting', 'question for you']);
});

test('command quiet for 2 min or more: command or approval', () => {
  const s = build([user(0), asst(5, { tool: 'Bash' })]);
  assert.equal(summarize(s, at(60)).text, 'running command');
  const r = summarize(s, at(5 + 180));
  assert.deepEqual([r.state, r.text], ['working', 'command or approval · 3 min']);
});

test('long-running subagent and MCP tool keep working', () => {
  assert.equal(summarize(build([user(0), asst(5, { tool: 'Agent' })]), at(5 + 300)).text, 'running subagent · 5 min');
  assert.equal(summarize(build([user(0), asst(5, { tool: 'mcp__playwright__browser_click' })]), at(65)).state, 'working');
});

test('unknown or broken lines do not throw', () => {
  const s = build([{ type: 'queue-operation' }, { type: 'assistant' }, null, user(0)]);
  assert.equal(summarize(s, at(1)).text, 'thinking');
});

test('prompt text and tool arguments never reach the summary', () => {
  const s = build([{ ...user(0), message: { role: 'user', content: 'SECRET-PROMPT' } }, asst(5, { tool: 'Bash' })]);
  assert.ok(!JSON.stringify(summarize(s, at(10))).includes('SECRET-PROMPT'));
});
