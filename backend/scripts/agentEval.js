#!/usr/bin/env node
/**
 * Live eval of the AI chat agent: sends ~30 typical prompts to the REAL model
 * (Gemini or OpenAI, from .env) and checks which tools it calls and with what
 * arguments. Tools are answered from fake books, so no database is touched.
 *
 *   npm run eval:agent                 all cases
 *   npm run eval:agent -- inv- pay-    only cases whose id starts with these
 *   AI_PROVIDER=openai npm run eval:agent
 *
 * Costs real tokens (roughly 30–90 model calls). Exits 1 if any case fails.
 */
import 'dotenv/config';
import { runAgent } from '../src/services/aiAgentService.js';
import { resolveAiProvider } from '../src/services/geminiInvoiceService.js';
import { CASES } from '../tests/agent/evalCases.js';
import { COMPANY, USER, makeFakeRunTool } from '../tests/agent/fakeBooks.js';

const filters = process.argv.slice(2);
const cases = filters.length ? CASES.filter((c) => filters.some((f) => c.id.startsWith(f))) : CASES;
const provider = resolveAiProvider();
if (!provider) {
  console.error('No AI key set (GEMINI_API_KEY or OPENAI_API_KEY).');
  process.exit(2);
}

function check(c, calls, out) {
  const problems = [];
  const names = calls.map((x) => x.name);
  let pos = 0;
  for (const t of c.tools || []) {
    const at = names.indexOf(t, pos);
    if (at < 0) problems.push(`expected ${t}`);
    else pos = at + 1;
  }
  for (const t of c.never || []) if (names.includes(t)) problems.push(`must not call ${t}`);
  const proposals = calls.filter((x) => x.name.startsWith('propose_') && !x.refused); // a refused attempt (e.g. ambiguous name) is fine
  if (c.noAction && proposals.length) problems.push(`should not propose, called ${proposals.map((p) => p.name).join(', ')}`);
  if (c.args) {
    const target = (c.tools || []).filter((t) => t.startsWith('propose_')).at(-1);
    const hit = calls.filter((x) => x.name === target);
    if (hit.length && !hit.some((x) => { try { return c.args(x.args); } catch { return false; } })) problems.push(`wrong args for ${target}: ${JSON.stringify(hit.at(-1).args)}`);
  }
  if (c.reply && !c.reply.test(out.reply)) problems.push(`reply did not match ${c.reply}`);
  return problems;
}

console.log(`Agent eval — provider ${provider}, ${cases.length} case(s)\n`);
const results = [];
let tokens = 0;
for (const c of cases) {
  const { runTool, calls } = makeFakeRunTool();
  const t0 = Date.now();
  let out;
  let problems;
  try {
    out = await runAgent({ company: COMPANY, user: USER, history: [{ role: 'user', text: c.prompt }] }, { runTool });
    tokens += out.tokens;
    problems = check(c, calls, out);
  } catch (err) {
    out = { reply: '' };
    problems = [`error: ${err.message}`];
  }
  const ms = Date.now() - t0;
  results.push({ c, problems });
  console.log(`${problems.length ? '✗' : '✓'} ${c.id.padEnd(18)} ${String(ms).padStart(5)}ms  ${calls.map((x) => x.name).join(' → ') || '(no tools)'}`);
  for (const p of problems) console.log(`    - ${p}`);
  if (problems.length) console.log(`    reply: ${String(out.reply).slice(0, 160).replace(/\n/g, ' ')}`);
}
const failed = results.filter((r) => r.problems.length);
console.log(`\n${results.length - failed.length}/${results.length} passed · ${tokens.toLocaleString('en-IN')} tokens`);
process.exit(failed.length ? 1 : 0);
