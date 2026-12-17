#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mzy-mcp-test-'));
const banksDir = path.join(stateDir, 'banks');
const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, env: { ...process.env, MZY_MCP_STATE_DIR: stateDir, MZY_MCP_BANKS_DIR: banksDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', d => { stderr += d; });
const pending = new Map();
let nextId = 1;
const rl = readline.createInterface({ input: child.stdout });
rl.on('line', line => {
  let msg; try { msg = JSON.parse(line); } catch (e) { console.error('non-JSON line from server:', line.slice(0, 200)); return; }
  if (msg.id != null && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); p.resolve(msg); }
});
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('timeout on ' + method)); }, 15000);
    pending.set(id, { resolve: m => { clearTimeout(timer); resolve(m); } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
function notify(method, params) { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); }
async function call(name, args) {
  const msg = await rpc('tools/call', { name, arguments: args || {} });
  assert.ok(msg.result, 'tools/call must return result, got ' + JSON.stringify(msg).slice(0, 300));
  const payload = msg.result.structuredContent || JSON.parse(msg.result.content[0].text);
  return { payload, isError: msg.result.isError };
}
let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; };

(async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  ok(init.result.serverInfo.name === 'mzy-quiz-mcp', 'initialize server name');
  notify('notifications/initialized', {});
  const list = await rpc('tools/list', {});
  const names = list.result.tools.map(t => t.name);
  ok(names.length === 11, '11 tools listed, got ' + names.length + ': ' + names.join(','));
  for (const n of ['bank_overview', 'list_concepts', 'search_questions', 'get_question', 'pick_questions', 'check_answer', 'record_attempt', 'analyze_weakness', 'build_bank', 'import_bank', 'list_banks']) ok(names.includes(n), 'has tool ' + n);
  ok(list.result.tools.every(t => t.inputSchema && t.inputSchema.type === 'object'), 'every tool has object inputSchema');

  let r = await call('bank_overview');
  ok(r.isError === false, 'overview ok');
  ok(r.payload.questionCount === 1383, 'overview count 1383, got ' + r.payload.questionCount);
  ok(r.payload.conceptCount === 680, 'overview concepts 680, got ' + r.payload.conceptCount);
  const mods = Object.fromEntries(r.payload.modules.map(m => [m.module, m.count]));
  ok(mods['导论'] === 52 && mods['马克思主义哲学'] === 753 && mods['马克思主义政治经济学'] === 467 && mods['科学社会主义'] === 111, 'module split 52/753/467/111, got ' + JSON.stringify(mods));

  r = await call('list_concepts', { module: '马克思主义哲学', limit: 5 });
  ok(r.payload.concepts.length === 5 && r.payload.total > 0, 'list_concepts returns 5 of total');
  ok(r.payload.concepts.every(c => c.modules.includes('马克思主义哲学')), 'concepts filtered by module');
  r = await call('list_concepts', { keyword: '普遍联系', limit: 20 });
  ok(r.payload.concepts.some(c => c.name === '普遍联系' && c.questionCount > 0 && c.basis), 'list_concepts finds 普遍联系 with count & basis');

  r = await call('search_questions', { query: '燕子低飞' });
  ok(r.payload.total === 1 && r.payload.questions[0].id === 'MZY-single-0001', 'search finds MZY-single-0001');
  ok(!('answerKeys' in r.payload.questions[0]) && !('analysis' in r.payload.questions[0]), 'quiz view hides answers/analysis');
  r = await call('search_questions', { query: '燕子低飞', includeAnswer: true });
  ok(JSON.stringify(r.payload.questions[0].answerKeys) === '["A"]', 'includeAnswer exposes answerKeys');
  ok(r.payload.questions[0].knowledgePoints[0] === '普遍联系', 'search keeps knowledgePoints');

  r = await call('get_question', { id: 'MZY-single-0001' });
  const q1 = r.payload.question;
  ok(q1.analysis.includes('联系具有普遍性') && q1.textbookQuote.includes('联系的普遍性有三层含义'), 'question analysis & textbookQuote present');
  ok(q1.source.includes('第41页') && q1.conceptEvidence[0].name === '普遍联系', 'question source & conceptEvidence present');
  ok(Array.isArray(q1.answerKeys) && q1.answerKeys[0] === 'A', 'question answerKeys present');

  r = await call('pick_questions', { count: 5, seed: 42 });
  ok(r.payload.questions.length === 5 && new Set(r.payload.questions.map(q => q.id)).size === 5, 'pick 5 unique questions');
  ok(r.payload.questions.every(q => !('answerKeys' in q)), 'pick hides answers by default');
  r = await call('pick_questions', { count: 3, mode: 'weak' });
  ok(r.payload.questions.length === 3 && /尚无作答记录/.test(r.payload.note), 'weak pick notes no attempts yet');

  r = await call('check_answer', { id: 'MZY-single-0001', answers: ['A'] });
  ok(r.payload.correct === true && r.payload.expectedAnswers[0] === 'A' && r.payload.conceptEvidence.length > 0, 'check_answer correct');
  r = await call('check_answer', { id: 'MZY-single-0001', answers: ['B'] });
  ok(r.payload.correct === false, 'check_answer wrong');

  const multiple = await call('search_questions', { type: 'multiple', limit: 1 });
  const mq = multiple.payload.questions[0];
  ok(!!mq, 'find a multiple question');
  const mqFull = (await call('get_question', { id: mq.id })).payload.question;
  // order-insensitive check for multiple
  if (mqFull.answerKeys.length > 1) {
    const reversed = mqFull.answerKeys.slice().reverse();
    ok((await call('check_answer', { id: mq.id, answers: reversed })).payload.correct === true, 'multiple answer order-insensitive');
  }

  r = await call('record_attempt', { questionId: 'MZY-single-0001', answers: ['B'], elapsedMs: 3000 });
  ok(r.payload.recorded.correct === false && r.payload.recorded.questionId === 'MZY-single-0001', 'record wrong attempt');
  ok(r.payload.conceptStats.some(s => s.concept === '普遍联系' && s.wrong === 1 && s.accuracy === 0), 'conceptStats after wrong attempt');
  r = await call('record_attempt', { questionId: 'MZY-single-0001', answers: ['A'] });
  ok(r.payload.recorded.correct === true && r.payload.attemptsForQuestion === 2, 'record right attempt');
  r = await call('record_attempt', { questionId: mq.id, correct: false, elapsedMs: 9000 });
  ok(r.payload.recorded.correct === false, 'record attempt via explicit correct=false');

  r = await call('analyze_weakness', { top: 10 });
  ok(r.payload.gradedAttempts === 3 && r.payload.weakest.length >= 1, 'analyze_weakness sees 3 graded attempts');
  const topWeak = r.payload.weakest[0];
  ok(topWeak.wrong >= 1 && typeof topWeak.weaknessScore === 'number' && topWeak.wrongQuestions.length >= 1, 'weakest has wrong count & drill ids');
  ok(r.payload.tryQuestions.includes('MZY-single-0001'), 'tryQuestions includes wrong question');
  r = await call('analyze_weakness', { by: 'module', top: 5 });
  ok(r.payload.weakest[0].key === '马克思主义哲学', 'module-level weakness top is 哲学');
  ok(r.payload.weakest.reduce((s, g) => s + g.attempts, 0) === 3 && r.payload.weakest[0].wrong >= 1, 'module weakness aggregates attempts=3, wrong=' + r.payload.weakest[0].wrong);
  // inline attempts without stored state
  r = await call('analyze_weakness', { attempts: [{ questionId: 'MZY-single-0001', answers: ['B'] }, { questionId: 'MZY-single-0001', correct: true }], top: 3 });
  ok(r.payload.gradedAttempts === 2 && r.payload.weakest.some(g => g.key === '普遍联系' && g.attempts === 2 && g.wrong === 1), 'analyze_weakness accepts inline attempts');

  r = await call('pick_questions', { mode: 'wrong', count: 5 });
  ok(r.payload.questions.some(q => q.id === 'MZY-single-0001'), 'wrong mode picks recorded wrong question');
  r = await call('pick_questions', { mode: 'weak', count: 5, seed: 7 });
  ok(r.payload.questions.length === 5 && !r.payload.note, 'weak mode works with attempts present');

  r = await call('build_bank', { name: '哲学小测', module: '马克思主义哲学', limit: 10, id: 'philo-quiz' });
  ok(r.payload.ok && r.payload.count === 10 && fs.existsSync(r.payload.file), 'build_bank writes 10-question bank');
  const builtId = r.payload.bankId;
  ok(r.payload.note.includes('已生成并注册'), 'build_bank registers bank: ' + r.payload.note);
  r = await call('list_banks');
  ok(r.payload.banks.some(b => b.id === builtId && b.questionCount === 10), 'list_banks includes built bank');
  r = await call('pick_questions', { bank: builtId, count: 3, seed: 3 });
  ok(r.payload.questions.length === 3, 'pick from built bank');

  r = await call('import_bank', { name: '自定义导入题库', id: 'custom-import', bank: { questions: [
    { type: 'single', question: '自定义题一：实践是检验真理的唯一标准吗？', options: { A: '是', B: '否' }, answer: 'A', analysis: '自定义解析一', knowledgePoints: ['实践标准'] },
    { id: 'my-q2', type: '多选', question: '自定义题二：下列属于辩证法观点的是？', options: [{ key: 'A', text: '联系' }, { key: 'B', text: '发展' }], answerKeys: ['A', 'B'], analysis: '自定义解析二' }
  ] } });
  ok(r.payload.ok && r.payload.count === 2 && r.payload.registered === true && fs.existsSync(r.payload.file), 'import_bank normalizes & saves 2 questions');
  r = await call('search_questions', { bank: 'custom-import', query: '自定义题一' });
  ok(r.payload.total === 1 && r.payload.questions[0].type === 'single' && r.payload.questions[0].options.length === 2, 'imported bank searchable & options normalized');
  r = await call('check_answer', { bank: 'custom-import', id: 'my-q2', answers: ['B', 'A'] });
  ok(r.payload.correct === true && r.payload.explanation === '自定义解析二', 'imported bank check_answer works');

  r = await call('get_question', { id: 'NOPE-9999' });
  ok(r.isError === true && r.payload.ok === false, 'unknown question returns isError');
  r = await call('no_such_tool', {});
  ok(r.isError === true, 'unknown tool returns isError');
  const unknown = await rpc('no/such/method', {});
  ok(unknown.error && unknown.error.code === -32601, 'unknown method returns -32601');

  console.log('MCP smoke test passed (' + passed + ' assertions); state dir=' + stateDir);
  if (stderr.trim()) console.log('server stderr:', stderr.trim().slice(0, 300));
  rl.close(); child.kill();
  setTimeout(() => { try { fs.rmSync(stateDir, { recursive: true, force: true }); } catch (e) {} process.exit(0); }, 200);
})().catch(e => { console.error('MCP smoke test FAILED:', e); console.error('server stderr:', stderr.slice(0, 800)); try { child.kill(); } catch (_) {} process.exit(1); });
