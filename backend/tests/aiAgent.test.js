import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgent, TOOLS, TOOL_HANDLER_NAMES, systemPrompt } from '../src/services/aiAgentService.js';
import { quickAnswer } from '../src/services/aiQuickAnswer.js';
import { COMPANY, USER, makeFakeRunTool } from './agent/fakeBooks.js';

// ---------------------------------------------------------------- tool schemas
test('every tool the model can see has a handler, and every handler is exposed', () => {
  const declared = TOOLS.map((t) => t.name).sort();
  assert.equal(new Set(declared).size, declared.length, 'duplicate tool names');
  assert.deepEqual(declared, TOOL_HANDLER_NAMES().sort());
});

test('tool schemas are valid: required fields exist, enums are non-empty', () => {
  const walk = (schema, path) => {
    if (schema.type === 'object') {
      for (const r of schema.required || []) assert.ok(schema.properties?.[r], `${path}: required "${r}" not in properties`);
      for (const [k, v] of Object.entries(schema.properties || {})) walk(v, `${path}.${k}`);
    }
    if (schema.type === 'array') walk(schema.items, `${path}[]`);
    if (schema.enum) assert.ok(schema.enum.length > 0, `${path}: empty enum`);
    assert.ok(schema.type, `${path}: missing type`);
  };
  for (const t of TOOLS) {
    assert.ok(t.description?.length > 10, `${t.name}: needs a description`);
    walk(t.parameters, t.name);
  }
});

test('system prompt names the company and forbids claiming a save', () => {
  const p = systemPrompt(COMPANY);
  assert.match(p, /Shree Ganesh Traders/);
  assert.match(p, /Never claim something is saved/);
});

// ---------------------------------------------------------------- agent loop (fake model)
const geminiScript = (steps) => {
  const seen = [];
  let i = 0;
  const callGemini = async (_system, contents) => {
    seen.push(structuredClone(contents));
    return { modelId: 'fake', tokens: 10, content: { role: 'model', parts: steps[Math.min(i++, steps.length - 1)] } };
  };
  return { callGemini, seen };
};
const openaiScript = (steps) => {
  const seen = [];
  let i = 0;
  const callOpenAI = async (messages) => {
    seen.push(structuredClone(messages));
    return { modelId: 'fake', tokens: 7, message: steps[Math.min(i++, steps.length - 1)] };
  };
  return { callOpenAI, seen };
};
const ask = (text) => [{ role: 'user', text }];

test('gemini: tool call result is fed back and the final text is the reply', async () => {
  const { runTool, calls } = makeFakeRunTool();
  const { callGemini, seen } = geminiScript([
    [{ functionCall: { name: 'party_balance', args: { partyName: 'Ramesh' } } }],
    [{ text: 'Ramesh Hardware owes ₹42,500.' }],
  ]);
  const out = await runAgent({ company: COMPANY, user: USER, history: ask('how much does ramesh owe') }, { provider: 'gemini', callGemini, runTool });
  assert.equal(out.reply, 'Ramesh Hardware owes ₹42,500.');
  assert.deepEqual(calls.map((c) => c.name), ['party_balance']);
  assert.equal(out.tokens, 20);
  const fed = seen[1].at(-1).parts[0].functionResponse;
  assert.equal(fed.name, 'party_balance');
  assert.equal(fed.response.balance, 42500);
});

test('gemini: thought parts are never shown to the user', async () => {
  const { runTool } = makeFakeRunTool();
  const { callGemini } = geminiScript([[{ text: 'secret reasoning', thought: true }, { text: 'Hello!' }]]);
  const out = await runAgent({ company: COMPANY, user: USER, history: ask('hi') }, { provider: 'gemini', callGemini, runTool });
  assert.equal(out.reply, 'Hello!');
});

test('openai: proposals are returned as actions and bad JSON args do not crash', async () => {
  const { runTool, calls } = makeFakeRunTool();
  const { callOpenAI, seen } = openaiScript([
    { role: 'assistant', content: null, tool_calls: [{ id: 'a', function: { name: 'propose_expense', arguments: '{"category":"Rent","vendorName":"Landlord","taxableAmount":15000}' } }, { id: 'b', function: { name: 'find_items', arguments: '{not json' } }] },
    { role: 'assistant', content: 'Recorded rent of ₹15,000. You can undo it from the card.' },
  ]);
  const out = await runAgent({ company: COMPANY, user: USER, history: ask('paid rent 15000') }, { provider: 'openai', callOpenAI, runTool });
  assert.equal(out.actions.length, 1);
  assert.equal(out.actions[0].actionType, 'EXPENSE');
  assert.deepEqual(calls[1], { name: 'find_items', args: {}, refused: false });
  const toolMsgs = seen[1].filter((m) => m.role === 'tool').map((m) => m.tool_call_id);
  assert.deepEqual(toolMsgs, ['a', 'b'], 'every tool call gets an answer, in order');
});

test('loop stops after 6 model steps even if the model keeps calling tools', async () => {
  const { runTool, calls } = makeFakeRunTool();
  const { callGemini, seen } = geminiScript([[{ functionCall: { name: 'business_summary', args: {} } }]]);
  const out = await runAgent({ company: COMPANY, user: USER, history: ask('summary') }, { provider: 'gemini', callGemini, runTool });
  assert.equal(seen.length, 6);
  assert.equal(calls.length, 6);
  assert.match(out.reply, /rephrase/);
});

test('empty reply after a proposal falls back to "tap Confirm"', async () => {
  const { runTool } = makeFakeRunTool();
  const { callGemini } = geminiScript([[{ functionCall: { name: 'propose_party', args: { type: 'CUSTOMER', name: 'Kiran' } } }], []]);
  const out = await runAgent({ company: COMPANY, user: USER, history: ask('add customer Kiran') }, { provider: 'gemini', callGemini, runTool });
  assert.match(out.reply, /Confirm/);
});

test('only the last 12 turns are sent, roles are mapped, empty turns dropped', async () => {
  const { runTool } = makeFakeRunTool();
  const { callOpenAI, seen } = openaiScript([{ role: 'assistant', content: 'ok' }]);
  const history = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` }));
  history.splice(15, 0, { role: 'user', text: '' });
  history.push({ role: 'weird', text: 'last' });
  await runAgent({ company: COMPANY, user: USER, history }, { provider: 'openai', callOpenAI, runTool });
  const sent = seen[0].slice(1);
  assert.equal(sent.length, 11);
  assert.deepEqual(sent.at(-1), { role: 'user', content: 'last' });
  assert.ok(sent.every((m) => m.role === 'user' || m.role === 'assistant'));
});

test('no AI provider configured gives a 503', async () => {
  await assert.rejects(runAgent({ company: COMPANY, user: USER, history: ask('hi') }, { provider: null }), (e) => e.status === 503);
});

// ---------------------------------------------------------------- quick answers hand off to the AI
test('quickAnswer leaves actions, follow-ups and Indian scripts to the AI (no DB needed)', async () => {
  for (const text of ['bill Ramesh 10 bags cement same as last time', 'record payment 5000 from Sharma', 'हमें कितना पैसा मिलना है?', 'ગઈકાલે કેટલું વેચાણ થયું?', 'hello there', 'x'.repeat(250)]) {
    assert.equal(await quickAnswer({ company: COMPANY, history: ask(text) }), null, text);
  }
});
