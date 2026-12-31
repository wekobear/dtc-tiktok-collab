// Independent HTTP acceptance checks. No external dependencies or stored credentials.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import { existsSync } from 'node:fs';

const backendPath = process.argv[2];
const dbPath = process.argv[3];
if (!backendPath || !dbPath) {
  console.error('Usage: node api-acceptance.mjs /absolute/backend-module /absolute/empty-test.sqlite');
  process.exit(2);
}
if (existsSync(dbPath)) {
  console.error('Choose a new test database path; existing data will not be modified.');
  process.exit(2);
}
const { createApplication } = await import(pathToFileURL(path.resolve(backendPath)).href);
const password = () => randomBytes(24).toString('base64url');
const credentials = [
  { username: 'alpha-admin', password: password(), teamId: 'alpha', role: 'manager', ownerId: null, name: '测试主管 A' },
  { username: 'alpha-editor', password: password(), teamId: 'alpha', role: 'editor', ownerId: 'owner-a', name: '测试运营 A' },
  { username: 'alpha-viewer', password: password(), teamId: 'alpha', role: 'viewer', ownerId: null, name: '测试观察员 A' },
  { username: 'beta-admin', password: password(), teamId: 'beta', role: 'manager', ownerId: null, name: '测试主管 B' },
];
let app, origin;
const results = [];
const accounts = Object.fromEntries(credentials.map(a => [a.username, a]));
async function start(options = {}) {
  app = await createApplication({ dbPath, credentials, ...options });
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${app.server.address().port}`;
}
async function stop() { if (app) await app.close(); }
async function check(name, fn) {
  try { await fn(); results.push({ name, pass: true }); console.log(`PASS ${name}`); }
  catch (e) {
    // Never print requests, cookies, passwords, or response objects containing credentials.
    const message = e instanceof assert.AssertionError ? `assertion failed: ${e.operator || 'comparison'}${typeof e.actual === 'number' && typeof e.expected === 'number' ? ` (actual ${e.actual}, expected ${e.expected})` : ''}` : String(e.message).slice(0, 180);
    results.push({ name, pass: false, error: message }); console.log(`FAIL ${name}: ${message}`);
  }
}
function client() { return { cookie: '', csrf: '', user: null }; }
async function request(c, route, options = {}) {
  const { method = 'GET', body, raw, headers: override = {}, includeOrigin = true, csrf = true } = options;
  const headers = { ...(includeOrigin ? { Origin: origin } : {}), ...(c?.cookie ? { Cookie: c.cookie } : {}) };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    if (csrf && c?.csrf) headers['X-CSRF-Token'] = c.csrf;
  }
  Object.assign(headers, override);
  const response = await fetch(origin + route, { method, headers, ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = null; }
  return { status: response.status, headers: response.headers, data, text };
}
function status(r, expected) { assert.equal(r.status, expected); }
function ok(r) { assert.ok(r.status >= 200 && r.status < 300); }
async function login(c, username) {
  const a = accounts[username];
  const r = await request(c, '/api/login', { method: 'POST', body: { username, password: a.password }, csrf: false });
  ok(r); const cookie = r.headers.get('set-cookie'); assert.ok(cookie);
  c.cookie = cookie.split(';')[0]; c.csrf = r.data.csrf; c.user = r.data.user;
  assert.equal(typeof c.csrf, 'string'); assert.ok(c.csrf.length >= 20);
  return r;
}
async function state(c) {
  const r = await request(c, '/api/state'); ok(r);
  assert.ok(r.data.state && Array.isArray(r.data.state.cooperations));
  return r.data.state;
}
function fields(s, record) {
  const creator = s.creators.find(c => c.id === record.creatorId);
  return {
    name: creator.name, handle: creator.handle, market: creator.market, category: creator.category,
    ownerId: record.ownerId, dueDate: record.dueDate, nextAction: record.nextAction, notes: record.notes,
    sample: { ...record.sample }, content: { ...record.content }, reviewNote: record.reviewNote,
  };
}
function newInput(tag, ownerId = 'owner-a') {
  return {
    name: `独立验收 ${tag}`, handle: `test_${tag}`, market: '测试市场', category: '合成类目',
    ownerId, dueDate: '2026-11-15', nextAction: '验证下一步', notes: '仅合成验收数据',
    sample: { required: true, product: '合成测试样品', quantity: 1, reference: '不实际寄送' },
    content: { brief: '合成内容要求', dueDate: '2026-11-16', url: '' }, reviewNote: '',
  };
}
async function create(c, input) {
  const before = await state(c);
  const r = await request(c, '/api/creators', { method: 'POST', body: { input, expectedRevision: before.revision } });
  return { r, before };
}
async function update(c, recordId, edit, extras = {}) {
  const s = await state(c), record = s.cooperations.find(r => r.id === recordId);
  const input = fields(s, record); edit(input);
  return request(c, `/api/creators/${recordId}`, { method: 'PUT', body: { input, expectedRevision: s.revision, recordRevision: record.revision, ...extras } });
}
async function transition(c, recordId, target, reason = '独立验收正常推进') {
  const s = await state(c), record = s.cooperations.find(r => r.id === recordId);
  return request(c, `/api/creators/${recordId}/transition`, { method: 'POST', body: { target, reason, expectedRevision: s.revision, recordRevision: record.revision } });
}

const admin = client(), admin2 = client(), editor = client(), viewer = client(), beta = client();
let initial, betaInitial, lifecycleId, persistenceHandle;
try {
  await start();
  await check('匿名首屏只返回空身份，受保护的会话接口仍需登录', async () => {
    const r = await request(null, '/api/bootstrap'); ok(r);
    assert.deepEqual(r.data, { user: null });
    status(await request(null, '/api/session'), 401);
  });
  await check('未登录读取返回401', async () => status(await request(null, '/api/state'), 401));
  await check('伪造会话返回401', async () => status(await request({ cookie: 'creator_session=made-up' }, '/api/state'), 401));
  await check('未登录写入返回401', async () => status(await request(null, '/api/creators', { method: 'POST', body: { input: newInput('anonymous'), expectedRevision: 0 } }), 401));
  await check('登录错误密码不会成功', async () => status(await request(null, '/api/login', { method: 'POST', body: { username: 'alpha-admin', password: password() } }), 401));
  await check('未知账号不会暴露是否存在', async () => {
    const a = await request(null, '/api/login', { method: 'POST', body: { username: 'alpha-admin', password: password() } });
    const b = await request(null, '/api/login', { method: 'POST', body: { username: 'does-not-exist', password: password() } });
    status(a, 401); status(b, 401); assert.deepEqual(a.data, b.data);
  });
  await check('登录阻止跨源请求', async () => status(await request(null, '/api/login', { method: 'POST', headers: { Origin: 'https://attacker.invalid' }, body: { username: 'alpha-admin', password: accounts['alpha-admin'].password } }), 403));
  await check('登录要求Origin', async () => status(await request(null, '/api/login', { method: 'POST', includeOrigin: false, body: { username: 'alpha-admin', password: accounts['alpha-admin'].password } }), 403));
  await check('登录拒绝身份/权限额外字段', async () => status(await request(null, '/api/login', { method: 'POST', body: { username: 'alpha-admin', password: accounts['alpha-admin'].password, role: 'manager' } }), 400));
  await check('登录及HttpOnly SameSite cookie', async () => {
    const r = await login(admin, 'alpha-admin');
    const cookie = r.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Strict/i); assert.match(cookie, /Path=\//i);
    assert.equal(admin.user.role, 'manager'); assert.ok(!JSON.stringify(r.data).includes(accounts['alpha-admin'].password));
  });
  await check('各角色和第二浏览器独立登录', async () => {
    await login(admin2, 'alpha-admin'); await login(editor, 'alpha-editor'); await login(viewer, 'alpha-viewer'); await login(beta, 'beta-admin');
    assert.notEqual(admin.cookie, admin2.cookie); assert.notEqual(admin.csrf, admin2.csrf);
  });
  await check('已登录会话可读取且不泄露密码', async () => {
    const r = await request(admin, '/api/session'); ok(r); assert.equal(r.data.csrf, admin.csrf);
    assert.equal(r.data.user.username, 'alpha-admin');
    assert.ok(!JSON.stringify(r.data).includes(accounts['alpha-admin'].password));
  });
  await check('初始化只含合成记录且响应禁止缓存', async () => {
    const r = await request(admin, '/api/state'); ok(r); initial = r.data.state;
    assert.ok(initial.creators.length > 0); assert.match(r.headers.get('cache-control') || '', /no-store/i);
    for (const a of credentials) assert.ok(!r.text.includes(a.password));
  });
  await check('同团队跨cookie读取同一服务端状态', async () => assert.deepEqual(await state(admin2), initial));
  await check('只读成员读取同团队状态', async () => assert.deepEqual(await state(viewer), initial));
  await check('第二团队独立记录集合', async () => {
    betaInitial = await state(beta);
    const ids = new Set(initial.cooperations.map(r => r.id));
    assert.ok(betaInitial.cooperations.every(r => !ids.has(r.id)));
  });
  await check('伪造Host被拒绝', async () => {
    // fetch may normalize Host; use raw node:http so this exercises the real wire header.
    const responseStatus = await new Promise((resolve, reject) => {
      const req = http.request(origin + '/api/state', { headers: { Host: 'attacker.invalid', Cookie: admin.cookie } }, res => {
        res.resume(); res.on('end', () => resolve(res.statusCode));
      });
      req.once('error', reject); req.end();
    });
    assert.equal(responseStatus, 403);
  });
  await check('浏览器跨站读请求被拒绝', async () => status(await request(admin, '/api/state', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403));
  await check('后端源码与数据库路径不作为静态资源暴露', async () => {
    for (const route of ['/server.mjs', '/schema.sql', '/data.sqlite', '/.local-data/creator-desk.sqlite', '/.local-data/creator-desk.sqlite-wal', '/.local-data/creator-desk.sqlite-shm', '/output/api-acceptance.sqlite']) {
      const r = await request(admin, route); assert.equal(r.status, 404);
    }
  });
  await check('URL参数不能选择另一个团队', async () => status(await request(admin, '/api/state?teamId=beta'), 400));
  await check('缺失CSRF写入被拒', async () => {
    const s = await state(admin);
    status(await request(admin, '/api/creators', { method: 'POST', csrf: false, body: { input: newInput('csrfmissing'), expectedRevision: s.revision } }), 403);
  });
  await check('错误CSRF写入被拒', async () => {
    const s = await state(admin);
    status(await request(admin, '/api/creators', { method: 'POST', headers: { 'X-CSRF-Token': 'wrong-token' }, body: { input: newInput('csrfwrong'), expectedRevision: s.revision } }), 403);
  });
  await check('其他会话CSRF不可复用', async () => {
    const s = await state(admin);
    status(await request(admin, '/api/creators', { method: 'POST', headers: { 'X-CSRF-Token': admin2.csrf }, body: { input: newInput('csrfsession'), expectedRevision: s.revision } }), 403);
  });
  await check('跨源写入被拒', async () => {
    const s = await state(admin);
    status(await request(admin, '/api/creators', { method: 'POST', headers: { Origin: 'https://attacker.invalid' }, body: { input: newInput('crossorigin'), expectedRevision: s.revision } }), 403);
  });
  await check('非JSON写入被拒', async () => status(await request(admin, '/api/creators', { method: 'POST', raw: '{}', headers: { 'Content-Type': 'text/plain' } }), 415));
  await check('畸形JSON返回400', async () => status(await request(admin, '/api/creators', { method: 'POST', raw: '{invalid' }), 400));
  await check('数组根体和null输入返回400', async () => {
    status(await request(admin, '/api/creators', { method: 'POST', raw: '[]' }), 400);
    const s = await state(admin);
    status(await request(admin, '/api/creators', { method: 'POST', body: { input: null, expectedRevision: s.revision } }), 400);
  });
  await check('超限请求体返回413', async () => status(await request(admin, '/api/creators', { method: 'POST', raw: JSON.stringify({ padding: 'x'.repeat(300_000) }) }), 413));
  await check('viewer无法创建', async () => status((await create(viewer, newInput('viewer'))).r, 403));
  await check('viewer无法修改现有记录', async () => status(await update(viewer, initial.cooperations[0].id, input => { input.nextAction = '不可写'; }), 403));
  await check('viewer无法推进', async () => status(await transition(viewer, initial.cooperations[0].id, 'content'), 403));
  await check('viewer无法修改阶段配置', async () => {
    const s = await state(viewer);
    status(await request(viewer, '/api/settings', { method: 'POST', body: { labels: s.settings.stages.map(x => x.label), expectedRevision: s.revision } }), 403);
  });
  await check('editor无法创建给其他负责人', async () => status((await create(editor, newInput('otherowner', 'owner-b'))).r, 403));
  await check('editor无法改动其他负责人记录', async () => {
    const r = initial.cooperations.find(x => x.ownerId !== 'owner-a' && x.stageId !== 'completed');
    status(await update(editor, r.id, input => { input.nextAction = '越权写入'; }), 403);
  });
  await check('editor无法转交自己的记录', async () => {
    const r = initial.cooperations.find(x => x.ownerId === 'owner-a' && x.stageId !== 'completed');
    status(await update(editor, r.id, input => { input.ownerId = 'owner-b'; }), 403);
  });
  await check('editor无法修改阶段配置', async () => {
    const s = await state(editor);
    status(await request(editor, '/api/settings', { method: 'POST', body: { labels: s.settings.stages.map(x => x.label), expectedRevision: s.revision } }), 403);
  });
  await check('跨tenant记录ID更新返回404', async () => {
    const s = await state(beta), r = initial.cooperations[0];
    status(await request(beta, `/api/creators/${r.id}`, { method: 'PUT', body: { input: fields(initial, r), expectedRevision: s.revision, recordRevision: r.revision } }), 404);
  });
  await check('跨tenant记录ID推进返回404', async () => {
    const s = await state(beta), r = initial.cooperations[0];
    status(await request(beta, `/api/creators/${r.id}/transition`, { method: 'POST', body: { target: 'content', reason: '非法访问', expectedRevision: s.revision, recordRevision: r.revision } }), 404);
  });
  await check('客户端不能注入tenant或actor', async () => {
    const s = await state(admin);
    status(await request(admin, '/api/creators', { method: 'POST', body: { input: newInput('teamattack'), expectedRevision: s.revision, teamId: 'beta', actor: 'spoofed' } }), 400);
  });
  await check('客户端input不能注入ID或stage', async () => {
    const input = { ...newInput('extra'), id: 'injected', stageId: 'completed' };
    status((await create(admin, input)).r, 400);
  });
  await check('嵌套未知字段不能混入数据', async () => {
    const input = newInput('nestedextra'); input.sample.role = 'manager';
    status((await create(admin, input)).r, 400);
  });
  await check('未授权请求未改变任一团队数据', async () => {
    assert.deepEqual(await state(admin), initial); assert.deepEqual(await state(beta), betaInitial);
  });
  await check('体验角色拒绝匿名、非 A 队管理员、错 CSRF 和自定团队或负责人', async () => {
    const route = '/api/preview-role', options = { method: 'POST', body: { role: 'manager' } };
    status(await request(null, route, options), 401);
    for (const c of [viewer, editor, beta]) status(await request(c, route, options), 403);
    status(await request(admin, route, { ...options, csrf: false }), 403);
    for (const body of [{role:'viewer',teamId:'beta'}, {role:'editor',ownerId:'owner-b'}, {role:'invalid'}]) {
      status(await request(admin, route, { method: 'POST', body }), 400);
    }
  });
  await check('角色体验由服务端限制读写，保留真实操作者，其他会话权限不变', async () => {
    async function preview(role) {
      const r = await request(admin2, '/api/preview-role', { method:'POST', body:{role} }); ok(r);
      assert.notEqual(r.data.csrf, admin2.csrf);
      const stale = await request(admin2, '/api/preview-role', { method:'POST', body:{role:'manager'} });
      status(stale, 403); admin2.csrf = r.data.csrf;
      const identity = (await request(admin2, '/api/session')).data.user;
      assert.equal(identity.username, 'alpha-admin'); assert.equal(identity.role, role);
      assert.equal(identity.teamId, 'alpha'); assert.equal(identity.ownerId, role==='editor'?'owner-a':null);
    }
    await preview('viewer');
    status((await create(admin2, newInput('viewer_preview'))).r, 403);
    assert.equal((await request(admin, '/api/session')).data.user.role, 'manager');
    await preview('editor');
    status((await create(admin2, newInput('other_preview','owner-b'))).r, 403);
    const {r} = await create(admin2, newInput('editor_preview')); ok(r);
    assert.equal(r.data.state.logs[0].actor, accounts['alpha-admin'].name);
    await preview('manager');
  });
  await check('服务端校验危险URL', async () => {
    const input = newInput('badurl'); input.content.url = 'javascript:alert(1)'; status((await create(admin, input)).r, 400);
  });
  await check('服务端校验不存在日期', async () => {
    const input = newInput('baddate'); input.dueDate = '2026-02-30'; status((await create(admin, input)).r, 400);
  });
  await check('服务端校验字段长度和样品数', async () => {
    const input = newInput('badfields'); input.name = 'x'.repeat(81); status((await create(admin, input)).r, 400);
    const input2 = newInput('badquantity'); input2.sample.quantity = 0; status((await create(admin, input2)).r, 400);
  });
  await check('样品数拒绝字符串类型', async () => {
    const input = newInput('stringquantity'); input.sample.quantity = '1'; status((await create(admin, input)).r, 400);
  });
  await check('新建必寄记录拒绝缺失、空白样品名，不改变团队版本和日志', async () => {
    const before = await state(admin);
    for (const product of [undefined, '', '　 ']) {
      const input = newInput('missing_product'); input.sample.product = product;
      const { r } = await create(admin, input);
      status(r, 400); assert.match(r.data.error, /样品名称/);
    }
    assert.deepEqual(await state(admin), before);
  });
  await check('Juno 制作中和待验收的必寄记录均不能清空样品名', async () => {
    const before = await state(admin);
    const juno = before.creators.find(c => c.handle === 'demo_juno_studio');
    const records = [before.cooperations.find(x => x.creatorId === juno.id), before.cooperations.find(x => x.stageId === 'review')];
    for (const record of records) {
      assert.ok(record.sample.required && record.sample.product);
      const r = await update(admin, record.id, input => {
        input.sample.product = ' '; input.content.url = 'https://example.com/demo'; input.reviewNote = '合成验收';
      });
      status(r, 400); assert.match(r.data.error, /样品名称/);
    }
    assert.deepEqual(await state(admin), before);
  });
  await check('editor创建自己的记录并带服务端日志', async () => {
    const { r, before } = await create(editor, newInput('editor')); ok(r);
    const after = await state(editor); assert.equal(after.revision, before.revision + 1);
    const c = after.creators.find(x => x.handle === 'test_editor'); assert.ok(c);
    const record = after.cooperations.find(x => x.creatorId === c.id); assert.equal(record.ownerId, 'owner-a');
    assert.ok(after.logs.some(l => l.recordId === record.id && /测试运营 A|alpha-editor/.test(l.actor)));
  });
  await check('editor可以更新自己的记录', async () => {
    const s = await state(editor), c = s.creators.find(x => x.handle === 'test_editor'), r = s.cooperations.find(x => x.creatorId === c.id);
    ok(await update(editor, r.id, input => { input.nextAction = '负责人合法修改'; }));
    assert.equal((await state(admin2)).cooperations.find(x => x.id === r.id).nextAction, '负责人合法修改');
  });
  await check('重复账号被服务端拒绝且不改变状态', async () => {
    const s = await state(admin); status((await create(admin, newInput('editor'))).r, 400); assert.deepEqual(await state(admin), s);
  });
  await check('创建全流程记录；文本原样保存', async () => {
    const input = newInput('lifecycle'); input.notes = '<img src=x onerror=alert(1)> 合成文本';
    ok((await create(admin, input)).r);
    const s = await state(admin), c = s.creators.find(x => x.handle === 'test_lifecycle'); lifecycleId = s.cooperations.find(x => x.creatorId === c.id).id;
    assert.equal(s.cooperations.find(x => x.id === lifecycleId).notes, input.notes);
    assert.deepEqual(await state(admin2), s); assert.deepEqual(await state(beta), betaInitial);
  });
  await check('并发同版本写入只接受一项', async () => {
    const s = await state(admin);
    const responses = await Promise.all(['race_a', 'race_b'].map(tag => request(admin, '/api/creators', { method: 'POST', body: { input: newInput(tag), expectedRevision: s.revision } })));
    assert.equal(responses.filter(r => r.status >= 200 && r.status < 300).length, 1);
    assert.equal(responses.filter(r => r.status === 409).length, 1);
    const next = await state(admin); assert.equal(next.revision, s.revision + 1);
    assert.equal(next.creators.filter(c => ['test_race_a', 'test_race_b'].includes(c.handle)).length, 1);
  });
  await check('CAS旧全局版本不能覆盖新数据', async () => {
    const s = await state(admin), record = s.cooperations.find(r => r.id === lifecycleId), input = fields(s, record);
    ok(await update(admin2, lifecycleId, x => { x.nextAction = '另一个浏览器先保存'; }));
    const newer = await state(admin);
    status(await request(admin, `/api/creators/${lifecycleId}`, { method: 'PUT', body: { input, expectedRevision: s.revision, recordRevision: record.revision } }), 409);
    assert.deepEqual(await state(admin), newer);
  });
  await check('CAS旧记录版本不能覆盖新数据', async () => {
    const s = await state(admin), record = s.cooperations.find(r => r.id === lifecycleId);
    status(await request(admin, `/api/creators/${lifecycleId}`, { method: 'PUT', body: { input: fields(s, record), expectedRevision: s.revision, recordRevision: record.revision - 1 } }), 409);
    assert.deepEqual(await state(admin), s);
  });
  await check('禁止跨阶段和空原因', async () => {
    status(await transition(admin, lifecycleId, 'completed'), 400);
    status(await transition(admin, lifecycleId, 'contacted', ''), 400);
  });
  await check('完整合作流程及完成门槛', async () => {
    for (const target of ['contacted', 'sample', 'content', 'review']) ok(await transition(admin, lifecycleId, target));
    status(await transition(admin, lifecycleId, 'completed'), 400);
    ok(await update(admin, lifecycleId, input => { input.content.url = 'https://example.com/synthetic-delivery'; input.reviewNote = '合成验收通过'; }));
    ok(await transition(admin, lifecycleId, 'completed'));
    const s = await state(admin); assert.equal(s.cooperations.find(r => r.id === lifecycleId).stageId, 'completed');
    assert.ok(s.logs.filter(l => l.recordId === lifecycleId).length >= 7);
  });
  await check('完成记录锁定；有原因退回后可改', async () => {
    status(await update(admin, lifecycleId, input => { input.notes = '完成后不能直接写'; }), 400);
    ok(await transition(admin, lifecycleId, 'review', '合成验收要求补充'));
    ok(await update(admin, lifecycleId, input => { input.notes = '已合法退回修改'; }));
  });
  await check('manager允许改负责人和阶段名', async () => {
    ok(await update(admin, lifecycleId, input => { input.ownerId = 'owner-b'; }));
    const s = await state(admin), labels = s.settings.stages.map(x => x.label); labels[0] = '测试待合作';
    ok(await request(admin, '/api/settings', { method: 'POST', body: { labels, expectedRevision: s.revision } }));
    assert.equal((await state(admin)).settings.stages[0].label, '测试待合作');
    assert.deepEqual(await state(beta), betaInitial);
  });
  await check('数据库重启后持久保存；旧会话失效', async () => {
    const before = await state(admin); persistenceHandle = before.creators.find(c => c.handle === 'test_lifecycle').handle;
    await stop(); await start();
    status(await request(admin, '/api/state'), 401);
    await login(admin, 'alpha-admin'); assert.deepEqual(await state(admin), before);
    await login(beta, 'beta-admin'); assert.deepEqual(await state(beta), betaInitial);
  });
  await check('登出使旧cookie失效', async () => {
    const cookie = admin.cookie, csrfToken = admin.csrf;
    ok(await request(admin, '/api/logout', { method: 'POST', body: {} }));
    status(await request({ cookie, csrf: csrfToken }, '/api/state'), 401);
    status(await request({ cookie, csrf: csrfToken }, '/api/creators', { method: 'POST', body: { input: newInput('afterlogout'), expectedRevision: 0 } }), 401);
  });
  await check('服务端会话TTL到期后读写均拒绝', async () => {
    await stop(); await start({ sessionTtlMs: 200 });
    await login(admin, 'alpha-admin');
    ok(await request(admin, '/api/session'));
    await new Promise(resolve => setTimeout(resolve, 300));
    status(await request(admin, '/api/state'), 401);
    status(await request(admin, '/api/creators', { method: 'POST', body: { input: newInput('expired'), expectedRevision: 0 } }), 401);
  });
  await check('登录暴力尝试触发429限流', async () => {
    let limited = false;
    for (let i = 0; i < 35; i++) {
      const r = await request(null, '/api/login', { method: 'POST', body: { username: 'rate-limit-test', password: password() } });
      if (r.status === 429) { limited = true; assert.ok(r.headers.get('retry-after')); break; }
      assert.equal(r.status, 401);
    }
    assert.ok(limited);
  });
} finally { await stop(); }
const summary = { passed: results.filter(x => x.pass).length, failed: results.filter(x => !x.pass).length, total: results.length, persistenceHandle, results };
console.log(JSON.stringify(summary, null, 2));
process.exitCode = summary.failed ? 1 : 0;
