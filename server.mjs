import http from 'node:http';
import {networkInterfaces} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes, createHash, scryptSync, timingSafeEqual} from 'node:crypto';
import {readFileSync, mkdirSync, chmodSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const here=dirname(fileURLToPath(import.meta.url));
const version=readFileSync(join(here,'VERSION'),'utf8').trim();
const require=createRequire(import.meta.url);
const M=require('./public/model.js');
const token=()=>randomBytes(32).toString('base64url');
const digest=s=>createHash('sha256').update(s).digest('hex');
class HttpError extends Error {constructor(status,message){super(message);this.status=status;}}
const fail=(status,message)=>{throw new HttpError(status,message);};
const urlHost=ip=>ip.includes(':')?'['+ip+']':ip;
const loopback=ip=>ip==='127.0.0.1'||ip==='::1';
const socketIP=ip=>ip.replace(/^::ffff:/,'');
const privateIPv4=ip=>/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function object(value,allowed,required=allowed){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k))||required.some(k=>!Object.hasOwn(value,k)))fail(400,'请求字段不正确');
}
function input(value){
  object(value,['name','handle','market','category','ownerId','dueDate','nextAction','notes','sample','content','reviewNote'],['name','handle','market','ownerId','dueDate','nextAction','sample','content']);
  object(value.sample,['required','product','quantity','reference'],['required','quantity']);
  object(value.content,['brief','dueDate','url'],[]);
  if(typeof value.sample.quantity!=='number')fail(400,'样品数量须为数字');
}
function revision(n){if(!Number.isSafeInteger(n)||n<0)fail(400,'版本号格式不正确');}
function cookieValue(req){
  const cookies=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('cd_session='));
  if(cookies.length!==1)return null;
  const value=cookies[0].slice(11);return /^[A-Za-z0-9_-]{43}$/.test(value)?value:null;
}
async function body(req){
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))fail(415,'仅接受 JSON 请求');
  if(Number(req.headers['content-length'])>32768)fail(413,'请求过大');
  let size=0,chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>32768)fail(413,'请求过大');chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail(400,'JSON 格式不正确');}
}
export function createApplication({dbPath=join(here,'.local-data','creator-desk.sqlite'),credentials,sessionTtlMs=8*60*60*1000}={}){
  if(!Array.isArray(credentials)||credentials.length===0)throw new Error('需要本次运行的临时测试身份');
  mkdirSync(dirname(dbPath),{recursive:true,mode:0o700});
  const db=new DatabaseSync(dbPath);
  try{chmodSync(dbPath,0o600);}catch{}
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, state TEXT NOT NULL, revision INTEGER NOT NULL);');
  const identities=new Map();
  for(const c of credentials){
    if(!/^[a-z0-9-]{2,60}$/.test(c.username)||!['manager','editor','viewer'].includes(c.role)||!['alpha','beta'].includes(c.teamId)||typeof c.password!=='string'||c.password.length<16)throw new Error('临时身份配置不正确');
    if(c.role==='editor'&&!M.OWNERS.some(o=>o.id===c.ownerId))throw new Error('编辑者需有效负责人');
    const salt=randomBytes(16),hash=scryptSync(c.password,salt,32);
    identities.set(c.username,{salt,hash,user:{username:c.username,name:c.name||c.username,teamId:c.teamId,role:c.role,ownerId:c.ownerId||null}});
  }
  const dummySalt=randomBytes(16),dummyHash=scryptSync(token(),dummySalt,32);
  for(const teamId of new Set([...identities.values()].map(a=>a.user.teamId))){
    if(!db.prepare('SELECT id FROM teams WHERE id=?').get(teamId)){
      const s=M.seed();
      s.creators.forEach(c=>{c.name=(teamId==='alpha'?'A队 · ':'B队 · ')+c.name;});
      db.prepare('INSERT INTO teams(id,state,revision) VALUES(?,?,?)').run(teamId,JSON.stringify(s),s.revision);
    }
  }
  const sessions=new Map(),attempts=new Map();
  const security={
    'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'X-Frame-Options':'DENY','Cross-Origin-Resource-Policy':'same-origin'
  };
  function send(res,status,data,headers={}){res.writeHead(status,{...security,'Content-Type':'application/json; charset=utf-8',...headers});res.end(JSON.stringify(data));}
  function session(req,optional=false){
    const t=cookieValue(req),key=t?digest(t):null,s=key?sessions.get(key):null;
    if(!s||s.expires<=Date.now()){
      if(key)sessions.delete(key);
      if(optional)return null;
      fail(401,'登录已失效，请重新登录');
    }
    return s;
  }
  function state(user){const s=JSON.parse(db.prepare('SELECT state FROM teams WHERE id=?').get(user.teamId).state);M.validateState(s);return s;}
  function canWrite(user,record,fields){
    if(user.role==='viewer')fail(403,'只读成员不能修改资料');
    if(user.role==='editor'&&((record&&record.ownerId!==user.ownerId)||(fields&&fields.ownerId!==user.ownerId)))fail(403,'只能修改自己负责的合作，不能转交负责人');
  }
  function mutate(user,expected,operation){
    revision(expected);db.exec('BEGIN IMMEDIATE');
    try{
      const before=state(user);
      if(before.revision!==expected)fail(409,'团队资料已更新，请保留当前输入，刷新后重新编辑');
      let next;
      try{next=operation(before);}catch(e){if(e instanceof HttpError)throw e;fail(400,e.message);}
      const oldIds=new Set(before.logs.map(l=>l.id));
      next.logs.filter(l=>!oldIds.has(l.id)).forEach(l=>{l.actor=user.name;});
      M.validateState(next);
      db.prepare('UPDATE teams SET state=?,revision=? WHERE id=? AND revision=?').run(JSON.stringify(next),next.revision,user.teamId,expected);
      db.exec('COMMIT');return next;
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function checkLoginLimit(ip,username){
    const now=Date.now();
    for(const [key,row] of attempts)if(row.until<=now)attempts.delete(key);
    for(const [key,limit] of [['ip:'+ip,60],['user:'+username,8]]){
      const row=attempts.get(key);if(row&&row.n>=limit)fail(429,'尝试次数过多，请五分钟后重试');
    }
  }
  function failedLogin(ip,username){for(const key of ['ip:'+ip,'user:'+username]){const row=attempts.get(key)||{n:0,until:Date.now()+300000};row.n++;attempts.set(key,row);}}
  const assets=new Map([['/','index.html'],['/index.html','index.html'],['/style.css','style.css'],['/app.js','app.js'],['/model.js','model.js'],['/robots.txt','robots.txt']]);
  const server=http.createServer(async(req,res)=>{
    try{
      // Match the actual destination interface, never a forwarded host or arbitrary DNS name.
      const localIP=socketIP(req.socket.localAddress),port=req.socket.localPort,host=req.headers.host;
      const isLocal=loopback(localIP)&&loopback(socketIP(req.socket.remoteAddress));
      if(host!==urlHost(localIP)+':'+port&&!(isLocal&&host==='localhost:'+port))fail(403,'访问地址不正确');
      if(req.headers['sec-fetch-site']==='cross-site')fail(403,'拒绝跨站请求');
      const url=new URL(req.url,'http://'+host),path=url.pathname,method=req.method;
      if(url.search)fail(400,'本接口不接受查询参数');
      if(!path.startsWith('/api/')){
        if(!['GET','HEAD'].includes(method))fail(405,'请求方法不支持');
        const file=assets.get(path);if(!file)fail(404,'页面不存在');
        const type=file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/plain';
        const source=readFileSync(join(here,'public',file),'utf8');
        const data=file==='index.html'?source.replaceAll('{{VERSION}}',version):source;
        res.writeHead(200,{...security,'Content-Type':type+'; charset=utf-8'});res.end(method==='HEAD'?undefined:data);return;
      }
      if(!['GET','POST','PUT'].includes(method))fail(405,'请求方法不支持');
      if(method!=='GET'&&req.headers.origin!=='http://'+host)fail(403,'请求来源不正确');
      if(method==='GET'&&path==='/api/bootstrap'){
        const active=session(req,true);
        send(res,200,active?{user:active.user,csrf:active.csrf}:{user:null});return;
      }
      if(path==='/api/login'&&method==='POST'){
        const p=await body(req);object(p,['username','password']);
        if(typeof p.username!=='string'||p.username.length>60||typeof p.password!=='string'||p.password.length>256)fail(400,'登录信息格式不正确');
        const ip=req.socket.remoteAddress;checkLoginLimit(ip,p.username);
        const account=identities.get(p.username),hash=scryptSync(p.password,account?.salt||dummySalt,32),match=timingSafeEqual(hash,account?.hash||dummyHash);
        if(!account||!match){failedLogin(ip,p.username);fail(401,'账户或临时登录码不正确');}
        const prior=cookieValue(req);if(prior)sessions.delete(digest(prior));
        for(const [key,row] of sessions)if(row.expires<=Date.now())sessions.delete(key);
        if(sessions.size>=1000)fail(429,'会话数量过多');
        const canPreview=isLocal&&account.user.teamId==='alpha'&&account.user.role==='manager';
        const t=token(),s={user:{...account.user,canPreview},csrf:token(),expires:Date.now()+sessionTtlMs};sessions.set(digest(t),s);
        send(res,200,{user:s.user,csrf:s.csrf},{'Set-Cookie':'cd_session='+t+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+Math.floor(sessionTtlMs/1000)});return;
      }
      const s=session(req);
      if(method==='GET'&&path==='/api/session'){send(res,200,{user:s.user,csrf:s.csrf});return;}
      if(method==='GET'&&path==='/api/state'){send(res,200,{state:state(s.user),user:s.user});return;}
      if(method==='GET')fail(404,'接口不存在');
      if(req.headers['x-csrf-token']!==s.csrf)fail(403,'登录状态可能已变化，请保留当前输入并重新加载页面');
      const p=await body(req);
      // A different tab can switch role or sign out while the body is in flight.
      if(session(req)!==s||req.headers['x-csrf-token']!==s.csrf)fail(403,'登录状态已变化，请刷新页面');
      const user=s.user;
      if(method==='POST'&&path==='/api/logout'){
        object(p,[]);sessions.delete(digest(cookieValue(req)));send(res,200,{ok:true},{'Set-Cookie':'cd_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});return;
      }
      if(method==='POST'&&path==='/api/preview-role'){
        object(p,['role']);
        if(!isLocal||!user.canPreview)fail(403,'仅本机登录的 A 队管理员可体验测试角色');
        if(!['manager','editor','viewer'].includes(p.role))fail(400,'测试角色不正确');
        // Only narrow the manager's effective permissions. The team and audit identity stay fixed.
        s.user={...user,role:p.role,ownerId:p.role==='editor'?'owner-a':null};
        s.csrf=token();
        send(res,200,{user:s.user,csrf:s.csrf,state:state(s.user)});return;
      }
      let next;
      if(method==='POST'&&path==='/api/creators'){
        object(p,['input','expectedRevision']);input(p.input);canWrite(user,null,p.input);
        next=mutate(user,p.expectedRevision,before=>M.createCreator(before,p.input));
      }else if(method==='POST'&&path==='/api/settings'){
        object(p,['labels','expectedRevision']);if(user.role!=='manager')fail(403,'只有管理员可修改阶段名称');
        next=mutate(user,p.expectedRevision,before=>M.renameStages(before,p.labels));
      }else{
        const match=path.match(/^\/api\/creators\/([a-zA-Z0-9-]{1,80})(\/transition)?$/);
        if(!match||(!match[2]&&method!=='PUT')||(match[2]&&method!=='POST'))fail(404,'接口不存在');
        object(p,match[2]?['target','reason','expectedRevision','recordRevision']:['input','expectedRevision','recordRevision']);
        if(!match[2])input(p.input);revision(p.recordRevision);
        // Lookup only inside the caller's team before any version comparison.
        const existing=state(user).cooperations.find(r=>r.id===match[1]);if(!existing)fail(404,'合作记录不存在');
        canWrite(user,existing,p.input);
        next=mutate(user,p.expectedRevision,before=>{
          const record=before.cooperations.find(r=>r.id===match[1]);
          if(!record)fail(404,'合作记录不存在');
          canWrite(user,record,p.input);
          if(record.revision!==p.recordRevision)fail(409,'合作记录已更新，请刷新后重新编辑');
          return match[2]?M.transition(before,record.id,p.target,p.reason,p.recordRevision):M.updateCreator(before,record.id,p.input,p.recordRevision);
        });
      }
      send(res,200,{state:next,user});
    }catch(e){send(res,e instanceof HttpError?e.status:500,{error:e instanceof HttpError?e.message:'服务暂时无法处理，请刷新核对保存状态'},e.status===429?{'Retry-After':'300'}:{});}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  return {server,close:async()=>{sessions.clear();if(server.listening){server.closeIdleConnections();await new Promise((r,j)=>server.close(e=>e?j(e):r()));}db.close();}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const credentials=[
    {username:'alpha-admin',teamId:'alpha',role:'manager',name:'A队管理员'},
    {username:'alpha-editor',teamId:'alpha',role:'editor',ownerId:'owner-a',name:'A队运营 A'},
    {username:'alpha-viewer',teamId:'alpha',role:'viewer',name:'A队只读成员'},
    {username:'beta-admin',teamId:'beta',role:'manager',name:'B队管理员'}
  ].map(c=>({...c,password:randomBytes(18).toString('base64url')}));
  const port=Number(process.env.PORT||process.env.CREATOR_DESK_PORT||5408);
  const host=process.env.HOST||'0.0.0.0';
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('端口格式不正确');
  const app=createApplication({credentials});
  app.server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'端口已被使用，请用 PORT 指定其他端口，勿关闭其他项目。':e.message);process.exitCode=1;});
  app.server.listen(port,host,()=>{
    const bind=app.server.address().address;
    const addresses=bind==='0.0.0.0'||bind==='::'
      ? ['127.0.0.1',...Object.values(networkInterfaces()).flat().filter(x=>!x.internal&&privateIPv4(x.address)).map(x=>x.address)]
      : [bind];
    console.log('\n伙伴工作台 v'+version+' · 监听 '+urlHost(bind)+':'+port);
    for(const ip of new Set(addresses))console.log((loopback(ip)?'本机':'局域网')+'  http://'+urlHost(ip)+':'+port+'/');
    console.log('\n本机体验请用 alpha-admin 登录，点击顶栏切换测试角色。\n以下临时登录码仅本次运行有效，不写入文件。\n');
    credentials.forEach(c=>console.log(c.username+'  '+c.password));
    credentials.forEach(c=>{c.password='';});
    console.log('\nSQLite 数据保留；重启后需使用新登录码。按 Ctrl+C 停止。');
  });
  let stopping=false;
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{if(stopping)return;stopping=true;await app.close();process.exit(0);});
}
