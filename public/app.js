(function(){
'use strict';
const M=CreatorModel;
const $=s=>document.querySelector(s),$$=s=>Array.from(document.querySelectorAll(s));
const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state=null,user=null,csrf='',editing=null,baseline='',toastTimer,busy=false;
const form=$('#creator-form'),dialog=$('#creator-dialog');
const confirmDialog=$('#confirm-dialog'),closeButton=dialog.querySelector('[data-close]');
const stageDraft=new Map();
let opener=null,confirmOpener=null;
const toolHost=window.location.hostname||'127.0.0.1';
for(const link of $$('.work-tools [data-port]'))link.href='http://'+toolHost+':'+link.dataset.port+'/';
function clearToast(){clearTimeout(toastTimer);$('#toast').classList.remove('show');$('#toast').textContent='';}
function notify(message){clearToast();$('#toast').textContent=message;$('#toast').classList.add('show');toastTimer=setTimeout(clearToast,5000);}
function focusVisible(el){
 if(!el?.isConnected||el===document.body||el.matches(':disabled')||!el.getClientRects().length)return;
 el.focus({preventScroll:true});
 el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
}
function restoreCreatorFocus(target){
 focusVisible(target);
 // The modal's scroll lock and the browser's own focus restoration can settle on different frames.
 const align=()=>{
  if(dialog.open||document.activeElement!==target)return;
  const r=target.getBoundingClientRect(),viewport=window.visualViewport;
  const top=viewport?.offsetTop??0,bottom=top+(viewport?.height??innerHeight);
  if(r.top<top+6||r.bottom>bottom-6)target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
 };
 align();
 requestAnimationFrame(()=>requestAnimationFrame(align));
}
document.addEventListener('keydown',ev=>{
 if(ev.key!=='Tab'||ev.altKey||ev.ctrlKey||ev.metaKey)return;
 const modal=confirmDialog.open?confirmDialog:dialog.open?dialog:null;
 if(!modal)return;
 // Recalculate the boundary after permissions, stage changes and details toggles.
 const stops=Array.from(modal.querySelectorAll('button,input,select,textarea,summary,a[href],[tabindex]'))
  .filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&!el.closest('[inert]')&&
   el.getClientRects().length&&getComputedStyle(el).visibility==='visible');
 const index=stops.indexOf(document.activeElement);
 if(index<0||(ev.shiftKey?index===0:index===stops.length-1)){
  ev.preventDefault();
  focusVisible(ev.shiftKey?stops.at(-1):stops[0]);
 }
},true);
function warning(message){$('#storage-warning').hidden=false;$('#storage-warning').textContent=message;}
function teamLabel(id){return id==='alpha'?'A 团队':id==='beta'?'B 团队':'团队 '+id;}
function roleLabel(role){return {manager:'管理员',editor:'运营成员',viewer:'只读成员'}[role]||'成员';}
function canWrite(record){return !!user&&(user.role==='manager'||(user.role==='editor'&&(!record||record.ownerId===user.ownerId)));}
function applyAccess(){
 if(!user||!state)return;
 $('#add-button').disabled=!canWrite(null);
 $('#settings-form').querySelector('button[type="submit"]').disabled=user.role!=='manager';
 $$('#stage-fields input').forEach(x=>x.disabled=user.role!=='manager');
 if(dialog.open){
  const r=editing?state.cooperations.find(x=>x.id===editing.id):null,permitted=canWrite(r),completed=r?.stageId==='completed';
  Array.from(form.elements).filter(x=>x.name).forEach(x=>x.disabled=!permitted||completed);
  $('#save-creator').disabled=!permitted||completed;
  if(r){const i=state.settings.stages.findIndex(x=>x.id===r.stageId);$('#back-stage').disabled=!permitted||i===0;$('#next-stage').disabled=!permitted||i===5;$('#transition-reason').disabled=!permitted;}
 }
}
function clearSession(message=''){
 state=null;user=null;csrf='';editing=null;baseline='';
 clearToast();stageDraft.clear();renderDraftStatus();
 opener=null;if(confirmDialog.open)resolveConfirm(false);dialog.close();
 clearCreatorError();form.reset();$('#login-password').value='';
 for(const id of ['creator-rows','metrics','weekly-report','activity-list','stage-fields','record-activity','detail-stage','owner-filter','stage-filter'])$('#'+id).replaceChildren();
 $('#dialog-title').textContent='达人资料';$('#settings-error').textContent='';
 $('#search').value='';$('#overdue-filter').checked=false;$('#result-count').textContent='';
 $('#nav-count').textContent='0';$('#current-user').textContent='';$('#saved-status').textContent='';$('#team-name').textContent='合成团队';
 $('#role-preview').hidden=true;
 $('#storage-warning').hidden=true;$('#storage-warning').textContent='';
 $('#workspace').hidden=true;$('#login-screen').hidden=false;$('#login-error').textContent=message;
}
async function api(path,{method='GET',body}={}){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 const headers={Accept:'application/json'};
 if(method!=='GET'){headers['Content-Type']='application/json';if(csrf)headers['X-CSRF-Token']=csrf;}
 let response,data;
 try{
  response=await fetch(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal});
  data=await response.json();
 }catch{
  throw new Error(path==='/api/login'?'未能完成登录，请确认本机服务仍在运行后重试。':method==='GET'?'无法读取本机服务，请确认启动窗口仍在运行，再重试。':'未确认此次保存结果：连接中断或服务未响应。请先刷新共享资料核实，再决定是否重试。');
 }finally{clearTimeout(timer);}
 if(!response.ok){
  const err=new Error(typeof data.error==='string'?data.error:'请求失败，请稍后重试');err.status=response.status;
  if(response.status===401&&path!=='/api/login')clearSession('会话已失效，请使用本次运行的临时登录码重新登录。');
  if(response.status===409){err.message+=' 请保留需要的文字，关闭详情后点击「刷新共享资料」再修改。';warning(err.message);}
  throw err;
 }
 return data;
}
async function runBusy(task){
 if(busy)return;
 const previous=document.activeElement;
 busy=true;$('#request-status').hidden=false;$('#workspace').setAttribute('aria-busy','true');$('#workspace').inert=true;
 // Keep one keyboard stop in the modal during a request. requestClose ignores it while busy.
 if(dialog.open){closeButton.setAttribute('aria-disabled','true');focusVisible(closeButton);form.inert=true;}
 $('#login-fields').disabled=true;
 const buttons=$$('button').filter(x=>x!==closeButton).map(x=>[x,x.disabled]);buttons.forEach(([x])=>x.disabled=true);
 try{return await task();}finally{
  busy=false;$('#request-status').hidden=true;$('#workspace').removeAttribute('aria-busy');$('#workspace').inert=false;form.inert=false;closeButton.removeAttribute('aria-disabled');$('#login-fields').disabled=false;
  buttons.forEach(([x,disabled])=>{if(x.isConnected)x.disabled=disabled;});applyAccess();
  if(document.activeElement===document.body||document.activeElement===closeButton){
   focusVisible(previous);
   if(dialog.open&&document.activeElement===document.body)focusVisible(closeButton);
   if(!user&&$('#login-error').textContent)focusVisible($('#login-password'));
  }
 }
}
function acceptState(data){
 M.validateState(data.state);
 if(!user||data.user.username!==user.username||data.user.teamId!==user.teamId){clearSession('当前浏览器的登录身份已变化，请重新登录。');throw new Error('登录身份已变化，已清除旧页面。');}
 state=data.state;user=data.user;$('#storage-warning').hidden=true;renderAll();applyAccess();
}
async function fetchState(){acceptState(await api('/api/state'));}
async function commit(path,body,method='POST'){
 const data=await api(path,{method,body:{...body,expectedRevision:state.revision}});
 if(path==='/api/settings')stageDraft.clear();
 acceptState(data);return state;
}
function options(items,selected,empty){return (empty?'<option value="">'+e(empty)+'</option>':'')+items.map(x=>'<option value="'+e(x.id)+'"'+(x.id===selected?' selected':'')+'>'+e(x.name??x.label)+'</option>').join('');}
function filters(){return{query:$('#search').value,owner:$('#owner-filter').value,stage:$('#stage-filter').value,overdue:$('#overdue-filter').checked};}
function timeLabel(s){const d=new Date(s);return isNaN(d)?'—':d.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});}
function stageLabel(id){return state.settings.stages.find(s=>s.id===id)?.label||id;}
function renderRows(){
 const rows=M.select(state,filters());
 $('#result-count').textContent=rows.length+' 位';
 $('#empty-state').hidden=rows.length>0;
 $('#creator-rows').innerHTML=rows.map(r=>{
  const c=state.creators.find(c=>c.id===r.creatorId),owner=state.settings.owners.find(o=>o.id===r.ownerId);
  const overdue=M.isOverdue(r),due=r.dueDate===M.localDay()?'今天':r.dueDate.slice(5).replace('-','/');
  return '<tr><td><div class="creator-cell"><span class="avatar">'+e(c.name.slice(0,2).toUpperCase())+'</span><button class="creator-link" data-record="'+e(r.id)+'"><span class="creator-name">'+e(c.name)+'</span><span class="creator-handle">@'+e(c.handle)+'</span></button></div></td><td><div class="market">'+e(c.market)+'</div><div class="category">'+e(c.category||'未分类')+'</div></td><td><span class="owner"><i class="owner-dot"></i>'+e(owner.name)+'</span></td><td><span class="stage-pill '+r.stageId+'">● '+e(stageLabel(r.stageId))+'</span></td><td><div class="next-action">'+e(r.nextAction)+'</div><div class="date-label '+(overdue?'overdue':'')+'">'+(overdue?'逾期 · ':'')+e(due)+(r.stageId==='completed'?' · 已完成':' 截止')+'</div></td><td><button class="row-arrow" data-record="'+e(r.id)+'" aria-label="打开 '+e(c.name)+' 详情">↗</button></td></tr>';
 }).join('');
}
function renderMetrics(){
 const records=state.cooperations,values=[
 ['全部合作',records.length,'每位达人一条当前合作','◫',''],
 ['推进中',records.filter(r=>r.stageId!=='completed').length,'把下一步落到具体的人','↗',''],
 ['已逾期',records.filter(r=>M.isOverdue(r)).length,'按本机日期计算，待跟进','◷','alert'],
 ['等待验收',records.filter(r=>r.stageId==='review').length,'检查交付，记录合作结果','✓','']
 ];
 $('#metrics').innerHTML=values.map(([name,n,sub,icon,cls])=>'<div class="metric '+cls+'"><div class="metric-label">'+name+'<span class="metric-icon">'+icon+'</span></div><div class="metric-num">'+n+'</div><small>'+sub+'</small></div>').join('');
}
function renderWeeklyReport(){
 if(!state||!user)return;
 const day=new Date(),today=M.localDay(day);
 day.setDate(day.getDate()-(day.getDay()+6)%7);
 const monday=M.localDay(day);
 day.setDate(day.getDate()+6);
 const records=state.cooperations,total=records.length;
 const creators=new Map(state.creators.map(c=>[c.id,c]));
 const owners=new Map(state.settings.owners.map(o=>[o.id,o.name]));
 const stages=state.settings.stages.map(stage=>({...stage,rows:records.filter(r=>r.stageId===stage.id)}));
 let reached=total;
 const funnel=stages.map(({id,label,rows})=>{
  const share=total?Math.round(100*reached/total):0;
  const row=`<tr data-stage="${id}"><td>${e(label)}</td>
   <td><svg viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="4" fill="#e2eae6"/><rect width="${share}" height="4" fill="#167654"/></svg></td>
   <td>${reached}</td><td>${share}%</td><td>${rows.length}</td></tr>`;
  reached-=rows.length;
  return row;
 }).join('');
 function checklist(id,title){
  const rows=stages.find(stage=>stage.id===id).rows.sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  if(!rows.length)return `<table class="checklist" data-list="${id}"><tbody><tr>
   <td class="no-records"><h2>${title}清单 <span>0 位 · 暂无需要跟进的合作</span></h2></td></tr></tbody></table>`;
  const sample=id==='sample';
  const body=rows.map(r=>{
   const c=creators.get(r.creatorId);
   const detail=sample
    ?(r.sample.required?e(r.sample.product||'待补样品名')+' × '+r.sample.quantity:'无需寄样')
    :(r.content.url?'已填链接':'待补链接')+'<small>' + e(r.content.dueDate||'未定交付日')+'</small>';
   const due=M.isOverdue(r,today)?'已逾期':r.dueDate===today?'今日截止':'';
   return `<tr><td><b>${e(c.name)}</b><small>@${e(c.handle)}</small></td><td>${e(owners.get(r.ownerId))}</td>
    <td>${detail}</td><td>${e(r.nextAction)}</td><td>${e(r.dueDate)}<small class="deadline">${due}</small></td></tr>`;
  }).join('');
  return `<table class="checklist" data-list="${id}"><colgroup><col><col><col><col><col></colgroup><thead>
   <tr><th colspan="5"><h2>${title}清单 <span>${rows.length} 位</span></h2></th></tr>
   <tr><th>达人 / 账号</th><th>负责人</th><th>${sample?'样品 / 数量':'链接 / 计划交付'}</th><th>下一步行动</th><th>截止日期</th></tr></thead>
   <tbody>${body}</tbody></table>`;
 }
 // Build only from saved team fields. Never clone forms, session data, filters or drafts.
 $('#weekly-report').innerHTML=`
  <header><div><b>${e(teamLabel(user.teamId))} · 脱敏示例数据</b><h1>达人合作周报</h1></div>
   <div><b>${monday} 至 ${M.localDay(day)}</b><br>截至 ${today} · 资料版本 ${state.revision}</div></header>
  <h2>达人推进漏斗 <span>全队 ${total} 位 · 推进中 ${total-stages.at(-1).rows.length} 位 · 逾期 ${records.filter(r=>M.isOverdue(r,today)).length} 位</span></h2>
  <table class="funnel"><thead><tr><th>合作阶段</th><th>推进分布</th><th>本阶段及以后</th><th>占全队</th><th>当前阶段</th></tr></thead><tbody>${funnel}</tbody></table>
  <p>按当前阶段统计，退回的合作按退回后阶段计。清单按下一步截止日期排序。</p>
  ${checklist('sample','寄样中')}${checklist('review','待验收')}
  <footer>伙伴工作台 · 仅供团队评审。寄样和内容交付均为演示记录。</footer>`;
}
function logsHTML(logs){return logs.length?logs.map(l=>{
 const c=state.creators.find(c=>c.id===l.creatorId);
 return '<div class="activity-item"><i class="activity-marker"></i><div class="activity-main"><b>'+e(l.action)+'</b>'+(c?' · '+e(c.name):'')+'<p>'+e(l.detail)+'</p><div class="activity-time">'+e(timeLabel(l.at))+' · '+e(l.actor)+'</div></div></div>';
}).join(''):'<p class="subtle">暂无记录。</p>';}
function renderAll(){
 if(!state||!user)return;
 $('#team-name').textContent=teamLabel(user.teamId);
 $('#current-user').textContent=user.canPreview||user.name.includes(roleLabel(user.role))?user.name:user.name+' · '+roleLabel(user.role);
 $('#role-preview').hidden=!user.canPreview;
 $$('#role-preview button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.role===user.role)));
 const f=filters();
 $('#owner-filter').innerHTML=options(state.settings.owners,f.owner,'全部负责人');
 $('#stage-filter').innerHTML=options(state.settings.stages,f.stage,'全部阶段');
 $('#nav-count').textContent=state.creators.length;
 $('#saved-status').textContent='服务端已保存 · '+timeLabel(state.updatedAt)+' · v'+state.revision;
 renderMetrics();renderRows();renderWeeklyReport();
 $('#activity-list').innerHTML=logsHTML(state.logs);
 $('#stage-fields').innerHTML=state.settings.stages.map((s,i)=>'<label class="stage-setting"><span class="step-number">'+(i+1)+'</span><input name="'+s.id+'" aria-label="第 '+(i+1)+' 阶段名称" maxlength="12" required value="'+e(s.label)+'"><span class="subtle">'+(i===5?'需交付链接与验收说明':'设计假设 · 可改名')+'</span></label>').join('');
 for(const stage of state.settings.stages){
  const draft=stageDraft.get(stage.id);
  if(!draft)continue;
  if(draft.value===stage.label)stageDraft.delete(stage.id);
  else if(user.role==='manager')$('#settings-form').elements.namedItem(stage.id).value=draft.value;
 }
 renderDraftStatus();
}
function showView(view){
 if(!user)return;
 $$('.nav-button').forEach(b=>{const active=b.dataset.view===view;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 ['creators','activity','settings','guide'].forEach(v=>$('#view-'+v).hidden=v!==view);
 $('#breadcrumb').textContent={creators:'达人合作',activity:'活动记录',settings:'阶段设置',guide:'使用说明'}[view];
}
function readInput(){
 const val=name=>form.elements.namedItem(name).value;
 return{name:val('name'),handle:val('handle'),market:val('market'),category:val('category'),ownerId:val('ownerId'),dueDate:val('dueDate'),nextAction:val('nextAction'),notes:val('notes'),
 sample:{required:form.elements.sampleRequired.checked,product:val('sampleProduct'),quantity:Number(val('sampleQuantity')),reference:val('sampleReference')},
 content:{brief:val('contentBrief'),dueDate:val('contentDueDate'),url:val('contentUrl')},reviewNote:val('reviewNote')};
}
function dirty(){return dialog.open&&JSON.stringify(readInput())!==baseline;}
function populate(recordId){
 editing=recordId?{id:recordId,revision:state.cooperations.find(r=>r.id===recordId).revision}:null;
 form.reset();
 const r=editing?state.cooperations.find(r=>r.id===recordId):null,c=r?state.creators.find(c=>c.id===r.creatorId):null;
 const permitted=canWrite(r);
 const ownerOptions=user.role==='editor'&&permitted?state.settings.owners.filter(o=>o.id===user.ownerId):state.settings.owners;
 form.elements.ownerId.innerHTML=options(ownerOptions,r?.ownerId??user.ownerId??'owner-a');
 const values={name:c?.name??'',handle:c?.handle??'',market:c?.market??'',category:c?.category??'',dueDate:r?.dueDate??M.localDay(),nextAction:r?.nextAction??'',notes:r?.notes??'',sampleProduct:r?.sample.product??'',sampleQuantity:r?.sample.quantity??1,sampleReference:r?.sample.reference??'',contentBrief:r?.content.brief??'',contentDueDate:r?.content.dueDate??'',contentUrl:r?.content.url??'',reviewNote:r?.reviewNote??''};
 for(const[name,value]of Object.entries(values))form.elements.namedItem(name).value=value;
 form.elements.sampleRequired.checked=r?.sample.required??false;
 const completed=r?.stageId==='completed';
 Array.from(form.elements).filter(x=>x.name).forEach(x=>x.disabled=!!completed||!permitted);
 $('#save-creator').disabled=!!completed||!permitted;
 clearCreatorError();
 $('#transition-reason').value='';
 $('#dialog-title').textContent=c?c.name:'新建达人';
 $('#dialog-kicker').textContent=c?'CREATOR PROFILE':'NEW CREATOR';
 $('#save-creator').textContent=c?'保存资料':'创建达人';
 $('#detail-stage').hidden=!r;$('#transition-section').hidden=!r;$('#record-activity').hidden=!r;
 if(r){
  const i=state.settings.stages.findIndex(x=>x.id===r.stageId);
  $('#detail-stage').innerHTML='<span class="stage-pill '+r.stageId+'">● '+e(stageLabel(r.stageId))+'</span><span class="subtle">'+(!permitted?'只读：当前身份不能编辑这条合作':completed?'完成记录已锁定，退回后可编辑':'资料与草案由本机服务端保存')+'</span>';
  $('#back-stage').disabled=i===0||!permitted;$('#next-stage').disabled=i===5||!permitted;$('#transition-reason').disabled=!permitted;
  $('#next-stage').textContent=i<5?'推进至「'+state.settings.stages[i+1].label+'」':'已完成合作';
  $('#record-activity').innerHTML='<h3>这次合作的记录</h3>'+logsHTML(state.logs.filter(l=>l.recordId===r.id));
 }
 baseline=JSON.stringify(readInput());
 if(!dialog.open){
  dialog.showModal();$('.drawer-body').scrollTop=0;
  focusVisible(permitted&&!completed?form.elements.name:closeButton);
 }
}
function openCreator(button){
 if(busy)return;
 opener=button;
 populate(button.dataset.record);
}
function closeCreator(){
 dialog.close();
 if(!opener)return;
 // Saving or moving a creator rebuilds the table and detaches the original button.
 const source=opener;opener=null;
 if(!user){$('#login-password').focus();return;}
 const target=source.isConnected?source:$$('#creator-rows [data-record]').find(b=>
  b.dataset.record===source.dataset.record&&b.className===source.className);
 restoreCreatorFocus(target||$('#search'));
}
let confirmResolve;
function confirmAction(title,message,trigger=document.activeElement){
 confirmOpener=trigger;
 $('#confirm-title').textContent=title;$('#confirm-text').textContent=message;confirmDialog.showModal();
 focusVisible($('#confirm-cancel'));
 return new Promise(resolve=>confirmResolve=resolve);
}
function resolveConfirm(result){
 confirmDialog.close();
 focusVisible(confirmOpener);confirmOpener=null;
 if(dialog.open&&!dialog.contains(document.activeElement))focusVisible(closeButton);
 confirmResolve?.(result);confirmResolve=null;
}
async function requestClose(ev){
 if(busy)return;
 if(!dirty()||await confirmAction('放弃未保存的修改？','刚才输入的内容还没有保存，关闭后不会写入服务端记录。',ev?.currentTarget))closeCreator();
}
$('#confirm-ok').addEventListener('click',()=>resolveConfirm(true));
$('#confirm-cancel').addEventListener('click',()=>resolveConfirm(false));
$('#confirm-dialog').addEventListener('cancel',ev=>{ev.preventDefault();resolveConfirm(false);});
dialog.addEventListener('cancel',ev=>{ev.preventDefault();requestClose();});
$$('[data-close]').forEach(b=>b.addEventListener('click',requestClose));
$$('.nav-button').forEach(b=>b.addEventListener('click',()=>{if(!busy)showView(b.dataset.view);}));
$('#add-button').addEventListener('click',ev=>{if(canWrite(null))openCreator(ev.currentTarget);});
$('#creator-rows').addEventListener('click',ev=>{const b=ev.target.closest('[data-record]');if(b)openCreator(b);});
['search','owner-filter','stage-filter','overdue-filter'].forEach(id=>$('#'+id).addEventListener(id==='search'?'input':'change',()=>{if(state)renderRows();}));
function clearFilters(){$('#search').value='';$('#owner-filter').value='';$('#stage-filter').value='';$('#overdue-filter').checked=false;if(state)renderRows();}
$('#clear-filters').addEventListener('click',clearFilters);
$('#empty-clear').addEventListener('click',()=>{clearFilters();focusVisible($('#search'));});
function clearCreatorError(){
 const field=form.querySelector('[aria-invalid="true"]');
 field?.removeAttribute('aria-invalid');
 field?.removeAttribute('aria-describedby');
 $('#form-error').textContent='';
}
// Keep number inputs editable and focused while the wheel scrolls the drawer.
form.addEventListener('wheel',ev=>{
 if(ev.ctrlKey||!ev.target.matches('input[type="number"]:focus'))return;
 ev.preventDefault();
 const pane=ev.target.closest('.drawer-body');
 const unit=ev.deltaMode===1?parseFloat(getComputedStyle(ev.target).lineHeight):ev.deltaMode===2?pane.clientHeight:1;
 pane.scrollBy({top:ev.deltaY*unit,behavior:'instant'});
},{passive:false});
function fieldError(field){
 const value=field.value.trim();
 if(field.name==='sampleProduct'&&form.elements.sampleRequired.checked&&!value)return '需要寄样时，请填写样品名称。';
 if(field.name==='sampleQuantity'&&(!field.validity.valid||!Number.isInteger(field.valueAsNumber)))return '样品数量须为 1 至 100 的整数。';
 if(field.name==='contentUrl'&&value){
  let url;
  try{url=new URL(value);}catch{}
  if(!field.validity.valid||!url||!['http:','https:'].includes(url.protocol)||url.username||url.password)
   return '内容链接须为有效的 http 或 https 网址，不能含账户或密码。';
 }
 if(field.required&&!value)return '请填写'+field.labels[0].textContent.replace('*','').trim()+'。';
 return field.validity.valid?'':field.validationMessage;
}
function validateCreator(){
 // Native interactive validation would try to focus a folded field before submit fires.
 for(const field of form.elements){
  if(!field.willValidate)continue;
  const message=fieldError(field);
  if(!message)continue;
  for(let group=field.closest('details');group;group=group.parentElement.closest('details'))group.open=true;
  field.setAttribute('aria-invalid','true');
  field.setAttribute('aria-describedby','form-error');
  $('#form-error').textContent=message;
  focusVisible(field);
  return false;
 }
 return true;
}
form.addEventListener('input',()=>{
 const invalid=form.querySelector('[aria-invalid="true"]');
 if(invalid&&!fieldError(invalid))clearCreatorError();
});
form.addEventListener('submit',async ev=>{
 ev.preventDefault();if(busy||!user)return;
 clearCreatorError();
 if(!validateCreator())return;
 const input=readInput(),recordId=editing?.id,recordRevision=editing?.revision;
 try{await runBusy(async()=>{
  if(recordId){await commit('/api/creators/'+encodeURIComponent(recordId),{input,recordRevision},'PUT');populate(recordId);notify('服务端已保存资料，并记录操作者');}
  else await commit('/api/creators',{input});
 });
 if(!recordId){closeCreator();clearFilters();notify('达人已创建，团队成员刷新后可查看');}
 }catch(err){if(user)$('#form-error').textContent=err.message;else $('#login-error').textContent=err.message;}
});
async function moveStage(direction){
 if(busy||!editing||!user)return;clearCreatorError();
 try{
  if(dirty())throw new Error('上方有未保存修改，请先保存资料再推进阶段');
  const r=state.cooperations.find(r=>r.id===editing.id),i=state.settings.stages.findIndex(x=>x.id===r.stageId),target=state.settings.stages[i+direction];
  if(!target||!canWrite(r))return;
  const recordId=editing.id,recordRevision=editing.revision,reason=$('#transition-reason').value;
  await runBusy(async()=>{await commit('/api/creators/'+encodeURIComponent(recordId)+'/transition',{target:target.id,reason,recordRevision});populate(recordId);notify('阶段已保存至服务端，变更原因已保留');});
 }catch(err){if(user)$('#form-error').textContent=err.message;else $('#login-error').textContent=err.message;}
}
$('#back-stage').addEventListener('click',()=>moveStage(-1));$('#next-stage').addEventListener('click',()=>moveStage(1));
function renderDraftStatus(){
 const note=$('#stage-draft');
 note.hidden=!stageDraft.size;
 note.textContent=!stageDraft.size?'':user.role==='manager'?'阶段名草稿仅保留在当前页面，保存后团队成员可见。':'已保留管理员的阶段名草稿，切回管理员可继续编辑。';
}
$('#stage-fields').addEventListener('input',ev=>{
 if(user?.role!=='manager')return;
 const {name,value}=ev.target,stage=state.settings.stages.find(s=>s.id===name);
 if(!stage)return;
 if(value===stage.label)stageDraft.delete(name);
 else stageDraft.set(name,{base:stageDraft.get(name)?.base??stage.label,value});
 renderDraftStatus();
});
$('#settings-form').addEventListener('submit',async ev=>{
 ev.preventDefault();if(busy||user?.role!=='manager')return;$('#settings-error').textContent='';
 const labels=state.settings.stages.map(s=>ev.target.elements.namedItem(s.id).value);
 const changed=state.settings.stages.filter(s=>stageDraft.has(s.id)&&stageDraft.get(s.id).base!==s.label);
 if(changed.length&&!await confirmAction('覆盖已更新的阶段名称？','团队已将相关阶段改为「'+changed.map(s=>s.label).join('」「')+'」。确认会用当前草稿覆盖这些名称。',ev.submitter))return;
 try{await runBusy(async()=>{await commit('/api/settings',{labels});notify('团队阶段名称已更新，历史记录仍保留');});}catch(err){if(user)$('#settings-error').textContent=err.message;else $('#login-error').textContent=err.message;}
});
function download(content,name){
 const blob=new Blob([content],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
$('#print-button').addEventListener('click',async()=>{
 if(busy||!user||!state)return;
 try{
  await runBusy(fetchState);
  if(user&&state)window.print();
 }catch(err){if(user)warning(err.message);}
});
$('#export-button').addEventListener('click',async()=>{
 if(busy||!state||!user)return;
 try{await runBusy(async()=>{
  const fresh=await api('/api/state');
  if(fresh.user.username!==user.username||fresh.user.teamId!==user.teamId){clearSession('登录身份已变化，请重新登录。');return;}
  M.validateState(fresh.state);
  download(JSON.stringify({app:'CreatorDeskShared',exportVersion:1,teamId:user.teamId,exportedAt:new Date().toISOString(),data:fresh.state},null,2),'creator-desk-'+user.teamId+'-'+M.localDay()+'.json');notify('已导出本团队最新资料；本版不提供导入。');
 });}catch(err){if(user)warning(err.message);}
});
$('#refresh-button').addEventListener('click',async()=>{
 if(busy||!user)return;
 if(dirty()&&!await confirmAction('放弃未保存修改并刷新？','服务端最新资料将替换当前表单，请先保留需要的文字。'))return;
 closeCreator();
 try{await runBusy(fetchState);notify('已读取本团队最新共享资料');}catch(err){if(user)warning(err.message);}
});
$('#role-preview').addEventListener('click',async ev=>{
 const role=ev.target.closest('button')?.dataset.role;
 if(busy||!user?.canPreview||!role||role===user.role)return;
 try{
  await runBusy(async()=>{
   const result=await api('/api/preview-role',{method:'POST',body:{role}});
   csrf=result.csrf;acceptState(result);
  });
  notify('正在体验'+roleLabel(user.role)+'权限，操作记在'+user.name+'名下');
 }catch(err){if(user)warning(err.message);}
});
$('#logout-button').addEventListener('click',async ev=>{
 if(busy||!user)return;
 if((dirty()||stageDraft.size)&&!await confirmAction('放弃未保存修改并退出？','退出后会清除当前页面，未保存的阶段名和资料草稿会丢失。',ev.currentTarget))return;
 try{await runBusy(async()=>{await api('/api/logout',{method:'POST',body:{}});clearSession('已退出登录。');});}
 catch(err){clearSession('已清除当前页面，但未确认服务端退出结果。请关闭此浏览器窗口；再次登录前确认服务可用。');}
});
$('#login-username').addEventListener('change',ev=>{
 $('#login-account').textContent=ev.target.value;
 $('#login-password').value='';$('#login-error').textContent='';
});
$('#login-form').addEventListener('submit',async ev=>{
 ev.preventDefault();if(busy)return;$('#login-error').textContent='';
 const username=$('#login-username').value,password=$('#login-password').value;$('#login-password').value='';
 try{await runBusy(async()=>{
  const login=await api('/api/login',{method:'POST',body:{username,password}});user=login.user;csrf=login.csrf;
  await fetchState();$('#login-screen').hidden=true;$('#workspace').hidden=false;clearFilters();showView('creators');
 });if(user)$('#main-content').focus({preventScroll:true});}catch(err){clearSession(err.message);}
});
window.addEventListener('beforeunload',ev=>{if(dirty()||stageDraft.size||busy){ev.preventDefault();ev.returnValue='';}});
async function restoreSession(){
 if(busy)return;
 try{await runBusy(async()=>{
  const session=await api('/api/bootstrap');
  if(!session.user){clearSession();return;}
  user=session.user;csrf=session.csrf;await fetchState();
  $('#login-screen').hidden=true;$('#workspace').hidden=false;showView('creators');
 });}catch(err){clearSession(err.status===401?'':err.message);}
}
window.addEventListener('pageshow',ev=>{if(ev.persisted){clearSession();restoreSession();}});
restoreSession();
})();
