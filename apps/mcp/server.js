#!/usr/bin/env node
'use strict';
/*
 * mzy-quiz-mcp —— 《马克思主义基本原理（2023版）》题库 MCP 服务（零依赖，stdio JSON-RPC 2.0）
 * 数据源默认 ../web/data/mzy-full.json，可用环境变量 MZY_BANK_PATH 指定。
 * 状态（作答记录 / 导入的题库注册表）默认写在同目录 .state/，可用 MZY_MCP_STATE_DIR 指定。
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const DATA_FILE = process.env.MZY_BANK_PATH || path.resolve(__dirname, '../web/data/mzy-full.json');
const STATE_DIR = process.env.MZY_MCP_STATE_DIR || path.resolve(__dirname, '.state');
const BANKS_DIR = process.env.MZY_MCP_BANKS_DIR || path.resolve(__dirname, 'banks');
const SERVER_NAME = 'mzy-quiz-mcp';
const SERVER_VERSION = '1.0.0';
const MODULE_OF_VOLUME = { 0: '导论', 1: '马克思主义哲学', 2: '马克思主义哲学', 3: '马克思主义哲学', 4: '马克思主义政治经济学', 5: '马克思主义政治经济学', 6: '科学社会主义', 7: '科学社会主义' };
const MODULES = ['导论', '马克思主义哲学', '马克思主义政治经济学', '科学社会主义'];

/* ---------- 题库加载与目录 ---------- */
const catalog = []; // {id,name,file,builtIn,questions}
let builtInBank = null;

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (fallback !== undefined) return fallback; throw e; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}
function moduleOf(q) {
  const v = Number(q && q.volume);
  if (Number.isFinite(v) && MODULE_OF_VOLUME[v]) return MODULE_OF_VOLUME[v];
  const t = String((q && (q.volumeTitle || q.topic || q.chapter)) || '');
  if (t.includes('导论')) return '导论';
  if (/第[一二三]章|世界的物质性|实践与认识|人类社会/.test(t)) return '马克思主义哲学';
  if (/第[四五]章|资本主义/.test(t)) return '马克思主义政治经济学';
  if (/第[六七八]章|社会主义|共产主义/.test(t)) return '科学社会主义';
  return '未分类';
}
function chapterOf(q) { return q.volumeTitle || q.topic || q.chapter || ''; }
function initCatalog() {
  const data = readJson(DATA_FILE);
  if (!data || !Array.isArray(data.questions)) throw new Error('题库数据无效：' + DATA_FILE);
  builtInBank = { id: 'mzy-2023', name: (data.meta && data.meta.title) || '马克思主义基本原理（2023版）题库', file: DATA_FILE, builtIn: true, meta: data.meta || {}, questions: data.questions };
  catalog.length = 0;
  catalog.push(builtInBank);
  const registry = readJson(path.join(STATE_DIR, 'registry.json'), { banks: [] });
  for (const entry of registry.banks || []) {
    try {
      const file = path.isAbsolute(entry.file) ? entry.file : path.join(BANKS_DIR, entry.file);
      const bank = readJson(file);
      if (bank && Array.isArray(bank.questions)) catalog.push({ id: entry.id, name: entry.name || (bank.meta && bank.meta.title) || entry.id, file, builtIn: false, meta: bank.meta || {}, questions: bank.questions });
    } catch (e) { process.stderr.write('[mzy-quiz-mcp] 跳过无法读取的已注册题库 ' + entry.id + ': ' + e.message + '\n'); }
  }
}
function getBank(bankId) {
  if (!bankId) return catalog[0];
  const b = catalog.find(x => x.id === bankId || x.name === bankId);
  if (!b) throw new Error('未找到题库：' + bankId + '（可用：' + catalog.map(x => x.id).join(', ') + '）');
  return b;
}
function allQuestions(bankId) {
  const b = getBank(bankId);
  return b.questions.map(q => ({ q, bank: b }));
}
function findQuestion(idOrNumber, bankId) {
  const list = allQuestions(bankId);
  const hit = list.find(({ q }) => String(q.id) === String(idOrNumber)) || list.find(({ q }) => String(q.number) === String(idOrNumber).replace(/^MZY-/, ''));
  return hit || null;
}
function slugId(name) {
  return 'bank-' + String(name || 'unnamed').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) + '-' + Date.now().toString(36);
}

/* ---------- 作答状态 ---------- */
function attemptsFile() { return path.join(STATE_DIR, 'attempts.json'); }
function loadAttempts() { return readJson(attemptsFile(), []); }
function saveAttempts(list) { writeJson(attemptsFile(), list); }

