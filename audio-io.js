// Sound in and out: play through any sound card (including the Maschine MK3's) and record its input into a Chops track.
(function(){
  'use strict';
  const KEY='beatdeck:audio-io:v1',MAX=180;
  const saved=store.get(KEY)||{},cfg={out:saved.out||'',route:['both','main','phones'].includes(saved.route)?saved.route:'both',input:saved.input||'',channels:['stereo','1','2'].includes(saved.channels)?saved.channels:'stereo'};
  const keep=()=>store.set(KEY,cfg),routed=new WeakMap(),wait=ms=>new Promise(r=>setTimeout(r,ms));
  let outs=[],ins=[],note='',inNote='',stream=null,rc=null,tap=null,hear=null,rec=null,level=0,busy=false,job=Promise.resolve();
  const clean=l=>l.replace(/\s*\((?:[0-9a-f]{4}:[0-9a-f]{4}|Built-in|Virtual|Bluetooth)\)\s*$/i,'');
  async function devices(){
    let list=[];try{list=await navigator.mediaDevices.enumerateDevices();}catch{}
    const pick=k=>list.filter(d=>d.kind===k&&d.label&&!['default','communications'].includes(d.deviceId)).map(d=>({id:d.deviceId,name:clean(d.label)}));
    outs=pick('audiooutput');ins=pick('audioinput');
  }
  /* ---- out ---- */
  function wire(ctx){
    const lim=ctx._bdLim,dest=ctx.destination;if(!lim)return;
    routed.get(ctx)?.forEach(n=>{try{n.disconnect();}catch{}});try{lim.disconnect();}catch{}
    const four=!!cfg.out&&dest.maxChannelCount>=4;
    if(!four||cfg.route==='main'){dest.channelCount=Math.min(2,dest.maxChannelCount);dest.channelInterpretation='speakers';lim.connect(dest);routed.set(ctx,[]);return;}
    dest.channelCount=4;dest.channelCountMode='explicit';dest.channelInterpretation='discrete';
    const two=ctx.createGain();two.channelCount=2;two.channelCountMode='explicit';const split=ctx.createChannelSplitter(2),merge=ctx.createChannelMerger(4);
    lim.connect(two);two.connect(split);for(const base of cfg.route==='phones'?[2]:[0,2]){split.connect(merge,0,base);split.connect(merge,1,base+1);}merge.connect(dest);routed.set(ctx,[two,split,merge]);
  }
  function apply(){return job=job.catch(()=>{}).then(async()=>{
    const ctx=ac;if(!ctx||typeof ctx.startRendering==='function'||ctx.state==='closed')return;
    const d=cfg.out?outs.find(x=>x.name===cfg.out):null,id=d?d.id:'';note='';
    try{if((ctx.sinkId||'')!==id)await ctx.setSinkId(id);if(cfg.out&&!d)note=cfg.out+' is not connected. Playing through the Mac for now.';}
    catch(e){note='Could not use '+cfg.out+' ('+e.message+'). Playing through the Mac.';try{await ctx.setSinkId('');}catch{}}
    wire(ctx);render();
  });}
  const olderBus=buildBus;buildBus=ctx=>{olderBus(ctx);if(typeof ctx.startRendering!=='function')Promise.resolve().then(apply);};
  /* ---- in ---- */
  const WORK=`registerProcessor('bd-rec',class extends AudioWorkletProcessor{process(i){const c=i[0];if(c&&c.length){this.port.postMessage([c[0].slice(),(c[1]||c[0]).slice()]);}return true;}});`;
  async function inputOn(){
    if(stream)return true;inNote='Turning on the input…';render();
    try{
      if(window.beatdeckAudio&&!(await window.beatdeckAudio.askMic()))throw new Error('Your Mac is blocking sound input. Open System Settings › Privacy & Security › Microphone and switch on Beatdeck');
      await devices();const d=ins.find(x=>x.name===cfg.input);
      if(cfg.input&&!d)throw new Error(cfg.input+' is not connected');
      stream=await navigator.mediaDevices.getUserMedia({audio:{...(d?{deviceId:{exact:d.id}}:{}),echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:{ideal:2}}});
      await devices();
      rc=new AudioContext();const url=URL.createObjectURL(new Blob([WORK],{type:'text/javascript'}));await rc.audioWorklet.addModule(url);URL.revokeObjectURL(url);
      const src=rc.createMediaStreamSource(stream);tap=new AudioWorkletNode(rc,'bd-rec',{numberOfOutputs:0});src.connect(tap);if(rc.state!=='running')await rc.resume();
      tap.port.onmessage=e=>{let [l,r]=e.data;if(cfg.channels==='1')r=l;else if(cfg.channels==='2')l=r;
        let p=0;for(let i=0;i<l.length;i++)p=Math.max(p,Math.abs(l[i]),Math.abs(r[i]));level=Math.max(p,level*.985);if(p>=.999)clipAt=performance.now();
        if(rec){rec.l.push(l);rec.r.push(r);rec.n+=l.length;if(rec.n>=rc.sampleRate*MAX)stopRec();}};
      stream.getAudioTracks()[0].onended=()=>{if(rec)stopRec();inputOff();inNote='The input was disconnected.';render();};
      inNote='';render();return true;
    }catch(e){inputOff();inNote=(e.name==='NotAllowedError'?'Your Mac is blocking sound input. Open System Settings › Privacy & Security › Microphone and switch on Beatdeck':e.message)+'.';render();return false;}
  }
  let clipAt=-1e9,counting=false;
  function inputOff(){hearing(false);stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});stream=null;tap=null;level=0;rc?.close().catch(()=>{});rc=null;render();}
  function hearing(on){try{hear?.node.disconnect();}catch{}hear=null;if(on&&stream){wake();const n=ac.createMediaStreamSource(stream);n.connect(ac._bdLim);hear={node:n,ctx:ac};}render();}
  function freeTrack(){if(!sampleBuf)return activeChopTrack;stashActiveChopTrack();return chopTracks.findIndex(t=>!t.sampleBuf);}
  async function startRec(){
    if(busy||rec)return;busy=true;
    try{const t=freeTrack();if(t<0){inNote='All four Chops tracks are full. Remove a sample first.';render();return;}
      if(!await inputOn())return;let at=t;
      if(window.BeatdeckCount?.bars()){
        counting=true;inNote='';render();const go=await window.BeatdeckCount.run('input',.01);counting=false;
        if(!go||!stream){inNote=stream?'Stopped before recording started.':inNote;render();return;}
        at=freeTrack();if(at<0){inNote='All four Chops tracks are full. Remove a sample first.';render();return;}}
      rec={l:[],r:[],n:0,track:at};inNote='';render();}finally{busy=false;}
  }
  async function stopRec(){
    const r=rec;if(!r)return;const sr=rc.sampleRate;rec=null;busy=true;render();
    try{
      if(r.n<sr*.05){inNote='That was too short to keep.';return;}
      const b=rc.createBuffer(2,r.n,sr);['l','r'].forEach((k,c)=>{const d=b.getChannelData(c);let o=0;for(const x of r[k]){d.set(x,o);o+=x.length;}});
      let peak=0;const d0=b.getChannelData(0),d1=b.getChannelData(1);for(let i=0;i<d0.length;i++)peak=Math.max(peak,Math.abs(d0[i]),Math.abs(d1[i]));
      const t=new Date(),name=`Recording ${t.getHours()%12||12}.${String(t.getMinutes()).padStart(2,'0')}.${String(t.getSeconds()).padStart(2,'0')}`;
      BD.selectTrack(r.track);await loadSampleFile(new File([encodeWav(b)],name+'.wav',{type:'audio/wav'}),{track:r.track});
      inNote=peak<.002?'Recorded, but it was silent. Check the cable and which input is picked.':`Recorded ${(r.n/sr).toFixed(1)} seconds onto Chops ${r.track+1}.`;
    }catch(e){inNote='Could not keep that recording ('+e.message+').';}finally{busy=false;render();}
  }
  const toggle=()=>rec?stopRec():counting?window.BeatdeckCount.cancel():startRec();
  /* ---- controls on the Sample page ---- */
  const css=document.createElement('style');css.textContent='#audioIO{border:1px solid #3a4050;border-radius:6px;padding:8px 10px;margin:8px 12px;color:#e8eaf0;font-size:12px}#audioIO button.mini{background:#2a2f39!important;color:#fff!important;border:1px solid #535964!important}#audioIO button.mini:disabled{opacity:.5}#audioIO .r{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}#audioIO label,#audioIO summary,#audioIO span{color:#e8eaf0}#audioIO label{display:inline-flex;gap:6px;align-items:center}#audioIO summary{cursor:pointer;font-weight:600}#audioIO details{margin-top:8px}#audioIO details .r{margin-top:8px}#audioIO button.mini.rec{background:#c62828!important;color:#fff!important;border-color:#c62828!important}#audioMeter{width:130px;height:9px;background:#2a2f39;border-radius:5px;overflow:hidden}#audioMeter i{display:block;height:100%;width:0;background:#30c060}';document.head.append(css);
  const box=document.createElement('section');box.id='audioIO';box.setAttribute('aria-label','Sound in and out');
  const el=(t,p={},...k)=>{const e=document.createElement(t);for(const [a,v]of Object.entries(p))a in e?e[a]=v:e.setAttribute(a,v);e.append(...k);return e;};
  const pickList=(label,list,value,first,change)=>{const s=el('select',{className:'kitsel',onchange:()=>change(s.value)});s.setAttribute('aria-label',label);s.append(el('option',{value:'',textContent:first}));const names=[...new Set(list.map(d=>d.name))];if(value&&!names.includes(value))names.push(value);for(const n of names)s.append(el('option',{value:n,textContent:n+(list.some(d=>d.name===n)?'':' (not connected)')}));s.value=value;return el('label',{},label,s);};
  const recBtnIO=el('button',{type:'button',className:'mini',onclick:()=>toggle()}),inBtn=el('button',{type:'button',className:'mini',onclick:()=>stream?inputOff():inputOn()}),bar=el('i'),meter=el('div',{id:'audioMeter',title:'Input level'},bar),said=el('span',{id:'audioIOStatus',role:'status'}),hearBox=el('input',{type:'checkbox',onchange:()=>hearing(hearBox.checked)});
  // How often Beatdeck itself got to a step too late. Zero while it still skips = the sound card or its cable.
  const behind=el('span',{id:'soundBehind'});let late=0,worst=0;const oldStep=scheduleStep;scheduleStep=(s,t)=>{const by=ac.currentTime-t;if(by>.003){late++;worst=Math.max(worst,by);}planning=true;try{return oldStep(s,t);}finally{planning=false;}};
  // Steps are planned a little ahead. When you stop, drop the ones that haven't sounded yet.
  let planning=false,ahead=[];
  for(const P of [AudioBufferSourceNode.prototype,OscillatorNode.prototype]){const go=P.start;P.start=function(t=0,...r){if(planning&&this.context===ac){ahead=ahead.filter(x=>x.t>ac.currentTime);ahead.push({n:this,t});}return go.call(this,t,...r);};}
  const oldHalt=stop;stop=()=>{const now=ac?.currentTime||0;for(const x of ahead)if(x.t>now+.004)try{x.n.disconnect();}catch{}ahead=[];oldHalt();};
  setInterval(()=>{const x='Late steps since opening: '+late+(late?' (worst '+Math.round(worst*1000)+' ms)':'');if(behind.textContent!==x)behind.textContent=x;},1000);
  const set=el('div'),more=el('details',{},el('summary',{textContent:'Sound card settings'}),set);
  box.append(el('div',{className:'r'},recBtnIO,inBtn,meter,el('label',{},hearBox,'Hear the input'),said),more);
  function render(){
    recBtnIO.textContent=rec?'■ Stop recording':counting?'■ Cancel count-in':'● Record input';recBtnIO.classList.toggle('rec',!!rec);inBtn.textContent=stream?'Input off':'Input on';inBtn.disabled=!!rec;hearBox.checked=!!hear;hearBox.disabled=!stream;
    said.textContent=inNote||note||(rec?'':stream?'Input is on.':'');
    if(set.contains(document.activeElement)&&document.activeElement.tagName==='SELECT')document.activeElement.blur();
    const four=!!cfg.out&&(ac?.destination.maxChannelCount>=4||/maschine mk3/i.test(cfg.out));
    const route=el('select',{className:'kitsel',onchange:()=>{cfg.route=route.value;keep();apply();}});route.setAttribute('aria-label','Send sound to');for(const [v,t]of [['both','Speakers and headphones'],['main','Speakers only'],['phones','Headphones only']])route.append(el('option',{value:v,textContent:t}));route.value=cfg.route;
    const ch=el('select',{className:'kitsel',onchange:()=>{cfg.channels=ch.value;keep();}});ch.setAttribute('aria-label','Input channels');for(const [v,t]of [['stereo','Stereo (1 + 2)'],['1','Input 1 only'],['2','Input 2 only']])ch.append(el('option',{value:v,textContent:t}));ch.value=cfg.channels;
    const buf=el('select',{className:'kitsel',onchange:()=>{store.set('beatdeck:sound-buffer',buf.value);if(ac)restartSound();}});buf.setAttribute('aria-label','Sound buffer');for(const [v,t]of [['smooth','Smooth (fewer skips)'],['fast','Fast (quicker pads)']])buf.append(el('option',{value:v,textContent:t}));buf.value=store.get('beatdeck:sound-buffer')==='fast'?'fast':'smooth';
    set.replaceChildren(el('div',{className:'r'},pickList('Play through',outs,cfg.out,'Same as the Mac',v=>{cfg.out=v;keep();wake();apply();}),...(four?[el('label',{},'Send to',route)]:[])),
      el('div',{className:'r'},pickList('Record from',ins,cfg.input,'Same as the Mac',v=>{cfg.input=v;keep();const was=!!stream;if(rec)stopRec();inputOff();if(was)inputOn();}),el('label',{},'Use',ch)),el('div',{className:'r'},el('label',{},'Sound buffer',buf),behind));
  }
  setInterval(()=>{if(hear&&hear.ctx!==ac)hearing(true);if(!stream)level=0;bar.style.width=Math.min(100,Math.sqrt(level)*100)+'%';bar.style.background=performance.now()-clipAt<900?'#ff3b30':level>.7?'#ffb640':'#30c060';const c=counting&&window.BeatdeckCount.state();if(c)said.textContent=c.beat<0?'Get ready…':`Count-in: bar ${c.bar+1} of ${c.bars}, beat ${c.beat+1}`;if(rec)said.textContent=`Recording to Chops ${rec.track+1} · ${(rec.n/rc.sampleRate).toFixed(1)}s`+(performance.now()-clipAt<900?' · too loud':'');},80);
  byId('samplerDrawer').querySelector('.sampler-head').after(box);
  const refresh=async()=>{await devices();render();await apply();};
  navigator.mediaDevices?.addEventListener('devicechange',()=>{setTimeout(refresh,400);});
  window.BeatdeckAudio={wire,toggle,inputOn,inputOff,state:()=>({recording:!!rec,seconds:rec?rec.n/rc.sampleRate:0,track:rec?.track,level,input:!!stream,note:inNote,out:note,cfg:{...cfg},outs,ins}),set:(k,v)=>{cfg[k]=v;keep();return refresh();}};
  render();refresh();
})();
