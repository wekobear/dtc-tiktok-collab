import {spawn} from 'node:child_process';
import net from 'node:net';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cpSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const reports=join(root,'output','playwright',process.env.CREATOR_TEST_RUN||'');mkdirSync(reports,{recursive:true});
const cwd=mkdtempSync(join(root,'output','launcher-'));
async function launch(legacy){
  const probe=net.createServer();
  await new Promise(r=>probe.listen(0,'127.0.0.1',r));
  const port=probe.address().port;
  await new Promise(r=>probe.close(r));
  const env=legacy?{HOST:'127.0.0.1',PORT:'',CREATOR_DESK_PORT:String(port)}
    :{HOST:'0.0.0.0',PORT:String(port),CREATOR_DESK_PORT:'invalid'};
  const child=spawn('/bin/zsh',[join(cwd,'启动本机共享版.command')],{
    cwd,env:{...process.env,...env},detached:true,stdio:['ignore','pipe','ignore']
  });
  let output='';
  const exited=new Promise(r=>child.once('exit',r));
  try{
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('launcher did not become ready')),10000);
      child.stdout.on('data',chunk=>{
        output+=chunk;
        if(output.includes('按 Ctrl+C 停止。')){clearTimeout(timeout);resolve();}
      });
      exited.then(code=>{clearTimeout(timeout);reject(new Error('launcher exited '+code));});
    });
    const url='http://127.0.0.1:'+port;
    const html=await fetch(url),unauth=await fetch(url+'/api/state');
    const result={host:env.HOST,portSource:legacy?'CREATOR_DESK_PORT':'PORT',httpStatus:html.status,
      loginPage:(await html.text()).includes('id="login-screen"'),unauthorizedStatus:unauth.status,
      fourEphemeralIdentities:['alpha-admin','alpha-editor','alpha-viewer','beta-admin'].every(x=>output.includes(x)),
      credentialValuesRecorded:false};
    assert.ok(output.includes('监听 '+env.HOST+':'+port));
    assert.ok(result.httpStatus===200&&result.unauthorizedStatus===401&&result.loginPage&&result.fourEphemeralIdentities);
    const lan=output.match(/局域网\s+(http:\/\/[\d.]+:\d+)/)?.[1];
    if(!legacy&&lan){
      const password=output.match(/^alpha-admin\s+(\S+)/m)?.[1];
      const headers={Origin:lan,'Content-Type':'application/json'};
      const login=await fetch(lan+'/api/login',{method:'POST',headers,body:JSON.stringify({username:'alpha-admin',password})});
      assert.equal(login.status,200);
      const {user,csrf}=await login.json();
      assert.equal(user.canPreview,false);
      headers.Cookie=login.headers.get('set-cookie').split(';')[0];
      headers['X-CSRF-Token']=csrf;
      const state=await fetch(lan+'/api/state',{headers});
      const preview=await fetch(lan+'/api/preview-role',{method:'POST',headers,body:'{"role":"viewer"}'});
      const logout=await fetch(lan+'/api/logout',{method:'POST',headers,body:'{}'});
      result.lan={login:login.status,state:state.status,preview:preview.status,logout:logout.status};
      assert.deepEqual(result.lan,{login:200,state:200,preview:403,logout:200});
    }else if(!legacy)result.lan='skipped: no private IPv4';
    return result;
  }finally{
    if(child.exitCode===null&&child.signalCode===null){process.kill(-child.pid,'SIGTERM');await exited;}
    output='';
  }
}
try{
  for(const name of ['启动本机共享版.command','server.mjs','VERSION','public'])cpSync(join(root,name),join(cwd,name),{recursive:true});
  const result={legacy:await launch(true),standard:await launch(false)};
  writeFileSync(join(reports,'launcher-smoke.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}finally{rmSync(cwd,{recursive:true,force:true});}