function normalizeAnswers(input) {
  if (input == null) return [];
  const arr = Array.isArray(input) ? input : (typeof input === 'string' ? input.split(/[\s,，、;；]+/) : [input]);
  return arr.map(x => String(x == null ? '' : x).trim()).filter(Boolean).map(x => {
    const s = x.toUpperCase();
    if (['正确', '对', 'TRUE', 'T', '√', 'YES'].includes(s)) return '正确';
    if (['错误', '错', 'FALSE', 'F', '×', 'NO'].includes(s)) return '错误';
    return s;
  });
}
function expectedAnswers(q) {
  const raw = Array.isArray(q.answerKeys) ? q.answerKeys : (Array.isArray(q.answer) ? q.answer : (q.answer == null ? [] : [q.answer]));
  return normalizeAnswers(raw);
}
function isCorrect(q, answers) {
  const got = normalizeAnswers(answers).slice().sort();
  const exp = expectedAnswers(q).slice().sort();
  if (!exp.length) return false;
  if (got.length !== exp.length) return false;
  return got.every((v, i) => v === exp[i]);
}
function gradeAttempt(a, lookup) {
  const out = { ...a };
  if (typeof out.correct !== 'boolean') {
    const q = (lookup && lookup.get(String(out.questionId))) || (findQuestion(out.questionId) && findQuestion(out.questionId).q);
    if (q && out.answers != null) out.correct = isCorrect(q, out.answers);
    else out.correct = null;
  }
  return out;
}

/* ---------- 概念索引 ---------- */
function conceptIndex(bankId) {
  const map = new Map();
  for (const { q, bank } of allQuestions(bankId)) {
    const names = Array.isArray(q.knowledgePoints) ? q.knowledgePoints.filter(Boolean) : [];
    const ev = Array.isArray(q.conceptEvidence) ? q.conceptEvidence : [];
    for (const name of names) {
      if (!map.has(name)) map.set(name, { name, bankId: bank.id, questionCount: 0, questionIds: [], chapters: new Set(), modules: new Set(), knowledgeKeys: new Set(), knowledgePaths: new Set(), basis: '' });
      const c = map.get(name);
      c.questionCount++;
      c.questionIds.push(q.id);
      if (chapterOf(q)) c.chapters.add(chapterOf(q));
      c.modules.add(moduleOf(q));
      if (q.knowledgeKey) c.knowledgeKeys.add(q.knowledgeKey);
      if (q.knowledgePath) c.knowledgePaths.add(q.knowledgePath);
      if (!c.basis) { const e = ev.find(x => x.name === name); if (e && e.basis) c.basis = e.basis; }
    }
  }
  return [...map.values()].map(c => ({ ...c, chapters: [...c.chapters], modules: [...c.modules], knowledgeKeys: [...c.knowledgeKeys], knowledgePaths: [...c.knowledgePaths] }));
}

/* ---------- 题目输出 ---------- */
function quizView(q, bankId, includeAnswer) {
  const full = {
    id: q.id, number: q.number, bankId, type: q.type, typeLabel: q.typeLabel, module: moduleOf(q), chapter: chapterOf(q),
    question: q.question, options: q.options || [], knowledgePoints: q.knowledgePoints || [], knowledgePath: q.knowledgePath || '', knowledgeKey: q.knowledgeKey || '',
    category: q.category || '', score: q.score, source: q.source || ''
  };
  if (!includeAnswer) return full;
  return {
    ...full,
    answerKeys: expectedAnswers(q), answerText: q.answerText || [], analysis: q.analysis || '',
    textbookQuote: q.textbookQuote || '', conceptEvidence: q.conceptEvidence || [], tags: q.tags || []
  };
}
function filterQuestions(args, bankId) {
  const m = args || {};
  const module = m.module ? String(m.module) : '';
  const chapter = m.chapter ? String(m.chapter) : '';
  const concept = m.concept ? String(m.concept) : '';
  const type = m.type ? String(m.type) : '';
  const knowledgeKey = m.knowledgeKey ? String(m.knowledgeKey) : '';
  return allQuestions(bankId).filter(({ q }) => {
    if (module && moduleOf(q) !== module) return false;
    if (chapter && !chapterOf(q).includes(chapter)) return false;
    if (type && q.type !== type) return false;
    if (knowledgeKey && q.knowledgeKey !== knowledgeKey) return false;
    if (concept) {
      const names = Array.isArray(q.knowledgePoints) ? q.knowledgePoints : [];
      const path = q.knowledgePath || '';
      if (!names.includes(concept) && !names.some(n => n.includes(concept)) && !path.includes(concept) && !(q.category || '').includes(concept)) return false;
    }
    return true;
  });
}
function searchText(q) {
  return [q.question, (q.options || []).map(o => (o.text || '') + ' ' + (o.key || '')).join(' '), (q.knowledgePoints || []).join(' '), q.category || '', q.knowledgePath || '', q.source || ''].join('\n').toLowerCase();
}

