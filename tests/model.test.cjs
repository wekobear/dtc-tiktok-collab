const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('../public/model.js');
function data(extra={}){return{name:'测试达人 · 演示',handle:'demo_test_01',market:'泰国',category:'家居',ownerId:'owner-a',dueDate:'2026-10-30',nextAction:'确认合作方案',notes:'合成测试',sample:{required:false,product:'',quantity:1,reference:''},content:{brief:'演示内容',dueDate:'',url:''},reviewNote:'',...extra};}
function newRecord(){const s=M.createCreator(M.seed(),data());return[s,s.cooperations.at(-1)];}
test('seed has eight synthetic creators and matching records',()=>{const s=M.seed();assert.equal(s.creators.length,8);assert.equal(s.cooperations.length,8);assert.ok(s.creators.every(c=>c.handle.startsWith('demo_')));assert.equal(M.validateState(s),true);});
test('create is immutable and writes one attributable log',()=>{const base=M.seed(),before=JSON.stringify(base),s=M.createCreator(base,data());assert.equal(JSON.stringify(base),before);assert.equal(s.creators.at(-1).handle,'demo_test_01');assert.equal(s.logs[0].action,'创建达人');assert.equal(s.logs[0].creatorId,s.creators.at(-1).id);});
test('duplicate account normalizes case and @',()=>{const[s]=newRecord();assert.throws(()=>M.createCreator(s,data({handle:' @DEMO_TEST_01 '})),/已存在/);});
test('invalid date, owner, blank next action and sample quantity rejected',()=>{for(const x of [{dueDate:'2026-02-30'},{ownerId:'unknown'},{nextAction:' '},{sample:{required:true,product:'x',quantity:0,reference:''}}])assert.throws(()=>M.createCreator(M.seed(),data(x)));});
test('owner reassignment preserves creator identity and logs handoff',()=>{const[s,r]=newRecord(),next=M.updateCreator(s,r.id,data({ownerId:'owner-c'}),r.revision);assert.equal(next.cooperations.at(-1).ownerId,'owner-c');assert.equal(next.creators.at(-1).id,r.creatorId);assert.match(next.logs[0].detail,/运营 C/);});
test('stale record revision rejected',()=>{const[s,r]=newRecord();assert.throws(()=>M.updateCreator(s,r.id,data(),0),/已更新/);});
test('transition cannot skip, omit reason, or mutate original',()=>{const[s,r]=newRecord(),before=JSON.stringify(s);assert.throws(()=>M.transition(s,r.id,'content','跳转',r.revision),/不能跳过/);assert.throws(()=>M.transition(s,r.id,'contacted','',r.revision),/不能为空/);assert.equal(JSON.stringify(s),before);});
test('required samples reject missing and blank products on create and edit',()=>{
  const [s,r]=newRecord(),before=M.clone(s);
  for(const product of [undefined,null,'',' \t　']){
    const input=data({sample:{required:true,product,quantity:1}});
    assert.throws(()=>M.createCreator(M.seed(),input),/样品名称/);
    assert.throws(()=>M.updateCreator(s,r.id,input,r.revision),/样品名称/);
  }
  assert.deepEqual(s,before);
});
test('sample requirement blocks progress without sample product',()=>{
  for(const [stage,target] of [['sample','content'],['content','review'],['review','completed']]){
    const [s,r]=newRecord();
    // Simulate an existing pre-fix record with a complete delivery but a blank sample.
    r.stageId=stage;r.sample.required=true;r.content.url='https://example.com/demo';r.reviewNote='验收';
    assert.equal(M.validateState(s),true);
    assert.throws(()=>M.transition(s,r.id,target,'测试推进',r.revision),/样品名称/);
    const fixed=M.updateCreator(s,r.id,data({sample:{required:true,product:' 样品 ',quantity:1},content:r.content,reviewNote:r.reviewNote}),r.revision);
    assert.equal(fixed.cooperations.at(-1).sample.product,'样品');
    assert.equal(M.transition(fixed,r.id,target,'补齐资料',r.revision+1).cooperations.at(-1).stageId,target);
  }
});
test('legacy completed sample can be reopened for correction',()=>{
  const s=M.seed(),r=s.cooperations.find(x=>x.stageId==='completed');
  r.sample.product='';
  assert.equal(M.transition(s,r.id,'review','补齐样品名称',r.revision).cooperations.find(x=>x.id===r.id).stageId,'review');
});
test('complete lifecycle requires delivery and review then permits explicit reopen',()=>{let[s,r]=newRecord();for(const stage of ['contacted','sample','content','review']){r=s.cooperations.at(-1);s=M.transition(s,r.id,stage,'演示推进',r.revision);}r=s.cooperations.at(-1);assert.throws(()=>M.transition(s,r.id,'completed','演示通过',r.revision),/交付链接/);s=M.updateCreator(s,r.id,data({content:{brief:'演示',dueDate:'',url:'https://example.com/demo'},reviewNote:'演示验收通过'}),r.revision);r=s.cooperations.at(-1);s=M.transition(s,r.id,'completed','已完成本地验收',r.revision);r=s.cooperations.at(-1);assert.equal(r.stageId,'completed');assert.throws(()=>M.updateCreator(s,r.id,data(),r.revision),/先退回/);s=M.transition(s,r.id,'review','需要补充说明',r.revision);assert.equal(s.cooperations.at(-1).stageId,'review');});
test('unsafe URL rejected',()=>{assert.throws(()=>M.createCreator(M.seed(),data({content:{brief:'',dueDate:'',url:'javascript:alert(1)'}})),/http/);});
test('combined search owner and stage filters return intersection',()=>{const s=M.seed(),rows=M.select(s,{query:'mira',owner:'owner-a',stage:'sample'});assert.equal(rows.length,1);assert.equal(M.select(s,{query:'mira',owner:'owner-b'}).length,0);});
test('overdue uses date boundaries and excludes complete',()=>{assert.equal(M.isOverdue({stageId:'content',dueDate:'2026-10-22'},'2026-10-22'),false);assert.equal(M.isOverdue({stageId:'content',dueDate:'2026-10-21'},'2026-10-22'),true);assert.equal(M.isOverdue({stageId:'completed',dueDate:'2026-10-21'},'2026-10-22'),false);});
test('rename stages preserves stable IDs and record states',()=>{const s=M.seed(),labels=s.settings.stages.map((x,i)=>i===0?'待评估':x.label),n=M.renameStages(s,labels);assert.equal(n.settings.stages[0].label,'待评估');assert.deepEqual(n.cooperations,s.cooperations);assert.throws(()=>M.renameStages(s,['重复','重复','3','4','5','6']),/重复/);});
test('backup roundtrip validates and broken associations rejected',()=>{const s=M.seed(),copy=JSON.parse(JSON.stringify(s));assert.equal(M.validateState(copy),true);copy.cooperations[0].creatorId='missing';assert.throws(()=>M.validateState(copy),/关联/);});
test('corrupt duplicate IDs and incomplete completed records rejected',()=>{let s=M.seed();s.creators[1].id=s.creators[0].id;assert.throws(()=>M.validateState(s),/标识/);s=M.seed();s.cooperations.find(r=>r.stageId==='completed').content.url='';assert.throws(()=>M.validateState(s),/完成记录/);});
