async (page) => {
  const cfg=__CONFIG__, checks=[],errors=[],failures=[],documents=[],navigation=[];
  const check=(ok,label)=>{checks.push({label,ok});if(!ok)failures.push(label);};
  const ctx=await page.context().browser().newContext({viewport:{width:1440,height:960}});
  const p=await ctx.newPage();
  p.setDefaultTimeout(6000);
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  p.on('pageerror',err=>errors.push(err.message));
  // Intercept tool destinations so a regression never touches a real portal or campaign.
  await ctx.route(/^http:\/\/(127\.0\.0\.1|localhost):540[012]\//,route=>route.fulfill({contentType:'text/html',body:'<title>tool target</title>'}));
  await p.addInitScript(()=>{window.printCalls=0;window.print=()=>window.printCalls++;});
  const idle=()=>p.locator('#request-status').waitFor({state:'hidden'});
  async function login(username){
    await p.selectOption('#login-username',username);
    await p.fill('#login-password',cfg.credentials[username]);
    await p.click('#login-submit');
    await p.locator('#workspace:not([inert])').waitFor();
    check(await p.isVisible('.topbar #print-button')&&await p.isHidden('#weekly-report'),username+' screen');
  }
  async function tools(host){
    for(const [port,title] of [[5400,'← 跨境矩阵总门户'],[5402,'去 P072 生成拍摄 Brief'],[5401,'去 P071 审投放素材']]){
      const link=p.locator('.topbar a[data-port="'+port+'"]'),target='http://'+host+':'+port+'/';
      check(await link.textContent()===title+'（'+port+'）'&&await link.getAttribute('href')===target,host+' tool '+port);
      const [tab]=await Promise.all([ctx.waitForEvent('page'),link.click()]);
      await tab.waitForLoadState();
      const isolated=await tab.evaluate(()=>!window.opener&&!document.referrer);
      navigation.push({url:tab.url(),isolated});
      check(isolated&&tab.url()===target&&await tab.title()==='tool target',host+' tab '+port);
      await tab.close();
    }
  }
  async function print(name){
    const calls=await p.evaluate(()=>window.printCalls);
    await p.click('#print-button');
    await idle();
    check(await p.evaluate(()=>window.printCalls)===calls+1,name+' print called once');
    await p.emulateMedia({media:'print'});
    const info=await p.evaluate(()=>{
      const el=document.querySelector('#weekly-report');
      return {text:document.body.innerText,onlyReport:[...document.body.children].filter(c=>c.getClientRects().length).every(c=>c===el),
        controls:el.querySelectorAll('button,a,input,textarea,select,form,dialog').length,
        clipped:[...el.querySelectorAll('td,th')].filter(c=>c.scrollWidth>c.clientWidth+1).length,
        stages:[...el.querySelectorAll('.funnel tbody tr')].map(r=>[...r.cells].map(c=>c.innerText)),
        lists:[...el.querySelectorAll('.checklist')].map(t=>[...t.tBodies[0].rows].map(r=>r.innerText))};
    });
    const csrf=await p.evaluate(async()=> (await (await fetch('/api/session')).json()).csrf);
    const secrets=[...Object.values(cfg.credentials),csrf,...(await ctx.cookies()).map(c=>c.value)];
    check(info.onlyReport&&!info.controls&&!info.clipped&&info.text.includes('达人合作周报'),name+' print layout');
    check(!secrets.some(s=>info.text.includes(s))&&!/临时登录码|登录密码|保存资料|退出登录|刷新共享资料|编辑达人|未保存草稿|私有备注|private-link/.test(info.text),name+' no credentials, drafts, notes, URLs or controls');
    const pdf=await p.pdf({path:cfg.outputDir+'/'+name+'.pdf',preferCSSPageSize:true,printBackground:false});
    // Chromium writes one uncompressed MediaBox per page. Allow its fractional point rounding.
    const sizes=[...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)].map(m=>[Number(m[1]),Number(m[2])]);
    documents.push({name,bytes:pdf.length,sizes,stages:info.stages,rows:info.lists.map(l=>l.length)});
    check(sizes.length>0&&sizes.every(([w,h])=>Math.abs(w-595.28)<1&&Math.abs(h-841.89)<1),name+' portrait A4');
    check(name==='weekly-long'?sizes.length>=2:sizes.length===1,name+' pagination');
    await p.emulateMedia({media:'screen'});
    return info;
  }
  try{
    await p.goto(cfg.url,{waitUntil:'networkidle'});
    await p.fill('#login-password','never-print-this');
    await p.emulateMedia({media:'print'});
    check(!await p.isVisible('#login-screen')&&!await p.isVisible('#weekly-report')&&!await p.isVisible('#print-button'),'anonymous print is blank');
    await p.emulateMedia({media:'screen'});
    await login('alpha-admin');
    await tools('127.0.0.1');
    await p.fill('#search','no-match-report');
    await p.click('[data-view=settings]');
    await p.fill('#stage-fields input[name=sample]','未保存草稿');
    const a=await print('weekly-alpha');
    const dates=a.text.match(/\d{4}-\d{2}-\d{2}/g);
    check(new Date(dates[0]).getUTCDay()===1&&Date.parse(dates[1])-Date.parse(dates[0])===6*86400000&&dates[0]<=dates[2]&&dates[2]<=dates[1],'Monday to Sunday includes date of issue');
    check(a.stages.map(r=>r[4]).join()==='1,1,2,2,1,1'&&a.stages.map(r=>r[2]).join()==='8,7,6,4,2,1','full team current stages and cumulative funnel');
    check(a.lists[0].length===2&&a.lists[0][0].includes('Mira Home')&&a.lists[0][1].includes('Rin Objects')&&a.lists[1].length===1&&a.lists[1][0].includes('Luna Living'),'ordered sample and review rows');
    check(a.text.includes('A 团队')&&!a.text.includes('B队')&&a.text.includes('寄样准备')&&a.text.includes('演示样品套装 × 1'),'A team and saved labels');
    check(await p.inputValue('#search')==='no-match-report'&&await p.inputValue('#stage-fields input[name=sample]')==='未保存草稿','print retains filters and unsaved stage');
    // Alter saved data from another client path without refreshing this page.
    await p.evaluate(async()=>{
      const {csrf}=await (await fetch('/api/session')).json();
      let {state}=await (await fetch('/api/state')).json();
      async function save(path,body){
        const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({...body,expectedRevision:state.revision})});
        if(!response.ok)throw new Error('report fixture '+response.status);
        state=(await response.json()).state;
      }
      const move=(r,target)=>save('/api/creators/'+r.id+'/transition',{target,reason:'周报分页测试',recordRevision:r.revision});
      await save('/api/settings',{labels:state.settings.stages.map(s=>s.id==='review'?'交付复核':s.label)});
      for(const r of state.cooperations.filter(r=>r.stageId==='review'))await move(r,'content');
      for(let n=0;n<15;n++){
        const input={name:n?'纸张测试 '+n:'案例 <b> & '+'M'.repeat(70),handle:'report_'+n,ownerId:'owner-a',market:'泰国',
          nextAction:n?'确认寄样清单':'请'.repeat(200),dueDate:'2027-01-30',notes:'私有备注',
          sample:{required:true,product:n?'测试样品':'X'.repeat(120),quantity:7},content:{url:'https://example.com/private-link'}};
        await save('/api/creators',{input});
        for(const stage of ['contacted','sample'])await move(state.cooperations.at(-1),stage);
      }
    });
    const many=await print('weekly-long');
    check(many.lists[0].length===17&&many.lists[1][0].includes('暂无')&&many.text.includes('交付复核')&&many.text.includes('<b> &'),'fresh data, escaped fields, renamed stage and empty list');
    await p.click('#logout-button');
    await p.click('#confirm-ok');
    await idle();
    check(await p.textContent('#weekly-report')==='','logout purges report');
    await login('beta-admin');
    await p.setViewportSize({width:390,height:568});
    const b=await print('weekly-beta');
    check(b.text.includes('B 团队')&&b.text.includes('B队')&&!/A队|纸张测试|交付复核/.test(b.text),'no A team rows after switch');
    await p.goto(cfg.url.replace('127.0.0.1','localhost'),{waitUntil:'networkidle'});
    await login('alpha-viewer');
    await tools('localhost');
    await p.click('#print-button');
    await idle();
    check(await p.evaluate(()=>window.printCalls===1)&&await p.isDisabled('#add-button'),'viewer can print without write access');
    await p.evaluate(async password=>{
      const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'beta-admin',password})});
      if(!r.ok)throw new Error('team change failed');
    },cfg.credentials['beta-admin']);
    await p.click('#print-button');
    await idle();
    check(await p.evaluate(()=>window.printCalls===1)&&await p.isVisible('#login-screen')&&await p.textContent('#weekly-report')==='','changed session cannot print a stale report');
  }catch(e){failures.push(e.message.split('\n').slice(0,4).join(' '));}
  finally{await ctx.close();}
  return {passed:!errors.length&&!failures.length,checks,documents,navigation,errors,failures};
}