/* ---------- 薄弱分析 ---------- */
function analyzeWeakness(args) {
  const a = args || {};
  const by = ['concept', 'chapter', 'module', 'question'].includes(a.by) ? a.by : 'concept';
  const source = Array.isArray(a.attempts) ? a.attempts : loadAttempts();
  const lookup = new Map();
  for (const { q } of allQuestions(a.bank)) lookup.set(String(q.id), q);
  const graded = source.map(x => gradeAttempt(x, lookup)).filter(x => x.correct === true || x.correct === false);
  const groups = new Map();
  for (const att of graded) {
    const q = lookup.get(String(att.questionId));
    if (!q) continue;
    if (a.module && moduleOf(q) !== a.module) continue;
    if (a.chapter && !chapterOf(q).includes(a.chapter)) continue;
    let keys;
    if (by === 'concept') { const kps = (q.knowledgePoints || []).filter(Boolean); keys = kps.length ? kps : ['未标注概念']; }
    else if (by === 'chapter') keys = [chapterOf(q) || '未分章'];
    else if (by === 'module') keys = [moduleOf(q)];
    else keys = [String(q.id)];
    for (const key of keys) {
      if (!groups.has(key)) groups.set(key, { key, label: key, attempts: 0, correct: 0, wrong: 0, uniqueQuestions: new Set(), wrongQuestions: new Set(), concepts: new Set(), lastAt: '' });
      const g = groups.get(key);
      g.attempts++; if (att.correct) g.correct++; else { g.wrong++; g.wrongQuestions.add(q.id); }
      g.uniqueQuestions.add(q.id);
      for (const n of (q.knowledgePoints || [])) g.concepts.add(n);
      if (att.at && String(att.at) > g.lastAt) g.lastAt = String(att.at);
      if (by === 'question') { g.label = String(q.question || '').slice(0, 60); g.questionId = q.id; g.number = q.number; g.chapter = chapterOf(q); g.knowledgePoints = q.knowledgePoints || []; }
    }
  }
  const minAttempts = Math.max(1, Number(a.minAttempts) || 1);
  const ranked = [...groups.values()].filter(g => g.attempts >= minAttempts).map(g => {
    const accuracy = g.correct / g.attempts;
    const weaknessScore = g.wrong * 2 + (1 - accuracy);
    return { key: g.key, label: g.label, questionId: g.questionId, number: g.number, chapter: g.chapter, knowledgePoints: g.knowledgePoints, attempts: g.attempts, correct: g.correct, wrong: g.wrong, accuracy: Math.round(accuracy * 1000) / 10, uniqueQuestions: g.uniqueQuestions.size, wrongQuestions: [...g.wrongQuestions], concepts: [...g.concepts], lastAt: g.lastAt, weaknessScore: Math.round(weaknessScore * 100) / 100 };
  }).sort((x, y) => y.weaknessScore - x.weaknessScore || y.wrong - x.wrong || x.accuracy - y.accuracy);
  const top = Math.min(200, Math.max(1, Number(a.top) || 20));
  return {
    ok: true, by, gradedAttempts: graded.length, groupsCount: ranked.length,
    formula: 'weaknessScore = wrong * 2 + (1 - accuracy)；同分按错题数降序、正确率升序',
    weakest: ranked.slice(0, top),
    tryQuestions: ranked.slice(0, Math.min(5, top)).flatMap(g => g.wrongQuestions).filter((v, i, arr) => arr.indexOf(v) === i).slice(0, 20)
  };
}

