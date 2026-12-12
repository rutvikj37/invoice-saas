import test from 'node:test';
import assert from 'node:assert/strict';
import { aiScopeSql, aiTargetBranch, branchPromptLines, resolveAiScope } from '../src/services/aiBranchScope.js';
import { systemPrompt } from '../src/services/aiAgentService.js';

const branches = [
  { id: 1, name: 'Head Office', code: 'HO', isHeadOffice: true },
  { id: 2, name: 'Pune', code: 'PUN', isHeadOffice: false },
  { id: 3, name: 'Pune Camp', code: 'PCM', isHeadOffice: false },
  { id: 4, name: 'Surat', code: 'SUR', isHeadOffice: false },
];
const owner = { all: true, branches, active: null, defaultId: null, hoId: 1, multi: true };
const puneStaff = { all: false, branches: [branches[1]], active: null, defaultId: 2, hoId: 1, multi: true };

test('owner with no branch named sees the whole company', () => {
  assert.deepEqual(resolveAiScope(owner, undefined), { ids: null, label: 'All branches', whole: true });
});

test('a named branch is matched by name or code, exact match first', () => {
  assert.deepEqual(resolveAiScope(owner, 'pune').ids, [2]);
  assert.deepEqual(resolveAiScope(owner, 'PCM').ids, [3]);
  assert.deepEqual(resolveAiScope(owner, 'surat branch').ids, [4]);
});

test('ambiguous or unknown branch names return an error for the model', () => {
  const twoPunes = { ...owner, branches: [branches[0], { id: 5, name: 'Pune East', code: 'PE' }, { id: 6, name: 'Pune West', code: 'PW' }] };
  assert.match(resolveAiScope(twoPunes, 'pune').error, /Pune East, Pune West/);
  assert.match(resolveAiScope(owner, 'Delhi').error, /no branch called/);
});

test('a limited user never gets another branch, even by name', () => {
  const s = resolveAiScope(puneStaff, 'Surat');
  assert.ok(s.error);
  assert.match(s.error, /Do not reveal/);
  assert.deepEqual(resolveAiScope(puneStaff, 'all').ids, [2]);
  assert.equal(resolveAiScope(puneStaff, undefined).whole, false);
});

test('the header branch is the default scope', () => {
  assert.deepEqual(resolveAiScope({ ...owner, active: 4 }, undefined).ids, [4]);
  assert.equal(resolveAiScope({ ...owner, active: 4 }, 'all').whole, true);
});

test('SQL filter: head office includes documents without a branch', () => {
  assert.equal(aiScopeSql({ ids: null }, 'branch_id', 1), '');
  assert.equal(aiScopeSql({ ids: [2] }, 's.branch_id', 1), ' AND (s.branch_id IN (2))');
  assert.equal(aiScopeSql({ ids: [1, 2] }, 'branch_id', 1), ' AND (branch_id IN (1,2) OR branch_id IS NULL)');
  assert.equal(aiScopeSql({ ids: ['1 OR 1=1'] }, 'branch_id', 1), ' AND 1 = 0');
});

test('new documents go to the named, header or default branch', () => {
  assert.equal(aiTargetBranch(owner, 'Surat').id, 4);
  assert.equal(aiTargetBranch({ ...owner, active: 2 }).id, 2);
  assert.equal(aiTargetBranch(owner).id, 1);
  assert.equal(aiTargetBranch(puneStaff).id, 2);
  assert.ok(aiTargetBranch(puneStaff, 'Surat').error);
  assert.equal(aiTargetBranch({ ...owner, multi: false }).id, null);
});

test('system prompt lists branches only for multi-branch companies', () => {
  assert.deepEqual(branchPromptLines({ ...owner, multi: false }), []);
  const p = systemPrompt({ legal_name: 'X', state_code: '27' }, puneStaff);
  assert.match(p, /ONLY see these branches: Pune \(PUN\)/);
  assert.doesNotMatch(p, /Surat/);
});
