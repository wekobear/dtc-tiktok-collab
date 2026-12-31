/* Independent local review prototype. No third-party runtime code. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CreatorModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const STAGES = [
    {id:'prospect', label:'待建立合作'}, {id:'contacted', label:'沟通中'},
    {id:'sample', label:'寄样准备'}, {id:'content', label:'内容制作'},
    {id:'review', label:'待验收'}, {id:'completed', label:'合作完成'}
  ];
  const OWNERS = [{id:'owner-a',name:'运营 A'},{id:'owner-b',name:'运营 B'},{id:'owner-c',name:'运营 C'}];
  const clone = o => JSON.parse(JSON.stringify(o));
  const id = () => globalThis.crypto.randomUUID();
  const now = () => new Date().toISOString();
  function requireThat(ok, message) { if (!ok) throw new Error(message); }
  function str(v, name, max, required=false) {
    requireThat(typeof v === 'string', name+'格式不正确');
    const t=v.trim();
    requireThat((!required||t.length>0)&&t.length<=max, name+(required?'不能为空，且':'')+'最多 '+max+' 个字符');
    return t;
  }
  function handle(v) {
    const t=str(v,'达人账号',32,true).replace(/^@/,'').toLowerCase();
    requireThat(/^[a-z0-9._]{2,30}$/.test(t),'账号须为 2–30 位字母、数字、点或下划线（本版规则）');
    return t;
  }
  function date(v, required=false) {
    requireThat(typeof v==='string','日期格式不正确');
    if(v===''&&!required)return '';
    requireThat(/^\d{4}-\d{2}-\d{2}$/.test(v),'请选择有效日期');
    const d=new Date(v+'T12:00:00Z');
    requireThat(!isNaN(d)&&d.toISOString().slice(0,10)===v,'请选择有效日期');
    return v;
  }
  function url(v) {
    const t=str(v,'交付链接',1000);
    if(!t)return '';
    let u; try{u=new URL(t);}catch{throw new Error('请填写有效的 http(s) 链接');}
    requireThat(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password,'链接仅支持 http(s)，不能含账户密码');
    return t;
  }
  function localDay(d=new Date()){
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  }
  function shiftDay(offset){
    const d=new Date();d.setDate(d.getDate()+offset);return localDay(d);
  }
  function assertOwner(state,v){requireThat(state.settings.owners.some(o=>o.id===v),'请选择有效负责人');return v;}
  function fields(state,input,{readingStored=false}={}) {
    const sample=input.sample||{},content=input.content||{};
    requireThat(typeof sample.required==='boolean','寄样选项格式不正确');
    const quantity=Number(sample.quantity);
    requireThat(Number.isInteger(quantity)&&quantity>=1&&quantity<=100,'样品数量须为 1–100 的整数');
    return {
      ownerId:assertOwner(state,input.ownerId),
      dueDate:date(input.dueDate,true),
      nextAction:str(input.nextAction,'下一步',200,true),
      notes:str(input.notes??'','备注',2000),
      sample:{required:sample.required,product:str(sample.product??'','样品名称',120,sample.required&&!readingStored),quantity,reference:str(sample.reference??'','寄样草案备注',500)},
      content:{brief:str(content.brief??'','内容要求',1000),dueDate:date(content.dueDate??''),url:url(content.url??'')},
      reviewNote:str(input.reviewNote??'','验收说明',500)
    };
  }
  function activity(state,record,action,detail){
    state.logs.unshift({id:id(),recordId:record.id,creatorId:record.creatorId,actor:'演示操作员',action,detail,at:now()});
  }
  function transact(state,fn){
    validateState(state);
    const next=clone(state);fn(next);
    next.revision++;next.updatedAt=now();validateState(next);return next;
  }
  function getRecord(state,recordId,expected){
    const record=state.cooperations.find(r=>r.id===recordId);
    requireThat(record,'合作记录不存在');
    requireThat(record.revision===expected,'记录已更新，请刷新后再修改');
    return record;
  }
  function createCreator(state,input){
    return transact(state,s=>{
      const normalized=handle(input.handle);
      requireThat(!s.creators.some(c=>c.handle===normalized),'此达人账号已存在，请在原记录中继续合作');
      const c={id:id(),name:str(input.name,'达人名称',80,true),handle:normalized,platform:'TikTok',market:str(input.market,'市场',30,true),category:str(input.category??'','类目',50),createdAt:now(),updatedAt:now()};
      const r={id:id(),creatorId:c.id,stageId:'prospect',revision:1,...fields(s,input),createdAt:now(),updatedAt:now()};
      s.creators.push(c);s.cooperations.push(r);activity(s,r,'创建达人','已建档，进入「'+s.settings.stages[0].label+'」');
    });
  }
  function updateCreator(state,recordId,input,expected){
    return transact(state,s=>{
      const r=getRecord(s,recordId,expected),c=s.creators.find(c=>c.id===r.creatorId);
      const normalized=handle(input.handle);
      requireThat(!s.creators.some(x=>x.id!==c.id&&x.handle===normalized),'此达人账号已存在');
      requireThat(r.stageId!=='completed','请先退回上一阶段，再修改已完成合作');
      const next=fields(s,input);
      const changes=[];
      if(next.ownerId!==r.ownerId) changes.push('负责人转交给 '+s.settings.owners.find(o=>o.id===next.ownerId).name);
      if(next.dueDate!==r.dueDate) changes.push('截止时间改为 '+next.dueDate);
      c.name=str(input.name,'达人名称',80,true);c.handle=normalized;c.market=str(input.market,'市场',30,true);c.category=str(input.category??'','类目',50);c.updatedAt=now();
      Object.assign(r,next,{revision:r.revision+1,updatedAt:now()});
      activity(s,r,'更新资料',changes.join('；')||'已更新达人资料、下一步或合作草案');
    });
  }
  function transition(state,recordId,target,reason,expected){
    return transact(state,s=>{
      const r=getRecord(s,recordId,expected);
      const from=s.settings.stages.findIndex(x=>x.id===r.stageId),to=s.settings.stages.findIndex(x=>x.id===target);
      requireThat(to>=0&&Math.abs(to-from)===1,'请逐阶段推进或退回，不能跳过阶段');
      const explanation=str(reason,'阶段变更说明',500,true);
      if(to>from&&r.sample.required){
        requireThat(r.sample.product.length>0,'需要寄样时，请先保存样品名称和数量');
      }
      if(target==='completed'){
        requireThat(r.content.url.length>0,'请先保存内容交付链接');
        requireThat(r.reviewNote.length>0,'请先填写验收说明');
      }
      const old=r.stageId;r.stageId=target;r.revision++;r.updatedAt=now();
      activity(s,r,to>from?'推进合作':'退回阶段',s.settings.stages.find(x=>x.id===old).label+' → '+s.settings.stages[to].label+'；'+explanation);
    });
  }
  function renameStages(state,labels){
    return transact(state,s=>{
      requireThat(Array.isArray(labels)&&labels.length===STAGES.length,'本版仅支持修改六个阶段名称');
      const names=labels.map(x=>str(x,'阶段名称',12,true));
      requireThat(new Set(names).size===names.length,'阶段名称不能重复');
      const old=s.settings.stages.map(x=>x.label);
      s.settings.stages.forEach((x,i)=>x.label=names[i]);
      s.logs.unshift({id:id(),recordId:null,creatorId:null,actor:'演示操作员',action:'修改阶段名称',detail:old.map((x,i)=>x+' → '+names[i]).join('；'),at:now()});
    });
  }
  function isOverdue(r,today=localDay()){return r.stageId!=='completed'&&r.dueDate<today;}
  function select(state,filters={}){
    const query=(filters.query||'').trim().toLowerCase();
    return state.cooperations.filter(r=>{
      const c=state.creators.find(c=>c.id===r.creatorId);
      return (!query||[c.name,c.handle,r.nextAction,c.category].join(' ').toLowerCase().includes(query))&&
        (!filters.owner||r.ownerId===filters.owner)&&(!filters.stage||r.stageId===filters.stage)&&
        (!filters.overdue||isOverdue(r,filters.today));
    });
  }
  function validateState(s){
    requireThat(s&&typeof s==='object'&&s.schemaVersion===1,'不支持的数据版本');
    requireThat(Number.isSafeInteger(s.revision)&&s.revision>=0,'数据版本号无效');
    requireThat(s.settings&&Array.isArray(s.settings.stages)&&s.settings.stages.length===6,'阶段配置无效');
    requireThat(s.settings.stages.every((x,i)=>x.id===STAGES[i].id),'阶段顺序或标识无效');
    const labels=s.settings.stages.map(x=>str(x.label,'阶段名称',12,true));
    requireThat(new Set(labels).size===6,'阶段名称不能重复');
    requireThat(Array.isArray(s.settings.owners)&&s.settings.owners.length===3&&s.settings.owners.every((x,i)=>x.id===OWNERS[i].id&&x.name===OWNERS[i].name),'负责人配置无效');
    for(const k of ['creators','cooperations','logs'])requireThat(Array.isArray(s[k])&&s[k].length<10000,k+'数据无效或过大');
    const ids=new Set(),creatorIds=new Set(),recordIds=new Set(),handles=new Set(),mapped=new Set();
    function unique(x){requireThat(typeof x==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(x)&&!ids.has(x),'记录标识重复或无效');ids.add(x);}
    for(const c of s.creators){
      unique(c.id);creatorIds.add(c.id);str(c.name,'达人名称',80,true);
      requireThat(c.platform==='TikTok','平台无效');requireThat(handle(c.handle)===c.handle&&!handles.has(c.handle),'达人账号重复或格式无效');handles.add(c.handle);
      str(c.market,'市场',30,true);str(c.category,'类目',50);
    }
    requireThat(s.creators.length===s.cooperations.length,'本版每位达人须对应一条合作记录');
    for(const r of s.cooperations){
      unique(r.id);recordIds.add(r.id);
      requireThat(creatorIds.has(r.creatorId)&&!mapped.has(r.creatorId),'合作与达人关联无效');mapped.add(r.creatorId);
      requireThat(STAGES.some(x=>x.id===r.stageId)&&Number.isInteger(r.revision)&&r.revision>0,'合作阶段或版本无效');
      // Older drafts may lack a required product. Keep them readable for correction or rollback.
      const clean=fields(s,r,{readingStored:true});
      requireThat(JSON.stringify(clean)===JSON.stringify({ownerId:r.ownerId,dueDate:r.dueDate,nextAction:r.nextAction,notes:r.notes,sample:r.sample,content:r.content,reviewNote:r.reviewNote}),'合作字段无效');
      if(r.stageId==='completed') requireThat(r.content.url&&r.reviewNote,'完成记录缺少交付或验收说明');
    }
    for(const l of s.logs){
      unique(l.id);
      requireThat((l.recordId===null&&l.creatorId===null)||(recordIds.has(l.recordId)&&creatorIds.has(l.creatorId)&&s.cooperations.find(r=>r.id===l.recordId).creatorId===l.creatorId),'日志关联无效');
      str(l.actor,'日志操作者',50,true);str(l.action,'日志动作',50,true);str(l.detail,'日志内容',2000,true);
      requireThat(typeof l.at==='string'&&!isNaN(Date.parse(l.at)),'日志时间无效');
    }
    return true;
  }
  function seed(){
    let s={schemaVersion:1,revision:0,createdAt:now(),updatedAt:now(),settings:{stages:clone(STAGES),owners:clone(OWNERS)},creators:[],cooperations:[],logs:[]};
    const examples=[
      ['Mira Home','demo_mira_home','泰国','家居','owner-a','sample',-1,'确认家居套装的样品方案'],
      ['Juno Studio','demo_juno_studio','美国','生活方式','owner-b','content',2,'跟进 30 秒开箱内容初稿'],
      ['Nori Daily','demo_nori_daily','泰国','美妆','owner-a','contacted',1,'整理合作意向与内容方向'],
      ['Luna Living','demo_luna_living','英国','家居','owner-c','review',0,'检查交付链接，填写验收意见'],
      ['Eden Finds','demo_eden_finds','马来西亚','生活方式','owner-b','prospect',3,'完成达人资料和合作备注'],
      ['Milo Kitchen','demo_milo_kitchen','美国','厨房','owner-c','content',-2,'记录修改意见与下一版时间'],
      ['Coco Creative','demo_coco_creative','越南','美妆','owner-a','completed',-1,'完成本次合作复盘'],
      ['Rin Objects','demo_rin_objects','英国','家居','owner-b','sample',4,'补齐样品名称与规格']
    ];
    for(const [name,h,market,category,ownerId,stageId,offset,nextAction] of examples){
      s=createCreator(s,{name:name+' · 演示',handle:h,market,category,ownerId,dueDate:shiftDay(offset),nextAction,notes:'合成资料，仅用于本地评审，不对应真实达人。',sample:{required:true,product:'演示样品套装',quantity:1,reference:'仅记录方案，不代表实际寄出。'},content:{brief:'展示使用场景，明确一个核心卖点。',dueDate:shiftDay(offset+2),url:stageId==='completed'?'https://example.com/demo/delivery':''},reviewNote:stageId==='completed'?'演示验收记录，不代表真实业务完成。':''});
      s.cooperations[s.cooperations.length-1].stageId=stageId;
    }
    s.logs=s.logs.map(l=>({...l,action:'载入演示资料',detail:'预置合成合作阶段，非真实业务操作历史'}));
    validateState(s);return s;
  }
  return {STAGES,OWNERS,seed,createCreator,updateCreator,transition,renameStages,validateState,select,isOverdue,localDay,clone};
});