/* ---------- 组卷 / 建库 / 导入 ---------- */
function normalizeImportedQuestion(raw, index, prefix) {
  const q = raw && typeof raw === 'object' ? raw : {};
  const stem = String(q.question || q.stem || q.title || '').trim();
  if (!stem) throw new Error('第 ' + (index + 1) + ' 题缺少 question（题干）');
  const typeRaw = String(q.type || q.typeLabel || 'single').toLowerCase();
  const type = /多选|multiple|multi|checkbox/.test(typeRaw) ? 'multiple' : /判断|judge|true_false|tf/.test(typeRaw) ? 'judge' : /填空|blank|fill/.test(typeRaw) ? 'blank' : /简答|short|essay|subjective/.test(typeRaw) ? 'short' : 'single';
  let options = [];
  if (Array.isArray(q.options)) options = q.options.map((o, i) => typeof o === 'string' ? { key: String.fromCharCode(65 + i), text: o } : { key: String(o.key || String.fromCharCode(65 + i)).trim().toUpperCase(), text: String(o.text || '').trim() }).filter(o => o.text);
  else if (q.options && typeof q.options === 'object') options = Object.keys(q.options).map(k => ({ key: k.trim().toUpperCase(), text: String(q.options[k] || '').trim() })).filter(o => o.text);
  let answerKeys = q.answerKeys != null ? q.answerKeys : (q.answer != null ? q.answer : (q.answers != null ? q.answers : []));
  answerKeys = normalizeAnswers(answerKeys);
  const out = {
    id: q.id ? String(q.id) : prefix + '-' + String(index + 1).padStart(4, '0'), number: Number(q.number) || index + 1, type,
    typeLabel: q.typeLabel || ({ single: '单选题', multiple: '多选题', judge: '判断题', blank: '填空题', short: '简答题' }[type]),
    question: stem, options, answerKeys, answerText: Array.isArray(q.answerText) ? q.answerText : options.filter(o => answerKeys.includes(o.key)).map(o => o.text),
    analysis: String(q.analysis || q.explanation || ''), knowledgePoints: Array.isArray(q.knowledgePoints) ? q.knowledgePoints.filter(Boolean) : [],
    conceptEvidence: Array.isArray(q.conceptEvidence) ? q.conceptEvidence.filter(e => e && e.name) : [], tags: Array.isArray(q.tags) ? q.tags : [],
    source: q.source || '', textbookQuote: q.textbookQuote || '', knowledgeKey: q.knowledgeKey || '', knowledgePath: q.knowledgePath || '',
    volume: q.volume == null ? '' : q.volume, volumeTitle: q.volumeTitle || q.topic || q.chapter || '', topic: q.topic || q.chapter || '', category: q.category || q.group || '', score: Number(q.score) || (type === 'multiple' ? 2 : 1)
  };
  return out;
}
function buildBankFile(args) {
  const a = args || {};
  const name = String(a.name || '未命名题库').trim();
  if (!name) throw new Error('name 不能为空');
  let questions;
  if (Array.isArray(a.questionIds) && a.questionIds.length) {
    questions = a.questionIds.map(id => { const hit = findQuestion(id, a.sourceBank); if (!hit) throw new Error('未找到题目：' + id); return hit.q; });
    questions = questions.map(q => ({ ...q }));
  } else if (Array.isArray(a.questions) && a.questions.length) {
    questions = a.questions.map((q, i) => normalizeImportedQuestion(q, i, 'CUSTOM'));
  } else {
    const filtered = filterQuestions({ module: a.module, chapter: a.chapter, concept: a.concept, type: a.type, knowledgeKey: a.knowledgeKey }, a.sourceBank);
    const limit = Math.max(1, Math.min(2000, Number(a.limit) || 50));
    questions = [];
    const used = new Set();
    let cursor = Number.isFinite(Number(a.offset)) ? Math.max(0, Number(a.offset)) : 0;
    if (!limit && !filtered.length) throw new Error('筛选条件下没有题目');
    for (let i = 0; i < filtered.length && questions.length < limit; i++) {
      const { q } = filtered[(i) % filtered.length];
      if (used.has(q.id)) continue; used.add(q.id); questions.push({ ...q });
    }
    if (!questions.length) throw new Error('筛选条件下没有题目');
  }
  const out = {
    meta: { title: name, questionCount: questions.length, volumes: new Set(questions.map(q => q.volume)).size, sourceNote: a.sourceNote || ('由 mzy-quiz-mcp 于 ' + new Date().toISOString() + ' 生成'), chapters: [...new Set(questions.map(q => chapterOf(q)).filter(Boolean))], generatedAt: new Date().toISOString() },
    questions
  };
  const file = a.outputPath ? path.resolve(String(a.outputPath)) : path.join(BANKS_DIR, (a.id ? String(a.id).replace(/[^\w.-]+/g, '_') : slugId(name)) + '.json');
  writeJson(file, out);
  return { name, file, count: questions.length };
}
function registerBank(bank, file) {
  const registryFile = path.join(STATE_DIR, 'registry.json');
  const registry = readJson(registryFile, { banks: [] });
  const entry = { id: bank.id, name: bank.name, file: path.isAbsolute(file) ? file : path.basename(file) };
  registry.banks = (registry.banks || []).filter(b => b.id !== bank.id).concat([entry]);
  writeJson(registryFile, registry);
}

