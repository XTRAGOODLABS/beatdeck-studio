// Pauses Native Instruments' two background helpers so Beatdeck can draw on the Maschine MK3 screens,
// and puts back exactly the ones that were running. It never starts a second copy.
const fs=require('fs');
const NAMES=['NIHardwareAgent','NIHostIntegrationAgent'];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=function createMk3Helpers({stateFile,run,uid,agentDirs=['/Library/LaunchAgents',require('os').homedir()+'/Library/LaunchAgents'],settle=1500}){
  let chain=Promise.resolve();
  const oneAtATime=fn=>(...a)=>{const p=chain.then(()=>fn(...a));chain=p.catch(()=>{});return p;};
  async function processes(){
    const r=await run('/bin/ps',['-axo','pid=,comm=']);
    if(!r.ok)throw new Error('Could not list running programs');
    return r.out.split('\n').map(l=>l.trim().match(/^(\d+)\s+(.+)$/)).filter(Boolean).map(m=>({pid:Number(m[1]),path:m[2]}));
  }
  const helperName=p=>NAMES.find(n=>p.path.endsWith('/'+n+'.app/Contents/MacOS/'+n));
  const readState=()=>{try{return JSON.parse(fs.readFileSync(stateFile,'utf8'));}catch{return null;}};
  async function status(){
    const list=await processes();
    return {paused:!!readState(),running:NAMES.filter(n=>list.some(p=>helperName(p)===n)),maschineOpen:list.some(p=>/\/Maschine[^/]*\.app\/Contents\/MacOS\/Maschine/.test(p.path))};
  }
  // the macOS startup entries that keep these helpers running, if there are any
  async function startupEntries(){
    const out=[];
    for(const dir of agentDirs){
      let files=[];try{files=fs.readdirSync(dir).filter(f=>f.endsWith('.plist'));}catch{}
      for(const f of files){
        const file=dir+'/'+f,r=await run('/usr/bin/plutil',['-convert','json','-o','-',file]);if(!r.ok)continue;
        let d;try{d=JSON.parse(r.out);}catch{continue;}
        const program=String(d.Program||(d.ProgramArguments||[])[0]||'')+' '+(d.ProgramArguments||[]).join(' ');
        if(!d.Label||!NAMES.some(n=>program.includes('/'+n+'.app')))continue;
        if((await run('/bin/launchctl',['print',`gui/${uid()}/${d.Label}`])).ok)out.push({label:d.Label,file});
      }
    }
    return out;
  }
  async function pause(){
    const s=await status();
    if(s.maschineOpen)return {ok:false,reason:'maschine-open'};
    if(s.paused)return {ok:true};
    const found=(await processes()).map(p=>({...p,name:helperName(p)})).filter(p=>p.name);
    if(!found.length)return {ok:true};
    const entries=await startupEntries();
    fs.writeFileSync(stateFile,JSON.stringify({entries,helpers:found.map(p=>({name:p.name,app:p.path.replace(/\/Contents\/MacOS\/[^/]+$/,'')}))}));
    for(const e of entries)await run('/bin/launchctl',['bootout',`gui/${uid()}/${e.label}`]);
    for(const p of (await processes()).filter(helperName))await run('/bin/kill',['-TERM',String(p.pid)]);
    for(let i=0;i<12;i++){if(!(await status()).running.length)return {ok:true};await wait(settle/6);}
    const left=(await status()).running;await resumeNow();
    return {ok:false,reason:'still-running',left};
  }
  async function resumeNow(){
    const saved=readState();if(!saved)return {ok:true,running:(await status()).running};
    for(const e of saved.entries||[])
      if(!(await run('/bin/launchctl',['print',`gui/${uid()}/${e.label}`])).ok)await run('/bin/launchctl',['bootstrap',`gui/${uid()}`,e.file]);
    await wait(settle);
    const wanted=[...new Map((saved.helpers||[]).map(h=>[h.name,h])).values()];
    let up=(await status()).running;
    for(const h of wanted)if(!up.includes(h.name))await run('/usr/bin/open',['-g','-j',h.app]);
    if(wanted.some(h=>!up.includes(h.name)))await wait(settle);
    up=(await status()).running;
    const missing=wanted.filter(h=>!up.includes(h.name)).map(h=>h.name);
    if(!missing.length)try{fs.unlinkSync(stateFile);}catch{}
    return {ok:!missing.length,running:up,missing};
  }
  return {status:oneAtATime(status),pause:oneAtATime(pause),resume:oneAtATime(resumeNow),isPaused:()=>!!readState()};
};
