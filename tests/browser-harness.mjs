import {createApplication} from '../server.mjs';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const output=join(root,'output','playwright',process.env.CREATOR_TEST_RUN||'');mkdirSync(output,{recursive:true});
const cli=process.env.PLAYWRIGHT_CLI_PATH||join(process.env.HOME,'.npm','_npx','31e32ef8478fbf80','node_modules','@playwright','cli','playwright-cli.js');
const suites={'--smoke':'smoke','--viewports':'browser-viewports','--drawer':'browser-drawer','--report':'browser-report'};
const suite=suites[process.argv[2]]||'browser-acceptance';
const run=promisify(execFile),suffix=Date.now(),session='creator-shared-'+suffix;
const credentials=[
 {username:'alpha-admin',teamId:'alpha',role:'manager',name:'A队管理员'},
 {username:'alpha-editor',teamId:'alpha',role:'editor',ownerId:'owner-a',name:'A队运营 A'},
 {username:'alpha-viewer',teamId:'alpha',role:'viewer',name:'A队只读成员'},
 {username:'beta-admin',teamId:'beta',role:'manager',name:'B队管理员'}
].map(c=>({...c,password:randomBytes(24).toString('base64url')}));
const app=createApplication({credentials,dbPath:join(root,'output','browser-'+suffix+'.sqlite')});
await new Promise((r,j)=>{app.server.once('error',j);app.server.listen(0,'127.0.0.1',r);});
const url='http://127.0.0.1:'+app.server.address().port;
async function command(args){return (await run(process.execPath,[cli,'-s='+session,...args],{cwd:root,timeout:240000,maxBuffer:2*1024*1024})).stdout;}
function redact(value){let s=String(value);for(const c of credentials)s=s.replaceAll(c.password,'[temporary credential redacted]');return s;}
let result;
try{
  const configPath=join(output,'cli.config.json');
  const cliConfig=JSON.parse(readFileSync(join(root,'.playwright','cli.config.json'),'utf8'));
  writeFileSync(configPath,JSON.stringify({...cliConfig,outputDir:output},null,2));
  const open=await command(['open',url,'--config',configPath]);
  writeFileSync(join(output,'initial-open.txt'),open);
  const snapshot=await command(['snapshot']);writeFileSync(join(output,'initial-login-snapshot.txt'),snapshot);
  const config={url,credentials:Object.fromEntries(credentials.map(c=>[c.username,c.password])),outputDir:output};
  const script=suite==='smoke'?'async(page)=>({title:await page.title(),login:await page.locator("#login-screen").isVisible(),workspaceHidden:!(await page.locator("#workspace").isVisible())})':readFileSync(join(root,'tests',suite+'.js'),'utf8').replace('__CONFIG__',JSON.stringify(config));
  const raw=await command(['run-code',script]);
  const match=raw.match(/### Result\n([\s\S]*?)(?:\n### |$)/);
  if(!match)throw new Error('Browser test failed: '+redact(raw));
  result=JSON.parse(redact(match[1]));
  if(result.passed===false)process.exitCode=1;
  writeFileSync(join(output,suite+'.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}catch(e){
  const clean=redact(e.stdout||e.message||e);writeFileSync(join(output,'browser-failure.txt'),clean);console.error(clean);process.exitCode=1;
}finally{
  try{await command(['close']);}catch{}
  await app.close();credentials.forEach(c=>{c.password='';});
}