/* ---------- 工具定义 ---------- */
const TOOLS = [
  {
    name: 'bank_overview',
    description: '查看题库总览：题量、三模块（哲学/政治经济学/科学社会主义）、章节分布、题型分布、概念数、可用题库列表。',
    inputSchema: { type: 'object', properties: { bank: { type: 'string', description: '题库 id（默认内置马原题库 mzy-2023）' } } },
    handler(a) {
      const bank = getBank(a && a.bank);
      const qs = bank.questions;
      const byModule = {}, byChapter = {}, byType = {}, concepts = new Set();
      for (const q of qs) {
        byModule[moduleOf(q)] = (byModule[moduleOf(q)] || 0) + 1;
        byChapter[chapterOf(q)] = (byChapter[chapterOf(q)] || 0) + 1;
        byType[q.type] = (byType[q.type] || 0) + 1;
        for (const k of q.knowledgePoints || []) concepts.add(k);
      }
      return { ok: true, bankId: bank.id, title: bank.name, questionCount: qs.length, conceptCount: concepts.size, modules: MODULES.map(m => ({ module: m, count: byModule[m] || 0 })), chapters: Object.entries(byChapter).map(([chapter, count]) => ({ chapter, module: moduleOf(qs.find(q => chapterOf(q) === chapter)), count })), types: byType, banks: catalog.map(b => ({ id: b.id, name: b.name, questionCount: b.questions.length, builtIn: b.builtIn })) };
    }
  },
  {
    name: 'list_concepts',
    description: '列出概念级知识点（每题挂 1–4 个概念，含概念依据教材原句与所属章节/模块）。可按 module、chapter、keyword 过滤。',
    inputSchema: { type: 'object', properties: { module: { type: 'string', description: '导论 / 马克思主义哲学 / 马克思主义政治经济学 / 科学社会主义' }, chapter: { type: 'string', description: '章节关键词' }, keyword: { type: 'string', description: '概念名关键词' }, bank: { type: 'string' }, limit: { type: 'integer', description: '默认 100，最大 1000' }, offset: { type: 'integer' } } },
    handler(a) {
      const m = a || {};
      const list = conceptIndex(m.bank).filter(c => {
        if (m.module && !c.modules.includes(m.module)) return false;
        if (m.chapter && !c.chapters.some(ch => ch.includes(m.chapter))) return false;
        if (m.keyword && !c.name.includes(m.keyword)) return false;
        return true;
      }).sort((x, y) => y.questionCount - x.questionCount || x.name.localeCompare(y.name, 'zh'));
      const limit = Math.min(1000, Math.max(1, Number(m.limit) || 100));
      const offset = Math.max(0, Number(m.offset) || 0);
      return { ok: true, total: list.length, offset, limit, concepts: list.slice(offset, offset + limit).map(c => ({ name: c.name, questionCount: c.questionCount, modules: c.modules, chapters: c.chapters, basis: c.basis, knowledgeKeys: c.knowledgeKeys.slice(0, 3), knowledgePaths: c.knowledgePaths.slice(0, 2) })) };
    }
  },
  {
    name: 'search_questions',
    description: '搜索题库：按关键词（题干/选项/概念）与 module、chapter、concept、type、knowledgeKey 过滤；默认不含答案，includeAnswer=true 时带答案解析与教材依据。',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, module: { type: 'string' }, chapter: { type: 'string' }, concept: { type: 'string' }, type: { type: 'string', enum: ['single', 'multiple', 'judge', 'blank', 'short'] }, knowledgeKey: { type: 'string' }, bank: { type: 'string' }, includeAnswer: { type: 'boolean' }, limit: { type: 'integer', description: '默认 10，最大 100' }, offset: { type: 'integer' } } },
    handler(a) {
      const m = a || {};
      let list = filterQuestions(m, m.bank);
      if (m.query) { const needle = String(m.query).trim().toLowerCase(); list = list.filter(({ q }) => searchText(q).includes(needle)); }
      const limit = Math.min(100, Math.max(1, Number(m.limit) || 10));
      const offset = Math.max(0, Number(m.offset) || 0);
      return { ok: true, total: list.length, offset, limit, questions: list.slice(offset, offset + limit).map(({ q, bank }) => quizView(q, bank.id, !!m.includeAnswer)) };
    }
  },
  {
    name: 'get_question',
    description: '按题目 id（如 MZY-single-0001）、number 或题库内序号取一道题完整内容：题干、选项、答案、解析、教材原文、概念标签与概念依据。',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string', description: '题目 id 或题号' }, number: { type: 'integer', description: '题号（当 id 不传时可用）' }, bank: { type: 'string' }, includeAnswer: { type: 'boolean', description: '默认 true' } } },
    handler(a) {
      const m = a || {};
      const key = m.id != null ? m.id : m.number;
      if (key == null || key === '') throw new Error('需要 id 或 number');
      const hit = findQuestion(key, m.bank);
      if (!hit) throw new Error('未找到题目：' + key);
      const view = quizView(hit.q, hit.bank.id, m.includeAnswer !== false);
      if (m.includeAnswer !== false) view.knowledgePath = hit.q.knowledgePath || view.knowledgePath;
      return { ok: true, question: view };
    }
  },
  {
    name: 'pick_questions',
    description: '出题/组卷：按题量随机抽题，或按薄弱（mode=weak）、未做（new）、错题（wrong）加权抽题；可按 module/chapter/concept/type 限定。默认返回不含答案的题目。',
    inputSchema: { type: 'object', properties: { count: { type: 'integer', description: '题量 1–50，默认 10' }, mode: { type: 'string', enum: ['random', 'weak', 'new', 'wrong'], description: '默认 random' }, module: { type: 'string' }, chapter: { type: 'string' }, concept: { type: 'string' }, type: { type: 'string' }, bank: { type: 'string' }, excludeIds: { type: 'array', items: { type: 'string' } }, includeAnswer: { type: 'boolean' }, seed: { type: 'integer', description: '可选随机种子，便于复现组卷' } } },
    handler(a) {
      const m = a || {};
      const mode = ['random', 'weak', 'new', 'wrong'].includes(m.mode) ? m.mode : 'random';
      const count = Math.min(50, Math.max(1, Number(m.count) || 10));
      const exclude = new Set((m.excludeIds || []).map(String));
      let pool = filterQuestions(m, m.bank).map(x => ({ q: x.q, bank: x.bank }));
      if (exclude.size) pool = pool.filter(({ q }) => !exclude.has(String(q.id)));
      const attempts = loadAttempts();
      const attemptByQ = new Map();
      for (const att of attempts) { const k = String(att.questionId); if (!attemptByQ.has(k)) attemptByQ.set(k, []); attemptByQ.get(k).push(att); }
      let note = '';
      if (mode === 'wrong') {
        const wrongSet = new Set(attempts.filter(x => x.correct === false).map(x => String(x.questionId)));
        pool = pool.filter(({ q }) => wrongSet.has(String(q.id)));
        if (!pool.length) return { ok: true, mode, count: 0, questions: [], note: '暂无错题记录（可先调用 record_attempt 记录作答，或传入自定义作答数据到 analyze_weakness）' };
      }
      const weakByConcept = new Map(analyzeWeakness({ by: 'concept', top: 200, bank: m.bank }).weakest.map(g => [g.key, g.weaknessScore]));
      const maxWeak = Math.max(1, ...weakByConcept.values());
      const weightOf = ({ q }) => {
        if (mode === 'random') return 1;
        if (mode === 'new') return attemptByQ.has(String(q.id)) ? 0.25 : 3;
        if (mode === 'wrong') return 1 + (attemptByQ.get(String(q.id)) || []).filter(x => x.correct === false).length;
        const kps = (q.knowledgePoints || []).filter(Boolean);
        const base = kps.length ? kps.reduce((s, k) => s + (weakByConcept.get(k) || 0), 0) / kps.length : 0;
        const attempted = attemptByQ.has(String(q.id));
        const unseenBonus = attempted ? 0 : 0.5;
        return 1 + 3 * (base / maxWeak) + unseenBonus;
      };
      let rng = Math.random;
      if (Number.isFinite(Number(m.seed))) { let s = (Number(m.seed) >>> 0) || 1; rng = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
      const chosen = [];
      const items = pool.slice();
      while (chosen.length < count && items.length) {
        const weights = items.map(weightOf);
        const total = weights.reduce((s, w) => s + w, 0);
        let r = rng() * total, idx = 0;
        for (; idx < items.length - 1; idx++) { r -= weights[idx]; if (r <= 0) break; }
        chosen.push(items.splice(idx, 1)[0]);
      }
      if (mode === 'weak' && !attempts.length) note = '尚无作答记录，本次按随机抽取；先用 record_attempt 记录作答后 weak 模式才会按薄弱概念加权。';
      return { ok: true, mode, count: chosen.length, poolSize: pool.length, note, questions: chosen.map(({ q, bank }) => quizView(q, bank.id, !!m.includeAnswer)) };
    }
  },
  {
    name: 'check_answer',
    description: '判分并返回答案解析、教材原文与概念依据（多选题按字母集合比较，顺序无关）。',
    inputSchema: { type: 'object', required: ['id', 'answers'], properties: { id: { type: 'string' }, answers: { type: 'array', items: { type: 'string' }, description: '答案字母数组，如 ["A"] 或 ["A","C"]' }, bank: { type: 'string' } } },
    handler(a) {
      const m = a || {};
      const hit = findQuestion(m.id, m.bank);
      if (!hit) throw new Error('未找到题目：' + (m.id == null ? '(空)' : m.id));
      const q = hit.q, correct = isCorrect(q, m.answers);
      return { ok: true, questionId: q.id, correct, yourAnswers: normalizeAnswers(m.answers), expectedAnswers: expectedAnswers(q), explanation: q.analysis || '', conceptEvidence: q.conceptEvidence || [], knowledgePoints: q.knowledgePoints || [], source: q.source || '', textbookQuote: q.textbookQuote || '' };
    }
  },
  {
    name: 'record_attempt',
    description: '记录一次作答（questionId + answers 自动判分，或直接给 correct 布尔值），写入本地作答记录，供薄弱分析与出题使用。',
    inputSchema: { type: 'object', required: ['questionId'], properties: { questionId: { type: 'string' }, answers: { type: 'array', items: { type: 'string' } }, correct: { type: 'boolean', description: '不传且有 answers 时自动判分' }, elapsedMs: { type: 'number' }, at: { type: 'string', description: 'ISO 时间，默认当前时间' }, source: { type: 'string' }, bank: { type: 'string' } } },
    handler(a) {
      const m = a || {};
      const hit = findQuestion(m.questionId, m.bank);
      if (!hit) throw new Error('未找到题目：' + m.questionId);
      const q = hit.q;
      let correct = typeof m.correct === 'boolean' ? m.correct : null;
      if (correct === null) { if (m.answers == null) throw new Error('需要 answers 或 correct'); correct = isCorrect(q, m.answers); }
      const rec = { questionId: q.id, bank: hit.bank.id, answers: normalizeAnswers(m.answers), correct, elapsedMs: Number(m.elapsedMs) || null, at: m.at || new Date().toISOString(), source: m.source || 'mcp' };
      if (m.elapsedMs == null) delete rec.elapsedMs;
      const list = loadAttempts(); list.push(rec); saveAttempts(list);
      const mine = list.filter(x => String(x.questionId) === String(q.id));
      const stat = analyzeWeakness({ attempts: mine, by: 'concept', top: 20 });
      return { ok: true, recorded: { ...rec, explanation: q.analysis || '' }, attemptsForQuestion: mine.length, conceptStats: stat.weakest.map(g => ({ concept: g.key, attempts: g.attempts, wrong: g.wrong, accuracy: g.accuracy })) };
    }
  },
  {
    name: 'analyze_weakness',
    description: '错题知识点薄弱分析：按概念（默认）/章节/模块/题目聚合作答记录，给出错题数、正确率、薄弱度排序与建议重练的题目。可直接传 attempts 数组，不传则用 record_attempt 累积的记录。',
    inputSchema: { type: 'object', properties: { attempts: { type: 'array', items: { type: 'object', properties: { questionId: { type: 'string' }, answers: { type: 'array', items: { type: 'string' } }, correct: { type: 'boolean' }, at: { type: 'string' }, elapsedMs: { type: 'number' } } }, description: '自定义作答列表（与网页学习记录 details 兼容的最小字段：questionId/answers 或 questionId/correct）' }, by: { type: 'string', enum: ['concept', 'chapter', 'module', 'question'], description: '默认 concept' }, module: { type: 'string' }, chapter: { type: 'string' }, bank: { type: 'string' }, top: { type: 'integer', description: '默认 20，最大 200' }, minAttempts: { type: 'integer', description: '最少作答次数，默认 1' } } },
    handler(a) { return analyzeWeakness(a); }
  },
  {
    name: 'build_bank',
    description: '建库/组卷：按题库题目 id 列表、自定义题目数组，或按 module/chapter/concept/type 筛选生成新的 shiroha 兼容题库 JSON 文件（{meta, questions[]}，可直接在刷题 App 中导入）。',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: '新题库标题' }, questionIds: { type: 'array', items: { type: 'string' }, description: '从 sourceBank 选取的题目 id' }, questions: { type: 'array', items: { type: 'object' }, description: '自定义题目：{type,question,options,answer/answerKeys,analysis,knowledgePoints,...}' }, module: { type: 'string' }, chapter: { type: 'string' }, concept: { type: 'string' }, type: { type: 'string' }, knowledgeKey: { type: 'string' }, limit: { type: 'integer', description: '筛选建库时的题量上限，默认 50，最大 2000' }, sourceBank: { type: 'string' }, outputPath: { type: 'string', description: '可选输出路径（默认 apps/mcp/banks/ 下）' }, id: { type: 'string' }, sourceNote: { type: 'string' } } },
    handler(a) {
      const m = a || {};
      if (!m.name) throw new Error('需要题库标题 name');
      const built = buildBankFile(m);
      let bankId = m.id || slugId(m.name);
      try {
        const data = readJson(built.file);
        bankId = built.file ? path.basename(built.file).replace(/\.json$/i, '') : bankId;
        const bank = { id: bankId, name: built.name, file: built.file, builtIn: false, meta: data.meta || {}, questions: data.questions };
        catalog.push(bank);
        return { ok: true, bankId, name: built.name, count: built.count, file: built.file, note: '已生成并注册到当前 MCP 会话（若不需持久注册请重启服务）。题库 JSON 可在刷题 App 的「导入题库」中直接导入。' };
      } catch (e) { return { ok: true, bankId, name: built.name, count: built.count, file: built.file, note: '文件已生成，但注册失败：' + e.message }; }
    }
  },
  {
    name: 'import_bank',
    description: '导入外部题库（传入 bank 对象或 JSON 文件路径）：校验并规范化为 shiroha 题库格式，保存到 apps/mcp/banks/ 并可注册到 MCP 目录供搜索/出题/导入刷题 App 使用。',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string', description: '题库标题' }, bank: { type: 'object', description: '题库对象：{meta?, questions[]} 或 {questions[]}，也可是题目数组' }, file: { type: 'string', description: '题库 JSON 文件路径（与 bank 二选一）' }, id: { type: 'string', description: '可选题库 id' }, outputPath: { type: 'string' }, register: { type: 'boolean', description: '是否写入注册表，默认 true' } } },
    handler(a) {
      const m = a || {};
      if (!m.name) throw new Error('需要题库标题 name');
      let raw;
      if (m.bank != null) raw = m.bank;
      else if (m.file) raw = readJson(path.resolve(String(m.file)));
      else throw new Error('需要 bank 对象或 file 路径');
      const questionsRaw = Array.isArray(raw) ? raw : (Array.isArray(raw.questions) ? raw.questions : null);
      if (!questionsRaw || !questionsRaw.length) throw new Error('导入内容中没有 questions 题目数组');
      const id = m.id || slugId(m.name);
      const questions = questionsRaw.map((q, i) => normalizeImportedQuestion(q, i, id.toUpperCase().slice(0, 8)));
      const used = new Set();
      for (const q of questions) { let base = String(q.id), n = 1; while (used.has(q.id)) q.id = base + '-' + (++n); used.add(q.id); }
      const meta = { title: m.name, questionCount: questions.length, volumes: new Set(questions.map(q => q.volume)).size, sourceNote: (raw && raw.meta && raw.meta.sourceNote) || ('由 mzy-quiz-mcp 导入于 ' + new Date().toISOString()), chapters: [...new Set(questions.map(q => chapterOf(q)).filter(Boolean))], generatedAt: new Date().toISOString() };
      const file = m.outputPath ? path.resolve(String(m.outputPath)) : path.join(BANKS_DIR, id.replace(/[^\w.-]+/g, '_') + '.json');
      writeJson(file, { meta, questions });
      const bank = { id, name: m.name, file, builtIn: false, meta, questions };
      catalog.push(bank);
      if (m.register !== false) registerBank(bank, file);
      return { ok: true, bankId: id, name: m.name, count: questions.length, file, registered: m.register !== false, sample: questions.slice(0, 2).map(q => quizView(q, id, false)) };
    }
  },
  {
    name: 'list_banks',
    description: '列出当前 MCP 可用的全部题库（内置马原题库 + build_bank/import_bank 生成或导入的题库）。',
    inputSchema: { type: 'object', properties: {} },
    handler() { return { ok: true, banks: catalog.map(b => ({ id: b.id, name: b.name, questionCount: b.questions.length, builtIn: b.builtIn, file: b.file })) }; }
  }
];
const TOOL_MAP = new Map(TOOLS.map(t => [t.name, t]));

