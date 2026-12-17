const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const web=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(web,'app.js'),'utf8');
const test=source
  .replace(/\ninit\(\);\s*\n\}\)\(\);/, '\nglobalThis.api={state,normalizeQuestion,serializeState,conceptEvidenceHtmlV2026,builtInBankIdV252,restoreBuiltInBanksV252,ensureDefaultBank,upgradeState};})();')
  .replace('setPracticeBankScopeV8916(target.id,true);saveSilent();renderAll();', 'setPracticeBankScopeV8916(target.id,true);saveSilent();')
  .replace('else ensurePracticeScopeV8916();\n        saveSilent();renderAll();', 'else ensurePracticeScopeV8916();\n        saveSilent();');
assert.ok(test.includes('globalThis.api={state,'), 'test shim: init() export marker not found');
assert.ok(!test.includes('saveSilent();renderAll();\n      }'), 'test shim: restore renderAll not neutralised');
const files={'data/banks-index.json':fs.readFileSync(path.join(web,'data/banks-index.json'),'utf8'),
  'data/mzy-full.json':fs.readFileSync(path.join(web,'data/mzy-full.json'),'utf8'),
  'data/c1-full.json':fs.readFileSync(path.join(web,'data/c1-full.json'),'utf8')};
const bank=JSON.parse(files['data/mzy-full.json']);
const raw=bank.questions[0];
function makeContext(initial){
  const store={...(initial||{})};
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
  const ctx=makeContext();
  ctx.api.state.banks=[];ctx.api.state.activeBankId='';ctx.api.state.settings={};ctx.api.state.records=[];
  ctx.api.ensureDefaultBank();
  await ctx.api.restoreBuiltInBanksV252();
  const mzy=ctx.api.state.banks.find(b=>b.id==='mzy-2023');
  const c1=ctx.api.state.banks.find(b=>b.id==='default-c1');
  assert.ok(mzy&&c1,'both built-in banks loaded');
  assert.equal(mzy.questions.length,1383);
  assert.equal(c1.questions.length,393);
  assert.equal(mzy.builtInLazy,false);
  assert.equal(mzy.builtInRef,'data/mzy-full.json');
  assert.equal(ctx.api.state.activeBankId,'mzy-2023');
  assert.equal(ctx.api.state.settings.practiceScope.value,'mzy-2023');
  assert.equal(mzy.questions[0].knowledgePoints[0],raw.knowledgePoints[0],'question concept fields survive restore');
  const persisted=ctx.store['shiroha_quiz_state_v28_4_c1'];
  assert.ok(persisted&&persisted.length<200000,'persisted state excludes built-in question bodies, got '+(persisted&&persisted.length));
  assert.ok(!persisted.includes('燕子低飞'),'persisted state has no question text');
  const saved=JSON.parse(persisted);
  assert.equal(saved.banks.find(b=>b.id==='mzy-2023').questionCount,1383);
  const ctx2=makeContext({'shiroha_quiz_state_v28_4_c1':persisted});
  assert.equal(ctx2.api.state.banks.find(b=>b.id==='mzy-2023').questions.length,0,'before restore questions are lazy');
  await ctx2.api.restoreBuiltInBanksV252();
  const m2=ctx2.api.state.banks.find(b=>b.id==='mzy-2023');
  assert.equal(m2.questions.length,1383,'after restore questions reloaded');
  assert.equal(m2.builtInLazy,false);
  assert.equal(ctx2.api.state.activeBankId,'mzy-2023');
  console.log('MZY bank: normalize fields, concept block, localStorage slimming, restore and reload passed');
}
main().catch(e=>{console.error(e);process.exit(1)});
