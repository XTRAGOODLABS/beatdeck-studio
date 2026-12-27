// Shows progress while saved songs are copied from the old folder to this Mac.
(function(){
  'use strict';
  const api=window.beatdeckProjects;if(!api?.songMove)return;
  const el=(t,p={},...k)=>{const e=document.createElement(t);Object.assign(e,p);e.append(...k);return e;};
  document.head.append(el('style',{textContent:'#songMove{position:fixed;left:50%;bottom:66px;transform:translateX(-50%);z-index:9999;display:flex;gap:12px;align-items:center;max-width:min(720px,92vw);padding:10px 14px;border:1px solid #ff8a1e;border-radius:8px;background:#14171d;color:#fff;font-size:13px;box-shadow:0 6px 24px #000a}#songMove[hidden]{display:none}#songMove button{background:#2a2f39!important;color:#fff!important;border:1px solid #535964!important}'}));
  const said=el('span'),again=el('button',{type:'button',className:'mini',textContent:'Try again',onclick:()=>look(true)}),close=el('button',{type:'button',className:'mini',textContent:'Close',onclick:()=>{shut=true;box.hidden=true;}}),box=el('div',{id:'songMove',hidden:true},said,again,close);box.setAttribute('role','status');document.body.append(box);
  let shut=false,seen=false,timer=0;
  async function look(retry){
    clearTimeout(timer);if(retry)shut=false;
    const m=await api.songMove(!!retry);if(!m||m.error)return;
    const busy=m.state==='looking'||m.state==='copying',songs=n=>n+(n===1?' song':' songs');
    if(m.state==='copying'&&m.total){seen=true;said.textContent=`Copying your songs to this Mac: ${Math.min(m.total,m.copied+m.failed.length+1)} of ${m.total} (${m.name})`;}
    else if(m.state==='waiting'){seen=true;said.textContent=m.failed.length?`Copied ${songs(m.copied)}. Could not copy: ${m.failed.join(', ')}`:"Your older songs are on a drive that isn't answering. Check that it is plugged in, then try again.";}
    else if(m.state==='done'&&m.copied)said.textContent=`${songs(m.copied)} copied to this Mac, in Music > Beatdeck Songs. The originals were left alone.`;
    box.hidden=shut||!(m.state==='waiting'||m.state==='copying'&&m.total||m.state==='done'&&m.copied);again.hidden=m.state!=='waiting';
    if(busy)timer=setTimeout(look,400);else if(m.state==='done'&&m.copied)timer=setTimeout(()=>{box.hidden=true;},15000);
  }
  setTimeout(()=>look(),1500);
})();