/* ---------- JSON-RPC over stdio ---------- */
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  try {
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: SERVER_NAME, version: SERVER_VERSION }, instructions: '马原 2023 版题库（1383 题/680 概念）MCP：search_questions / get_question / pick_questions 出题，check_answer 判分，record_attempt + analyze_weakness 做概念级薄弱分析，build_bank / import_bank 建库导入。' } };
    }
    if (method && String(method).startsWith('notifications/')) return undefined;
    if (method === 'ping') return isNotification ? undefined : { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } };
    if (method === 'tools/call') {
      const name = params && params.name;
      const tool = TOOL_MAP.get(name);
      if (!tool) return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: '未知工具：' + name }) }], isError: true } };
      try {
        const result = await tool.handler(params.arguments || {});
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false } };
      } catch (e) {
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: e.message || String(e) }) }], isError: true } };
      }
    }
    if (isNotification) return undefined;
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
  } catch (e) {
    if (isNotification) return undefined;
    return { jsonrpc: '2.0', id, error: { code: -32603, message: e.message || String(e) } };
  }
}
function start() {
  initCatalog();
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', line => {
    const text = String(line || '').trim();
    if (!text) return;
    let msg;
    try { msg = JSON.parse(text); } catch (e) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    handleMessage(msg).then(res => { if (res !== undefined) send(res); }).catch(err => { process.stderr.write('[mzy-quiz-mcp] ' + (err && err.stack || err) + '\n'); });
  });
  rl.on('close', () => process.exit(0));
}

module.exports = { initCatalog, handleMessage, TOOLS, catalog, moduleOf, analyzeWeakness, buildBankFile, readJson };
if (require.main === module) start();
