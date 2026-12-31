async (page) => {
  const cfg=__CONFIG__, reports=[];
  for(const [width,height,account] of [[390,568,'alpha-admin'],[390,844,'beta-admin'],[1440,960,'alpha-admin']]){
    const mobile=width===390,id=width+'x'+height;
    const ctx=await page.context().browser().newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile});
    const p=await ctx.newPage();
    p.setDefaultTimeout(6000);
    const report={id,account,returns:[],errors:[],invalid:[],quantity:[],wheel:[],failures:[]};
    reports.push(report);
    let writes=0;
    p.on('request',r=>{if(r.method()==='PUT')writes++;});
    p.on('console',m=>{if(m.type()==='error')report.errors.push(m.text());});
    p.on('pageerror',e=>report.errors.push(e.message));
    const check=(ok,label)=>{if(!ok)report.failures.push(label);};
    const activate=locator=>mobile?locator.tap():locator.click();
    const idle=()=>p.locator('#request-status').waitFor({state:'hidden'});
    const shot=name=>p.screenshot({path:cfg.outputDir+'/'+id+'-'+name+'.png'});
    async function wheel(delta,drawer=false){
      await p.mouse.move(166,375);
      await p.mouse.wheel(0,delta);
      await p.waitForFunction(([inDrawer,down])=>{
        const el=inDrawer?document.querySelector('.drawer-body'):document.scrollingElement;
        return down?el.scrollTop+el.clientHeight>=el.scrollHeight-1:el.scrollTop<=1;
      },[drawer,delta>0]);
    }
    async function closeFromLastRow(method){
      const arrow=p.locator('#creator-rows tr:last-child .row-arrow');
      await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
      await wheel(height===568?4700:5000);
      const start=await arrow.evaluate(el=>({name:el.getAttribute('aria-label'),y:scrollY}));
      check(start.name.includes('Rin Objects'),'last row');
      await arrow.tap();
      const close=await p.locator('[data-close]').boundingBox();
      await wheel(4600,true);
      await wheel(-4600,true);
      // Headless Chromium stops a single wheel at the boundary. Also exercise the next momentum tick.
      if(method==='continued-wheel'){
        await p.mouse.wheel(0,-4600);
        await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      }
      const beforeClose=await p.evaluate(()=>({y:scrollY,drawer:document.querySelector('.drawer-body').scrollTop}));
      if(method!=='touch')await p.keyboard.press('Escape');
      else await p.touchscreen.tap(close.x+close.width/2,close.y+close.height/2);
      // Observe the original button without an action/locator that might scroll it back into view.
      const result=await arrow.evaluate(async el=>{
        const frames=[];
        let stable=0;
        for(let i=0;i<100&&stable<10;i++){
          await new Promise(requestAnimationFrame);
          stable=frames.at(-1)===scrollY?stable+1:0;
          frames.push(scrollY);
        }
        const r=el.getBoundingClientRect();
        return {frames,stable,top:r.top,bottom:r.bottom,focus:document.hasFocus()&&document.activeElement===el,
          visible:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,
          hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
      });
      report.returns.push({method,start,beforeClose,...result});
      check(beforeClose.drawer<=1&&Math.abs(beforeClose.y-start.y)<=1,method+' background moved');
      check(result.stable===10&&result.focus&&result.visible&&result.hit,method+' return');
      await shot('return-'+method);
    }
    const state=()=>p.evaluate(async()=> (await (await fetch('/api/state')).json()).state);
    async function wheelQuantity(input,raw,delta){
      const start=await input.evaluate(el=>{
        el.scrollIntoView({block:'center',behavior:'instant'});
        return el.closest('.drawer-body').scrollTop;
      });
      const box=await input.boundingBox();
      await p.mouse.move(box.x+box.width/2,box.y+box.height/2);
      await p.mouse.wheel(0,delta);
      const result=await input.evaluate(async el=>{
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return {value:el.value,focus:document.activeElement===el,scroll:el.closest('.drawer-body').scrollTop};
      });
      report.wheel.push({raw,delta,start,...result});
      check(result.focus&&result.value===raw,'wheel changed quantity '+raw);
      check((result.scroll-start)*delta>0,'wheel did not scroll drawer');
    }
    async function invalidField(name,raw,correction,message){
      const input=p.locator('[name='+name+']'),group=input.locator('xpath=ancestor::details[1]');
      if(!await group.evaluate(el=>el.open))await activate(group.locator('summary'));
      await input.fill(raw);
      if(name==='sampleQuantity')await wheelQuantity(input,raw,-120);
      await activate(group.locator('summary'));
      check(!await group.evaluate(el=>el.open),name+' precondition');
      const before=await state(),count=writes;
      await activate(p.locator('#save-creator'));
      await idle();
      const observed=await input.evaluate(async el=>{
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const box=el.getBoundingClientRect(),drawer=el.closest('.drawer-body').getBoundingClientRect();
        const error=document.querySelector('#form-error');
        return {open:el.closest('details').open,focused:document.activeElement===el&&document.hasFocus(),
          visible:box.top>=drawer.top&&box.bottom<=drawer.bottom&&el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),
          message:error.innerText,feedback:error.getBoundingClientRect().height>0,raw:el.value};
      });
      const rejected=await state();
      const same=writes===count&&JSON.stringify(rejected)===JSON.stringify(before);
      const sample={name,...observed,same,revision:before.revision};
      report.invalid.push(sample);
      check(same&&observed.raw===raw,name+' preserved');
      check(observed.open&&observed.focused&&observed.visible&&observed.feedback&&observed.message.includes(message),name+' recovery');
      await shot('invalid-'+name);
      if(!observed.open)await activate(group.locator('summary'));
      await input.fill(correction);
      if(name==='sampleQuantity'){
        await input.press('ArrowUp');
        check(await input.inputValue()===String(Number(correction)+1),'keyboard step');
        await input.press('ArrowDown');
        await wheelQuantity(input,correction,120);
      }
      await activate(p.locator('#save-creator'));
      await idle();
      const after=await state(),creator=after.creators.find(c=>c.handle==='demo_juno_studio');
      const record=after.cooperations.find(r=>r.creatorId===creator.id);
      const saved=name==='sampleQuantity'?String(record.sample.quantity):record.content.url;
      sample.corrected=writes===count+1&&after.revision===before.revision+1&&saved===correction&&!(await p.innerText('#form-error'));
      check(sample.corrected,name+' corrected save');
    }
    async function multipleErrors(){
      const count=writes,quantity=p.locator('[name=sampleQuantity]'),link=p.locator('[name=contentUrl]');
      const save=p.locator('#save-creator');
      await quantity.fill('');
      await activate(p.locator('summary').first());
      await link.fill('ftp://example.com/demo');
      await activate(p.locator('summary').last());
      const order=[];
      for(const [field,value] of [[quantity,'7'],[link,'https://example.com/fixed']]){
        await activate(save);
        order.push(await p.evaluate(()=>document.activeElement.name));
        check(writes===count&&await field.isVisible()&&await field.getAttribute('aria-invalid')==='true'&&
          await field.getAttribute('aria-describedby')==='form-error','first invalid field');
        await field.fill(value);
      }
      report.errorOrder=order;
      check(order.join(',')==='sampleQuantity,contentUrl','DOM error order');
      await activate(save);await idle();
      check(writes===count+1&&!await p.locator('[aria-invalid=true]').count()&&!(await p.innerText('#form-error')),'both corrected');
    }
    async function quantityLimits(){
      const quantity=p.locator('[name=sampleQuantity]');
      for(const action of ['Tab','Enter','blur']){
        for(const raw of ['0.9','1','1.1','99.9','100','100.1']){
          const count=writes,valid=raw==='1'||raw==='100';
          await quantity.fill(raw);
          if(action==='blur')await p.locator('#dialog-title').click();
          else await p.keyboard.press(action);
          if(action!=='Enter'){
            check(count===writes,'unexpected save on '+action);
            await p.locator('#save-creator').click();
          }
          await idle();
          const error=await p.innerText('#form-error');
          const ok=writes===count+Number(valid)&&await quantity.inputValue()===raw&&
            (valid?!error:error.includes('数量')&&await quantity.evaluate(el=>document.activeElement===el));
          report.quantity.push({action,raw,valid,ok});
          check(ok,'quantity '+action+' '+raw);
        }
      }
      await quantity.fill('100');
    }
    try{
      await p.goto(cfg.url,{waitUntil:'networkidle'});
      await p.selectOption('#login-username',account);
      await p.fill('#login-password',cfg.credentials[account]);
      await activate(p.locator('#login-submit'));
      await p.locator('#workspace:not([inert])').waitFor();
      if(mobile)for(const method of ['touch','Escape','continued-wheel'])await closeFromLastRow(method);
      await activate(p.locator('.creator-link').filter({hasText:'Juno Studio'}));
      await invalidField('sampleQuantity','1.1',height===960?'3':'2','数量');
      await invalidField('contentUrl','bad-link','https://example.com/'+id,'链接');
      await multipleErrors();
      if(!mobile)await quantityLimits();
      await p.keyboard.press('Escape');
      await p.locator('#creator-dialog').waitFor({state:'hidden'});
    }catch(e){report.failures.push(e.message.split('\n').slice(0,3).join(' '));}
    finally{await ctx.close();}
  }
  return {passed:reports.every(r=>!r.failures.length&&!r.errors.length),reports};
}
