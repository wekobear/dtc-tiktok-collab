async (page) => {
  const cfg = __CONFIG__;
  const checks = [];
  const contexts = [];
  const pageErrors = [];
  const externalRequests = [];
  let step = '初始化浏览器验收';
  const token = Date.now().toString(36);
  const creatorName = 'UI 合成达人 ' + token;
  const creatorHandle = 'ui_' + token;
  const oldStorage = JSON.stringify({ sentinel: 'v03-ui-synthetic-old-browser-data', schemaVersion: 999 });
  const expectedHost = new URL(cfg.url).host;
  const screenshotPaths = [];
  function assert(ok, label) {
    if (!ok) { const err = new Error(label); err.safeLabel = label; throw err; }
    checks.push(label);
  }
  function observe(p) {
    p.on('pageerror', () => pageErrors.push('unhandled-page-error'));
    p.on('request', request => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.host !== expectedHost) externalRequests.push(url.origin);
    });
  }
  async function idle(p) {
    await p.locator('#request-status').waitFor({ state: 'hidden', timeout: 15000 });
    await p.waitForFunction(() => !document.querySelector('#workspace')?.hasAttribute('aria-busy'));
  }
  async function write(p, selector, path, method = 'POST', expected = 'success') {
    const [response] = await Promise.all([
      p.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method),
      p.locator(selector).click()
    ]);
    await idle(p);
    if (expected === 'success') assert(response.status() >= 200 && response.status() < 300, path + ' 写入成功');
    else assert(response.status() === expected, path + ' 返回预期 ' + expected);
    return response;
  }
  async function login(p, username) {
    await p.goto(cfg.url, { waitUntil: 'networkidle' });
    await idle(p);
    await p.locator('#login-screen').waitFor({ state: 'visible' });
    await p.locator('#login-username').selectOption(username);
    await p.locator('#login-password').fill(cfg.credentials[username]);
    const response = await write(p, '#login-submit', '/api/login');
    const result = await response.json();
    await p.locator('#workspace').waitFor({ state: 'visible' });
    assert(await p.locator('#login-screen').isHidden(), username + ' 登录后显示工作台');
    assert(await p.locator('#login-password').inputValue() === '', username + ' 登录码已从输入框清除');
    return result;
  }
  async function newPage(viewport) {
    const context = await page.context().browser().newContext({ viewport: viewport || { width: 1440, height: 1000 }, acceptDownloads: true });
    contexts.push(context);
    const p = await context.newPage();
    observe(p);
    return p;
  }
  async function openCreator(p) {
    await p.locator('.creator-link').filter({ hasText: creatorName }).first().click();
    await p.locator('#creator-dialog').waitFor({ state: 'visible' });
  }
  async function closeCreator(p, discard = false) {
    await p.locator('#creator-dialog [data-close]').click();
    if (discard) {
      await p.locator('#confirm-dialog').waitFor({ state: 'visible' });
      await p.locator('#confirm-ok').click();
    }
    await p.locator('#creator-dialog').waitFor({ state: 'hidden' });
  }
  async function refresh(p) {
    const [response] = await Promise.all([
      p.waitForResponse(r => new URL(r.url()).pathname === '/api/state' && r.request().method() === 'GET'),
      p.locator('#refresh-button').click()
    ]);
    await idle(p);
    assert(response.status() === 200, '手动刷新读取服务端成功');
  }
  async function screenshot(p, name) {
    const path = cfg.outputDir + '/' + name;
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.screenshot({ path, fullPage: false });
    screenshotPaths.push(path);
  }
  try {
    observe(page);
    await page.addInitScript(value => localStorage.setItem('creator-desk-local-v1', value), oldStorage);
    step = '匿名登录页与旧浏览器资料隔离';
    await page.goto(cfg.url, { waitUntil: 'networkidle' });
    await idle(page);
    assert(await page.locator('#workspace').isHidden(), '未登录隐藏全部工作区');
    assert(await page.locator('#creator-rows tr').count() === 0, '未登录 DOM 无达人记录');
    assert(await page.locator('#login-password').getAttribute('type') === 'password', '登录码输入为密码类型');
    assert(await page.locator('#import-button').count() === 0 && await page.locator('#reset-button').count() === 0, '没有旧资料导入与重置入口');
    await screenshot(page, 'ui-login-desktop.png');

    step = '管理员登录与新建达人';
    const manager = await login(page, 'alpha-admin');
    assert(await page.evaluate(() => localStorage.getItem('creator-desk-local-v1')) === oldStorage, '旧浏览器存储未读取迁移或覆盖');
    assert(!(await page.locator('#workspace').innerText()).includes('v03-ui-synthetic-old-browser-data'), '旧缓存标记未进入工作台');
    assert(await page.locator('#add-button').isEnabled(), '管理员可新建达人');
    await page.locator('#add-button').click();
    await page.locator('#creator-form [name="name"]').fill(creatorName);
    await page.locator('#creator-form [name="handle"]').fill(creatorHandle);
    await page.locator('#creator-form [name="market"]').fill('泰国');
    await page.locator('#creator-form [name="category"]').fill('合成家居');
    await page.locator('#creator-form [name="ownerId"]').selectOption('owner-a');
    await page.locator('#creator-form [name="dueDate"]').fill('2026-12-01');
    await page.locator('#creator-form [name="nextAction"]').fill('确认合成合作意向');
    await page.locator('#creator-form [name="sampleRequired"]').check();
    await page.locator('#save-creator').click();
    assert((await page.locator('#form-error').innerText()).includes('样品名称'), '新建必寄达人缺样品名时拦截提交');
    assert(await page.locator('[name=sampleProduct]').evaluate(el=>document.activeElement===el), '样品名错误定位到对应字段');
    await page.locator('[name=sampleProduct]').fill('合成样品');
    await write(page, '#save-creator', '/api/creators');
    await page.locator('#creator-dialog').waitFor({ state: 'hidden' });
    assert(await page.locator('.creator-name').filter({ hasText: creatorName }).count() === 1, '新建达人出现在工作台');
    const recordId = await page.locator('.creator-link').filter({ hasText: creatorName }).first().getAttribute('data-record');
    const recordPath = '/api/creators/' + encodeURIComponent(recordId);

    step = '独立浏览器共享读取与负责人权限';
    const editor = await newPage();
    await login(editor, 'alpha-editor');
    assert(await editor.locator('.creator-link').filter({ hasText: creatorName }).count() === 1, '独立浏览器上下文读取管理员新建记录');
    await openCreator(editor);
    assert(await editor.locator('#save-creator').isEnabled(), '运营成员可编辑本人负责的合作');
    assert(await editor.locator('#creator-form [name="ownerId"] option').count() === 1, '运营成员负责人下拉仅包含本人');
    assert(await editor.locator('#creator-form [name="ownerId"]').inputValue() === 'owner-a', '运营成员只能分配给本人');

    step = '跨浏览器冲突保护与保留表单';
    await openCreator(page);
    await page.locator('#creator-form [name="notes"]').fill('CAS 未保存文字 ' + token);
    await editor.locator('#creator-form [name="nextAction"]').fill('另一浏览器已保存的新行动');
    await write(editor, '#save-creator', recordPath, 'PUT');
    await write(page, '#save-creator', recordPath, 'PUT', 409);
    assert(await page.locator('#creator-form [name="notes"]').inputValue() === 'CAS 未保存文字 ' + token, '409 冲突保留未保存表单文字');
    assert((await page.locator('#form-error').innerText()).includes('刷新'), '409 冲突明确提示刷新');
    await closeCreator(page, true);
    await refresh(page);
    await openCreator(page);
    assert(await page.locator('#creator-form [name="nextAction"]').inputValue() === '另一浏览器已保存的新行动', '刷新后读取另一浏览器最新保存');

    step = '完整达人合作阶段闭环';
    await page.locator('#creator-form [name="sampleProduct"]').fill('合成样品套装');
    await page.locator('#creator-form [name="sampleQuantity"]').fill('2');
    await page.locator('summary').filter({ hasText: '内容交付' }).click();
    await page.locator('#creator-form [name="contentBrief"]').fill('合成内容测试，不发布。');
    await page.locator('#creator-form [name="contentDueDate"]').fill('2026-12-02');
    await page.locator('#creator-form [name="contentUrl"]').fill('https://example.com/ui-synthetic/' + token);
    await page.locator('#creator-form [name="reviewNote"]').fill('合成验收通过，不代表真实业务完成。');
    await write(page, '#save-creator', recordPath, 'PUT');
    for (const label of ['沟通中', '寄样准备', '内容制作', '待验收', '合作完成']) {
      step = '推进合作至 ' + label;
      await page.locator('#transition-reason').fill('UI 合成验证：推进至' + label);
      await write(page, '#next-stage', recordPath + '/transition');
      assert((await page.locator('#detail-stage').innerText()).includes(label), '阶段推进至 ' + label);
    }
    assert(await page.locator('#save-creator').isDisabled(), '完成合作锁定资料保存');
    assert(await page.locator('#creator-form [name="name"]').isDisabled(), '完成合作锁定编辑字段');
    assert((await page.locator('#record-activity').innerText()).includes(manager.user.name), '活动记录包含服务端认证操作者');
    await page.locator('#transition-reason').fill('UI 合成验证：退回补充检查');
    await write(page, '#back-stage', recordPath + '/transition');
    assert(await page.locator('#save-creator').isEnabled(), '带原因退回后恢复编辑');
    await page.locator('#transition-reason').fill('UI 合成验证：复核完成');
    await write(page, '#next-stage', recordPath + '/transition');
    await closeCreator(page);
    assert(await page.evaluate(() => document.querySelector('.sidebar').getBoundingClientRect().top === 0), '桌面侧栏固定在视口顶部');
    await screenshot(page, 'ui-manager-desktop.png');

    step = '运营成员不能修改他人负责的记录';
    await closeCreator(editor);
    await refresh(editor);
    await editor.locator('#owner-filter').selectOption('owner-b');
    const other = editor.locator('.creator-link').first();
    assert(await other.count() === 1, '存在其他负责人合成记录可用于权限检查');
    await other.click();
    assert(await editor.locator('#save-creator').isDisabled(), '运营成员无法保存其他负责人记录');
    assert(await editor.locator('#back-stage').isDisabled() && await editor.locator('#next-stage').isDisabled(), '运营成员无法推进他人记录');
    assert((await editor.locator('#detail-stage').innerText()).includes('只读'), '他人记录显示只读原因');
    await closeCreator(editor);
    await editor.locator('[data-view="settings"]').click();
    assert(await editor.locator('#settings-form button[type="submit"]').isDisabled(), '运营成员不能修改阶段设置');

    step = '只读成员与团队隔离';
    const viewer = await newPage();
    await login(viewer, 'alpha-viewer');
    assert(await viewer.locator('.creator-link').filter({ hasText: creatorName }).count() === 1, '只读成员可读取同团队已保存记录');
    assert(await viewer.locator('#add-button').isDisabled(), '只读成员不能新建');
    await openCreator(viewer);
    assert(await viewer.locator('#save-creator').isDisabled(), '只读成员不能编辑');
    assert(await viewer.locator('#back-stage').isDisabled(), '只读成员不能退回阶段');
    await closeCreator(viewer);
    await viewer.locator('[data-view="settings"]').click();
    assert(await viewer.locator('#settings-form button[type="submit"]').isDisabled(), '只读成员不能修改阶段设置');
    const beta = await newPage();
    await login(beta, 'beta-admin');
    assert(await beta.locator('.creator-link').filter({ hasText: creatorName }).count() === 0, 'B 团队无法读取 A 团队新建记录');
    assert((await beta.locator('#team-name').innerText()).includes('B 团队'), '另一团队界面明确标识身份范围');

    step = '授权团队 JSON 导出';
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    await idle(page);
    assert(download.suggestedFilename().startsWith('creator-desk-alpha-'), '导出文件明确属于当前团队');
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert(exported.app === 'CreatorDeskShared' && exported.teamId === 'alpha', '导出包含版本和团队标识');
    assert(exported.data.creators.some(x => x.handle === creatorHandle), '导出包含服务端最新合作资料');
    assert(!JSON.stringify(exported).includes('v03-ui-synthetic-old-browser-data'), '导出未夹带旧浏览器资料');

    step = '390px 移动登录与详情布局';
    const mobile = await newPage({ width: 390, height: 844 });
    await login(mobile, 'alpha-viewer');
    assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '390px 工作台无页面横向溢出');
    await screenshot(mobile, 'ui-viewer-mobile.png');
    await openCreator(mobile);
    assert(await mobile.evaluate(() => document.querySelector('#creator-dialog').getBoundingClientRect().width <= window.innerWidth), '390px 详情抽屉未超出视口');
    assert(await mobile.locator('#save-creator').isDisabled(), '移动端只读权限保持有效');
    await screenshot(mobile, 'ui-viewer-mobile-drawer.png');
    assert(await mobile.evaluate(() => {const r=document.querySelector('#creator-dialog').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1;}), '移动详情完整位于视口内');
    await closeCreator(mobile);

    step = '会话在服务端失效后的页面清理';
    await viewer.evaluate(async()=>{
      const session=await (await fetch('/api/session')).json();
      await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf},body:'{}'});
    });
    const [expiredResponse]=await Promise.all([viewer.waitForResponse(r=>new URL(r.url()).pathname==='/api/state'),viewer.locator('#refresh-button').click()]);
    await idle(viewer);
    assert(expiredResponse.status()===401,'失效会话刷新返回401');
    assert(await viewer.locator('#workspace').isHidden()&&await viewer.locator('#creator-rows tr').count()===0,'401 自动清除工作区与达人数据');

    step = '退出清除页面和会话';
    await write(page, '#logout-button', '/api/logout');
    assert(await page.locator('#workspace').isHidden() && await page.locator('#login-screen').isVisible(), '退出后回到登录页');
    assert(await page.locator('#creator-rows tr').count() === 0 && await page.locator('#activity-list').innerText() === '', '退出清除达人与日志 DOM');
    assert(await page.locator('#creator-form [name="name"]').inputValue() === '', '退出清除详情表单字段');
    assert(await page.evaluate(() => localStorage.getItem('creator-desk-local-v1')) === oldStorage, '退出未覆盖原浏览器存储');
    step = '必寄样品在内容制作阶段不可被清空';
    await login(page, 'alpha-admin');
    const juno = page.locator('.creator-link').filter({hasText:'Juno Studio'}).first();
    await juno.click();
    const originalProduct = await page.inputValue('[name=sampleProduct]');
    assert(!!originalProduct && await page.isChecked('[name=sampleRequired]'), 'Juno 初始寄样方案完整');
    await page.fill('[name=sampleProduct]', '　 ');
    await page.locator('summary').first().click();
    await page.click('#save-creator');
    assert((await page.innerText('#form-error')).includes('样品名称') && await page.isVisible('[name=sampleProduct]'), '编辑时空白样品名被拦截并展开已折叠方案');
    await screenshot(page, 'recheck-sample.png');
    await closeCreator(page,true);
    await refresh(page);
    await juno.click();
    assert(await page.inputValue('[name=sampleProduct]') === originalProduct, '重新读取时原样品名仍然完整');
    await closeCreator(page);

    step = '阶段名草稿在角色切换、刷新及其他成员改名时受保护';
    const firstStage = '#stage-fields input[name=prospect]', saveLabels = '#settings-form button[type=submit]';
    await page.click('[data-view=settings]');
    const originalStage = await page.inputValue(firstStage);
    await page.fill(firstStage,'我的未存阶段');
    await write(page,'[data-role=viewer]','/api/preview-role');
    assert(await page.isDisabled(firstStage) && await page.inputValue(firstStage)===originalStage, '只读角色看到已保存的阶段名');
    await write(page,'[data-role=manager]','/api/preview-role');
    assert(await page.inputValue(firstStage)==='我的未存阶段' && await page.isVisible('#stage-draft'), '切回管理员恢复草稿并提示未保存');
    await refresh(page);
    assert(await page.inputValue(firstStage)==='我的未存阶段', '刷新共享资料保留阶段名草稿');
    await screenshot(page,'recheck-draft.png');
    const peer = await newPage();
    await login(peer,'alpha-admin');
    await peer.click('[data-view=settings]');
    await peer.fill(firstStage,'同事先保存');
    await peer.fill('#stage-fields input[name=contacted]','同步改名');
    await write(peer,saveLabels,'/api/settings');
    await refresh(page);
    assert(await page.inputValue(firstStage)==='我的未存阶段' && await page.inputValue('#stage-fields input[name=contacted]')==='同步改名', '仅保留本地修改项，其他阶段读取团队更新');
    await page.click(saveLabels);
    assert((await page.innerText('#confirm-text')).includes('同事先保存'), '同一阶段被改名时必须明确确认覆盖');
    await page.keyboard.press('Escape');
    assert(await page.inputValue(firstStage)==='我的未存阶段' && await page.locator(saveLabels).evaluate(el=>document.activeElement===el), '取消覆盖保留草稿并归位');
    await page.click(saveLabels);
    await write(page,'#confirm-ok','/api/settings');
    assert(await page.isHidden('#stage-draft') && await page.inputValue(firstStage)==='我的未存阶段', '成功保存后清除草稿状态');

    step = '五秒内从 A 队只读体验退出并换到 B 队';
    await page.fill(firstStage,'不可跨队的草稿');
    await page.click('#logout-button');
    await page.click('#confirm-cancel');
    assert(await page.inputValue(firstStage)==='不可跨队的草稿', '取消退出仍保留管理员草稿');
    await write(page,'[data-role=viewer]','/api/preview-role');
    const switchedAt=Date.now();
    assert((await page.innerText('#toast')).includes('只读成员'), '退出前确有 A 队只读体验提示');
    await page.click('#logout-button');
    await write(page,'#confirm-ok','/api/logout');
    const toastCleared=()=>page.locator('#toast').evaluate(el=>!el.textContent&&!el.classList.contains('show'));
    assert(await toastCleared(), '登出时立即清空旧提示和可见状态');
    await page.selectOption('#login-username','beta-admin');
    await page.fill('#login-password',cfg.credentials['beta-admin']);
    await write(page,'#login-submit','/api/login');
    await page.click('[data-view=settings]');
    assert(Date.now()-switchedAt<5000 && (await page.innerText('#team-name')).includes('B 团队') && await toastCleared(), '同一页面五秒内换队无旧角色提示');
    assert(await page.inputValue(firstStage)===originalStage && await page.isHidden('#stage-draft'), 'B 队无 A 队的草稿和已保存名称');
    await screenshot(page,'recheck-team-switch.png');
    await write(page,'#logout-button','/api/logout');
    assert(pageErrors.length === 0, '所有上下文无未处理 JavaScript 异常');
    assert(externalRequests.length === 0, '全部请求仅访问本机服务，无外部请求');
    return { passed: true, checks, count: checks.length, screenshots: screenshotPaths, scope: '真实本地后端 UI 与独立浏览器上下文；未验证云端部署' };
  } catch (error) {
    return { passed: false, checks, count: checks.length, failedStep: step, failure: error.safeLabel || '浏览器操作未按预期完成；需检查此步骤及页面快照', errorType: error.name, screenshots: screenshotPaths, pageErrorCount: pageErrors.length };
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
}
