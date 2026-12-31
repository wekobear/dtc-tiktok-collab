async (page) => {
  const cfg = __CONFIG__;
  const reports = [];
  for (const [width, height] of [[390,844], [390,568], [1440,960], [1440,1000], [1920,1080]]) {
    const id = width + 'x' + height, touch = width === 390;
    const ctx = await page.context().browser().newContext({
      viewport: { width, height }, isMobile: touch, hasTouch: touch, reducedMotion: 'reduce'
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(7000);
    const report = { id, touch, scans: [], focus: [], screenshots: [], consoleErrors: [], pageErrors: [], failures: [] };
    reports.push(report);
    p.on('console', msg => { if (msg.type() === 'error') report.consoleErrors.push(msg.text()); });
    p.on('pageerror', err => report.pageErrors.push(err.message));
    const check = (ok, label) => { if (!ok) report.failures.push(label); };
    const idle = () => p.locator('#request-status').waitFor({state:'hidden'});
    const press = async selector => {
      const control = p.locator(selector).first();
      await (touch ? control.tap() : control.click());
      await idle();
    };
    async function focusAfter(action, selector) {
      const sample = await p.locator(selector).first().evaluate(async expected => {
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const el = document.activeElement;
        const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return {
          target:el.id||el.name||el.className||el.tagName,
          dialog:el.closest('dialog')?.id||null,
          hasFocus:document.hasFocus(), matches:el===expected,
          onscreen:r.top>=0 && r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight,
          centerHit:el.contains(hit)
        };
      });
      report.focus.push({action,selector,...sample});
      check(sample.matches&&sample.hasFocus&&sample.onscreen&&sample.centerHit, action + ' focus');
    }
    async function key(keyName,selector,action) {
      await p.keyboard.press(keyName);
      await focusAfter(action+' '+keyName,selector);
    }
    async function scan(name, screenshot = false) {
      const metrics = await p.evaluate(() => {
        const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
        const controls = [...document.querySelectorAll('button,a,input,textarea,select,summary')].filter(visible);
        const boxes = controls.map(el => {
          const {width,height,left,right} = el.getBoundingClientRect();
          return {key:el.id||el.name||el.className||el.tagName,width,height,left,right};
        });
        const overflow = [...document.querySelectorAll('html,body,.login-card,.table-wrap,dialog,.drawer-body,.toolbar,.account-actions,.work-tools')]
          .filter(visible).filter(el => el.scrollWidth > el.clientWidth).map(el => el.id||el.className||el.tagName);
        return {
          viewport:[innerWidth,innerHeight], pageWidth:document.documentElement.scrollWidth,
          controls:controls.length, minWidth:Math.min(...boxes.map(r=>r.width)), minHeight:Math.min(...boxes.map(r=>r.height)),
          undersized:boxes.filter(r=>r.width<44||r.height<44), overflow,
          outside:boxes.filter(r=>r.left < -0.5 || r.right > innerWidth+0.5)
        };
      });
      report.scans.push({ name, ...metrics });
      check(metrics.viewport.join('x') === id, name + ' viewport');
      check(metrics.controls > 0 && !metrics.undersized.length, name + ' touch size');
      check(metrics.pageWidth === width && !metrics.overflow.length && !metrics.outside.length, name + ' overflow');
      if (screenshot) {
        const file = id + '-' + name + '.png';
        await p.screenshot({path:cfg.outputDir + '/' + file});
        report.screenshots.push(file);
      }
    }
    try {
      await p.goto(cfg.url, {waitUntil:'networkidle'});
      await scan('login',true);
      check((await p.locator('#login-screen').innerText()).includes('脱敏示例数据'), 'example notice');
      await p.locator('#login-password').fill(cfg.credentials['alpha-admin']);
      await press('#login-submit');
      await p.locator('#workspace').waitFor();
      await scan('workspace',true);
      await press('#overdue-filter');
      check(await p.locator('#overdue-filter').isChecked(), 'overdue filter');
      await press('#clear-filters');
      await p.fill('#search', 'no_match_implicit');
      await scan('empty');
      await press('#empty-clear');
      await focusAfter('empty clear pointer','#search');
      await p.fill('#search','no-results-qa');
      await p.locator('#empty-clear').focus();
      await key('Enter','#search','empty clear keyboard');
      check(await p.inputValue('#search')==='' && await p.locator('#creator-rows tr').count()>0,'results restored');
      await scan('clear-focus',true);
      await press('#add-button');
      await focusAfter('new initial','[name=name]');
      await key('Shift+Tab','[data-close]','new to first');
      await key('Shift+Tab','#save-creator','new reverse wrap');
      await key('Tab','[data-close]','new forward wrap');
      await press('#dialog-title');
      await key('Shift+Tab','#save-creator','drawer title reverse');
      await press('#dialog-title');
      await key('Tab','[data-close]','drawer title forward');
      await key('Tab','[name=name]','new next');
      await p.fill('[name=name]', '未保存');
      await key('Escape','#confirm-cancel','dirty new');
      await press('#confirm-title');
      await key('Shift+Tab','#confirm-ok','confirm title reverse');
      await press('#confirm-title');
      await key('Tab','#confirm-cancel','confirm title forward');
      await key('Tab','#confirm-ok','confirm next');
      await key('Tab','#confirm-cancel','confirm forward wrap');
      await key('Shift+Tab','#confirm-ok','confirm reverse wrap');
      await key('Escape','[name=name]','confirm cancel');
      check(await p.inputValue('[name=name]')==='未保存','cancel keeps input');
      await press('[data-close]');
      await scan('confirm',true);
      await press('#confirm-cancel');
      await focusAfter('cancel discard','[data-close]');
      await p.keyboard.press('Escape');
      await press('#confirm-ok');
      await focusAfter('confirm discard','#add-button');

      await press('.row-arrow');
      await p.locator('summary').last().click();
      await p.locator('#save-creator').focus();
      await key('Tab','[data-close]','details forward wrap');
      await key('Shift+Tab','#save-creator','details reverse wrap');
      await scan('drawer',true);
      await p.fill('[name=notes]', '视口测试 ' + id);
      await press('#save-creator');
      check(await p.locator('#form-error').innerText() === '', 'save');
      await press('[data-close]');
      await focusAfter('save and close','.row-arrow');
      await press('.creator-link');
      await p.keyboard.press('Escape');
      await focusAfter('escape','.creator-link');

      for (const role of ['viewer','editor','manager']) {
        await press('[data-role=' + role + ']');
        check(await p.locator('[data-role=' + role + ']').getAttribute('aria-pressed') === 'true', role + ' active');
        check(await p.locator('#add-button').isDisabled() === (role==='viewer'), role + ' create access');
        if (role === 'viewer') {
          await p.reload({waitUntil:'networkidle'});
          check(await p.locator('#add-button').isDisabled(), 'viewer persists after reload');
          await press('.creator-link');
          check(await p.locator('#save-creator').isDisabled(), 'viewer cannot save');
          await focusAfter('viewer initial','[data-close]');
          await key('Shift+Tab','details:last-of-type summary','viewer reverse wrap');
          await key('Tab','[data-close]','viewer forward wrap');
          await press('[data-close]');
          await focusAfter('read-only close','.creator-link');
        }
        if (role === 'editor') {
          await press('#add-button');
          check(await p.locator('[name=ownerId] option').count()===1, 'editor assignment');
          await press('[data-close]');
          await focusAfter('new creator close','#add-button');
        }
        await scan(role);
      }
      for (const view of ['activity','guide','settings','creators']) {
        await press('[data-view=' + view + ']');
        await scan(view);
      }
      await press('#add-button');
      for (const [key,value] of Object.entries({
        name:'M'.repeat(80),handle:'viewport_'+id,market:'X'.repeat(30),category:'Y'.repeat(50),nextAction:'Z'.repeat(200)
      })) await p.fill('[name='+key+']',value);
      await press('#save-creator');
      await p.locator('#creator-dialog').waitFor({state:'hidden'});
      await focusAfter('create','#add-button');
      await p.fill('#search','viewport_'+id);
      await scan('long-fields');
      await press('.creator-link');
      await scan('long-title');
      await p.fill('[name=handle]','updated_'+id);
      await press('#save-creator');
      await press('[data-close]');
      await focusAfter('row removed by active filter','#search');
      await press('[data-view=settings]');
      await p.fill('#stage-fields input[name=prospect]','待存 '+id);
      await press('[data-role=viewer]');
      await press('[data-role=manager]');
      check(await p.inputValue('#stage-fields input[name=prospect]')==='待存 '+id,'draft preserved');
      await scan('settings-draft');
      await press('#logout-button');
      await key('Shift+Tab','#confirm-ok','logout reverse wrap');
      await key('Tab','#confirm-cancel','logout forward wrap');
      await key('Escape','#logout-button','logout cancel');
      await press('#logout-button');
      await press('#confirm-ok');
      await scan('logout');
    } catch (error) {
      report.failures.push(error.message.split('\n').slice(0,4).join(' '));
    } finally {
      await ctx.close();
    }
  }
  const passed = reports.every(r=>!r.failures.length&&!r.consoleErrors.length&&!r.pageErrors.length);
  return {passed, reports};
}
