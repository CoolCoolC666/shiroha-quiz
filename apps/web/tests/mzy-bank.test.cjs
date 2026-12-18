const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const web=path.join(__dirname,'..');
const LEGACY_KEY='shiroha_quiz_state_v28_4_c1';
const DEVICE_ID='dtestdevice01';
const KEY=LEGACY_KEY+'__'+DEVICE_ID+'__anonymous';
const GROUP='马克思主义基本原理（2023版）';
const source=fs.readFileSync(path.join(web,'app.js'),'utf8');
const test=source
  .replace(/\ninit\(\);\s*\n\}\)\(\);/, '\nglobalThis.api={KEY,state,normalizeQuestion,serializeState,conceptEvidenceHtmlV2026,builtInBankIdV252,restoreBuiltInBanksV252,ensureDefaultBank,upgradeState};})();')
  .replaceAll('saveSilent();renderAll();', 'saveSilent();');
assert.ok(test.includes('globalThis.api={KEY,state,'), 'test shim: init() export marker not found');
assert.ok(!test.includes('saveSilent();renderAll();'), 'test shim: renderAll after save not neutralised');
const index=JSON.parse(fs.readFileSync(path.join(web,'data/banks-index.json'),'utf8'));
const files={'data/banks-index.json':fs.readFileSync(path.join(web,'data/banks-index.json'),'utf8')};
for(const it of index) files[it.file]=fs.readFileSync(path.join(web,it.file),'utf8');
files['data/mzy-full.json']=fs.readFileSync(path.join(web,'data/mzy-full.json'),'utf8');
const full=JSON.parse(files['data/mzy-full.json']);
const raw=full.questions[0];
const econFirst=JSON.parse(files['data/mzy-2023-economics.json']).questions[0].id;
const philFirst=JSON.parse(files['data/mzy-2023-philosophy.json']).questions[0].id;
function makeContext(initial){
  const store={shiroha_device_id_v1:DEVICE_ID,...(initial||{})};
  const context={console,window:{},document:{querySelector:()=>null},performance:{now:()=>0},
    localStorage:{getItem:k=>Object.prototype.hasOwnProperty.call(store,k)?store[k]:null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},
    sessionStorage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},
    crypto:require('node:crypto').webcrypto,TextDecoder,Blob,URL,btoa,setTimeout:()=>0,clearTimeout:()=>{},navigator:{},
    fetch:async url=>{const key=Object.keys(files).find(k=>url===k||url==='./'+k);if(!key)return {ok:false,status:404};return {ok:true,status:200,json:async()=>JSON.parse(files[key])}}};
  vm.runInNewContext(test,context);
  return {api:context.api,store};
}
async function main(){
  const {api}=makeContext();
  const n=api.normalizeQuestion(raw,0);
  assert.equal(JSON.stringify(n.answer),'["A"]');
  assert.equal(n.type,'single');
  assert.equal(JSON.stringify(n.knowledgePoints),JSON.stringify(raw.knowledgePoints));
  assert.equal(JSON.stringify(n.conceptEvidence),JSON.stringify(raw.conceptEvidence));
  assert.equal(n.textbookQuote,raw.textbookQuote);
  assert.equal(n.knowledgeKey,raw.knowledgeKey);
  assert.equal(n.knowledgePath,raw.knowledgePath);
  assert.equal(n.volumeTitle,raw.volumeTitle);
  assert.equal(n.source,raw.source);
  const html=api.conceptEvidenceHtmlV2026(n);
  assert.ok(html.includes('concept-chip-v2026">'+raw.knowledgePoints[0]+'<'), 'concept chip rendered');
  assert.ok(html.includes('concept-evidence-row-v2026'), 'concept evidence rendered');
  assert.ok(html.includes(raw.source), 'source rendered');
  assert.ok(html.includes('<details'), 'textbook quote collapsible rendered');
  assert.ok(raw.optionAnalysis&&Object.keys(raw.optionAnalysis).length,'raw has optionAnalysis');
  assert.equal(JSON.stringify(n.optionAnalysis),JSON.stringify(raw.optionAnalysis),'optionAnalysis survives normalize');
  assert.ok(html.includes('option-analysis-v379'),'option analysis rendered');
  assert.ok(html.includes('<strong>'),'option analysis bold rendered');
  const noOa=full.questions.find(q=>!q.optionAnalysis);
  const nNo=api.normalizeQuestion(noOa,0);
  assert.ok(nNo.knowledgePoints.length,'missing-OA question keeps concepts');
  assert.ok(!api.conceptEvidenceHtmlV2026(nNo).includes('option-analysis-v379'),'missing optionAnalysis falls back to concept block only');
  const oKeys=n.options.map(o=>o.key);
  const order=[oKeys[3],oKeys[0],oKeys[1],oKeys[2]];
  const htmlSh=api.conceptEvidenceHtmlV2026(n,order);
  const firstTxt=String(n.optionAnalysis[order[0]]).replace(/^\s*[✔✓]\s*正确项\s*[：:]\s*/,'').slice(0,8);
  const firstLi=htmlSh.slice(htmlSh.indexOf('option-analysis-item-v379'),htmlSh.indexOf('</li>'));
  assert.ok(firstLi.includes(firstTxt),'shuffled option analysis maps display letter to reordered original option');
  const plain=api.normalizeQuestion({id:'x',type:'single',question:'T',options:[{key:'A',text:'a'},{key:'B',text:'b'}],answerKeys:['A'],analysis:'a'},0);
  assert.equal(api.conceptEvidenceHtmlV2026(plain),'');
  const pathOnly=api.normalizeQuestion({id:'y',type:'single',question:'T',options:[{key:'A',text:'a'},{key:'B',text:'b'}],answerKeys:['A'],analysis:'a',knowledgePath:'第一章'},0);
  assert.ok(api.conceptEvidenceHtmlV2026(pathOnly).includes('本节未标注概念标签'));
  api.state.banks=[{id:'mzy-2023',name:'马原',questions:[n,n],builtInRef:'data/mzy-full.json',builtInLazy:false}];
  const stored=JSON.parse(api.serializeState());
  assert.equal(stored.banks[0].questions.length,0);
  assert.equal(stored.banks[0].builtInLazy,true);
  assert.equal(stored.banks[0].questionCount,2);
  assert.equal(stored.banks[0].builtInRef,'data/mzy-full.json');
  assert.equal(api.state.banks[0].questions.length,2,'live questions must not be mutated');

  // 1) 全新用户：按模块拆成同一一级分组下的 4 个内置题库，默认范围为整组 1383 题
  const ctx=makeContext();
  ctx.api.state.banks=[];ctx.api.state.activeBankId='';ctx.api.state.settings={};ctx.api.state.records=[];
  ctx.api.ensureDefaultBank();
  await ctx.api.restoreBuiltInBanksV252();
  const byId=id=>ctx.api.state.banks.find(b=>b.id===id);
  const c1=byId('default-c1');
  assert.ok(c1&&c1.questions.length===393,'C1 built-in kept');
  assert.equal(byId('mzy-2023'),undefined,'old combined bank id retired');
  const mods=[['mzy-2023-intro',52],['mzy-2023-philosophy',753],['mzy-2023-economics',467],['mzy-2023-socialism',111]];
  for(const [id,count] of mods){
    const b=byId(id);
    assert.ok(b,'module bank loaded: '+id);
    assert.equal(b.questions.length,count,id+' count');
    assert.equal(b.groupName,GROUP,id+' groupName');
    assert.equal(b.builtInLazy,false);
    assert.equal(b.builtInVersion,2);
  }
  assert.equal(ctx.api.state.activeBankId,'mzy-2023-philosophy');
  assert.equal(JSON.stringify(ctx.api.state.settings.practiceScope),JSON.stringify({type:'group',value:GROUP}));
  const scopeBanks=ctx.api.state.banks.filter(b=>b.groupName===GROUP);
  assert.equal(scopeBanks.reduce((s,b)=>s+b.questions.length,0),1383,'group scope total');
  const pq=byId('mzy-2023-philosophy').questions[0];
  assert.equal(JSON.stringify(pq.knowledgePoints),JSON.stringify(JSON.parse(files['data/mzy-2023-philosophy.json']).questions[0].knowledgePoints),'concept fields survive module restore');
  const persisted=ctx.store[KEY];
  assert.ok(persisted&&persisted.length<200000,'persisted state slim, got '+(persisted&&persisted.length));
  assert.ok(!persisted.includes('燕子低飞'),'persisted state has no question text');
  const saved=JSON.parse(persisted);
  assert.equal(saved.banks.find(b=>b.id==='mzy-2023-philosophy').questionCount,753);
  assert.equal(JSON.stringify(saved.settings.practiceScope),JSON.stringify({type:'group',value:GROUP}));
  assert.equal(ctx.api.KEY,KEY,'scoped storage key');
  const ctx2=makeContext({[KEY]:persisted});
  const lazy=ctx2.api.state.banks.find(b=>b.id==='mzy-2023-philosophy');
  assert.equal(lazy.questions.length,0,'before restore module bank is lazy');
  assert.equal(lazy.builtInLazy,true);
  await ctx2.api.restoreBuiltInBanksV252();
  assert.equal(ctx2.api.state.banks.find(b=>b.id==='mzy-2023-philosophy').questions.length,753,'after restore module reloaded');
  assert.equal(ctx2.api.state.banks.find(b=>b.id==='mzy-2023-philosophy').builtInLazy,false);
  assert.equal(ctx2.api.state.activeBankId,'mzy-2023-philosophy');
  assert.equal(JSON.stringify(ctx2.api.state.settings.practiceScope),JSON.stringify({type:'group',value:GROUP}));

  // 2) 旧版用户：单个 mzy-2023 题库的进度/记录/错题/收藏/范围迁到模块题库
  const oldBank={id:'mzy-2023',name:'马克思主义基本原理（2023版）题库',groupName:'',questions:[],builtInLazy:true,builtInRef:'data/mzy-full.json',questionCount:1383,practicedIds:[philFirst,econFirst]};
  const oldState={schemaVersion:1,banks:[oldBank],activeBankId:'mzy-2023',
    wrongBook:{'mzy-2023':[{id:philFirst,wrongCount:1},{id:econFirst,wrongCount:2}]},
    favorites:{'mzy-2023':[philFirst]},
    crossPlatformMeta:{favoriteQuestions:{'mzy-2023':{[philFirst]:{favoritedAt:123}}}},
    records:[
      {id:'r-mix',mode:'练习',bankId:'mzy-2023',bankName:'马克思主义基本原理（2023版）题库',scopeType:'BANK',total:2,answered:2,correct:1,wrong:1,details:[
        {questionId:philFirst,sourceBankId:'mzy-2023',sourceBankName:'旧',chosen:['A'],correct:true},
        {questionId:econFirst,sourceBankId:'mzy-2023',sourceBankName:'旧',chosen:['B'],correct:false}]},
      {id:'r-one',mode:'练习',bankId:'mzy-2023',bankName:'马克思主义基本原理（2023版）题库',scopeType:'BANK',total:1,answered:1,correct:1,wrong:0,details:[
        {questionId:philFirst,sourceBankId:'mzy-2023',sourceBankName:'旧',chosen:['A'],correct:true}]}
    ],
    settings:{practiceScope:{type:'bank',value:'mzy-2023'}}};
  const mc=makeContext({[LEGACY_KEY]:JSON.stringify(oldState)});
  await mc.api.restoreBuiltInBanksV252();
  const st=mc.api.state;
  assert.equal(st.banks.some(b=>b.id==='mzy-2023'),false,'old combined bank removed');
  for(const [id,count] of mods) assert.equal(st.banks.find(b=>b.id===id).questions.length,count);
  assert.equal(JSON.stringify(st.settings.practiceScope),JSON.stringify({type:'group',value:GROUP}),'old bank scope -> group scope');
  assert.equal(st.activeBankId,'mzy-2023-philosophy','old active bank -> module bank');
  assert.equal(st.wrongBook['mzy-2023'],undefined,'old wrongBook key removed');
  assert.equal(st.wrongBook['mzy-2023-philosophy'].length,1);
  assert.equal(st.wrongBook['mzy-2023-economics'][0].wrongCount,2);
  assert.equal(st.favorites['mzy-2023'],undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(st.favorites['mzy-2023-philosophy'])),[philFirst]);
  assert.equal(st.crossPlatformMeta.favoriteQuestions['mzy-2023'],undefined);
  assert.equal(st.crossPlatformMeta.favoriteQuestions['mzy-2023-philosophy'][philFirst].favoritedAt,123);
  assert.ok(st.banks.find(b=>b.id==='mzy-2023-philosophy').practicedIds.includes(philFirst));
  assert.ok(st.banks.find(b=>b.id==='mzy-2023-economics').practicedIds.includes(econFirst));
  const rmix=st.records.find(r=>r.id==='r-mix'),rone=st.records.find(r=>r.id==='r-one');
  assert.equal(rmix.details[0].sourceBankId,'mzy-2023-philosophy');
  assert.equal(rmix.details[1].sourceBankId,'mzy-2023-economics');
  assert.equal(rmix.bankId,'');
  assert.equal(rmix.scopeType,'GROUP');
  assert.equal(rone.bankId,'mzy-2023-philosophy');
  assert.equal(rone.bankName,'哲学');
  assert.equal(rmix.bankName,GROUP);
  assert.equal(rmix.scopeName,GROUP);
  assert.equal(rone.details[0].sourceBankId,'mzy-2023-philosophy');
  assert.equal(st.wrongBook['mzy-2023-philosophy'][0].id,philFirst);
  console.log('MZY split: normalize fields, concept block, localStorage slimming, module group restore, reload and old-state migration passed');
}
main().catch(e=>{console.error(e);process.exit(1)});
