// Stems: split a Chops sample into drums, bass, vocals and other, one per Chops track.
(function(){
  'use strict';
  const NAMES=['Drums','Bass','Vocals','Other'],FILES=['drums','bass','vocals','other'],COLORS=['#ff5a4f','#ffb640','#30b0ff','#4cff3a'],KEEP='stemsBefore',api=window.beatdeckStems;
  const END=/^(.*) - (Drums|Bass|Vocals|Other)$/;
  let phase='idle',pct=0,since=0,text='',sure=0,ready=null,before=null,again=0,held=[false,false,false,false];
  const nameOf=i=>i===chopContextTrack?sampleName:chopTracks[i].sampleName,bufOf=i=>i===chopContextTrack?sampleBuf:chopTracks[i].sampleBuf;
  // The four tracks are a stem set when their names say so. Names are saved with the song, so this survives reopening it.
  function base(){let b=null;for(let i=0;i<NCHOP;i++){const m=bufOf(i)&&END.exec(nameOf(i)||'');if(!m||m[2]!==NAMES[i]||b!==null&&m[1]!==b)return null;b=m[1];}return b;}
  const isStem=lane=>isChopLane(lane)&&base()!==null;

  /* ---- mute that works mid-sound: the stem keeps running silently, so it drops back in on time ---- */
  function open(lane,run){if(!laneMuted[lane]||!isStem(lane))return run();laneMuted[lane]=false;try{return run();}finally{laneMuted[lane]=true;}}
  let call=0,seen=new Map();
  const oldHits=scheduleHits;scheduleHits=(...a)=>{call++;seen.clear();return oldHits(...a);};
  const oldTrigger=trigger;trigger=(lane,t,vel,slice)=>{
    if(!isStem(lane))return oldTrigger(lane,t,vel,slice);
    // the Feel setting nudges each hit; all four stems must get the same nudge or they drift apart
    const mine='n'+lane+':'+slice,k=seen.get(mine)||0,key=slice+':'+k;seen.set(mine,k+1);
    if(seen.has(key))t=seen.get(key);else seen.set(key,t);
    return open(lane,()=>oldTrigger(lane,t,vel,slice));
  };
  const oldVoice=playSamplerVoice;playSamplerVoice=(...a)=>open(CHOP+chopContextTrack,()=>oldVoice(...a));
  let ctxSeen=null;
  function gainTo(l,off){const g=laneGains[l]?.gain;if(!g)return;const t=ac.currentTime,v=off?0:laneVol[l];g.cancelScheduledValues(t);g.setTargetAtTime(v,t,.004);g.setValueAtTime(v,t+.04);}
  function sync(force){
    if(!ac||ac.state==='closed'||typeof ac.startRendering==='function')return;
    if(ctxSeen!==ac){ctxSeen=ac;held.fill(false);}
    for(let i=0;i<NCHOP;i++){const l=CHOP+i,off=laneMuted[l]&&isStem(l);if(off!==held[i]||force===true&&off)gainTo(l,off);held[i]=off;}
  }
  const oldBus=buildBus;buildBus=ctx=>{oldBus(ctx);for(let i=0;i<NCHOP;i++){const l=CHOP+i;if(laneMuted[l]&&isStem(l))laneGains[l].gain.value=0;}};
  const oldStop=stop;stop=()=>{oldStop();sync(true);};
  const oldVol=setLaneVol;setLaneVol=(...a)=>{if(isStem(a[0])&&ac&&laneGains[a[0]])laneGains[a[0]].gain.cancelScheduledValues(ac.currentTime);oldVol(...a);if(laneMuted[a[0]]&&isStem(a[0])&&laneGains[a[0]])laneGains[a[0]].gain.value=0;};
  machine.addEventListener('click',e=>{if(e.target.closest('[data-mute]'))sync();});
  const mute=i=>{machine.querySelector(`[data-mute="${CHOP+i}"]`)?.click();sync();render();};

  /* ---- play a chop on the picked stem only, for as long as the pad is held ---- */
  const voices=new Map();
  function padOn(pad,v){padOff(pad);const hold={off:false,list:[]};voices.set(pad,hold);
    withSound(()=>{if(hold.off)return;const voice=playChopPad(pad,v,{gated:true,forceGate:true,track:activeChopTrack});if(voice)hold.list.push(voice);syncSamplerControls();});}
  function padOff(pad){const h=voices.get(pad);if(!h)return;voices.delete(pad);h.off=true;for(const v of h.list)v.release();}

  /* ---- notes ---- */
  const copyCell=(to,from)=>{for(const k of Object.keys(to))delete to[k];Object.assign(to,from,from.notes?{notes:from.notes.map(n=>({...n,id:seqId()}))}:{});};
  const blank=()=>({...emptySteps()[CHOP][0]});
  function pages(){const out=patterns.map((rows,i)=>['p'+i,rows]);for(const s of seqSections())ensureRegionPages(s).forEach((rows,b)=>out.push([s.id+'/'+b,rows]));return out;}
  function spread(src){
    for(const [,rows]of pages())for(let i=0;i<NCHOP;i++)if(i!==src)rows[CHOP+i].forEach((c,s)=>copyCell(c,rows[CHOP+src][s]));
    const own=seqEvents.filter(e=>e.type==='note'&&e.lane===CHOP+src),rest=seqEvents.filter(e=>!(e.type==='note'&&isChopLane(e.lane)));
    seqEvents=rest.concat(...NAMES.map((_,i)=>own.map(e=>i===src?e:{...e,id:seqId(),lane:CHOP+i}))).sort((a,b)=>a.tick-b.tick);
  }
  const snapNotes=()=>({pages:Object.fromEntries(pages().map(([k,rows])=>[k,JSON.parse(JSON.stringify(rows.slice(CHOP,CHOP+NCHOP)))])),events:JSON.parse(JSON.stringify(seqEvents.filter(e=>e.type==='note'&&isChopLane(e.lane))))});
  function notesBack(b){
    const same=b.project===currentProject.id;
    for(const [k,rows]of pages()){const now=JSON.parse(JSON.stringify(rows[CHOP])),old=same&&b.notes.pages[k];
      for(let i=0;i<NCHOP;i++)rows[CHOP+i].forEach((c,s)=>copyCell(c,i===b.src?now[s]:old&&old[i][s]||blank()));}   // hits added since the split stay with the original
    const now=seqEvents.filter(e=>e.type==='note'&&e.lane===CHOP).map(e=>({...e,lane:CHOP+b.src}));
    seqEvents=seqEvents.filter(e=>!(e.type==='note'&&isChopLane(e.lane))).concat(now,same?b.notes.events.filter(e=>e.lane!==CHOP+b.src):[]).sort((x,y)=>x.tick-y.tick);
  }

  /* ---- put sounds on the tracks ---- */
  const COUNTS=[1,2,4,8,16],pieces=(d,n)=>Array.from({length:n},(_,k)=>({start:k*d/n,end:(k+1)*d/n,rev:false}));
  // Change how many chops one stem has. 'keep' = the chops the sample had before the split.
  function chop(i,how){
    if(!bufOf(i))return;const kept=how==='keep'&&canGoBack()?before.metas[before.src].slices:null,n=+how;if(!kept&&!COUNTS.includes(n))return;
    setActiveChopTrack(i);rememberSampleEdit();
    slices=(kept||pieces(sampleBuf.duration,n)).map(cleanSlice);selSlice=0;chopMode='hand';
    afterSampleEdit();stashActiveChopTrack();refreshActiveChopUI();updateProjectUI();render();
  }
  // Cut the picked chop in half. The new half goes on the next free pad, so notes already played keep their chops.
  function addChop(i){
    if(!bufOf(i))return;setActiveChopTrack(i);const c=slices[selSlice];
    if(slices.length>=16){text='All 16 pads have a chop on '+NAMES[i]+'.';render();return;}
    if(!c||c.end-c.start<.04){text='That chop is too short to cut in half.';render();return;}
    rememberSampleEdit();const mid=nearestZero((c.start+c.end)/2);slices.push(cleanSlice({...c,start:mid}));slices[selSlice]=cleanSlice({...c,end:mid});selSlice=slices.length-1;
    text=NAMES[i]+': new chop is on pad '+slices.length+'.';afterSampleEdit();stashActiveChopTrack();refreshActiveChopUI();updateProjectUI();render();
  }
  function undoChop(i){setActiveChopTrack(i);undoSampleEdit();stashActiveChopTrack();refreshActiveChopUI();updateProjectUI();render();}

  /* ---- basslines the splitter left in Other: move everything below a pitch over to Bass ---- */
  const LOWS='stemsLows';let lows=null;
  const lowsKept=()=>phase==='idle'&&!!lows&&lows.base===base()&&Math.abs(bufOf(1).length-lows.length)<ac?.sampleRate*.05;
  const rec16=async(name,buf)=>({name:name+'.wav',blob:new Blob([await shortWaveBytes(buf)],{type:'audio/wav'})});
  async function deep(buf,hz){   // steep low-pass with no timing shift
    const sr=buf.sampleRate,half=Math.round(sr*.035),n=half*2+1,ir=new AudioBuffer({length:n,sampleRate:sr}),d=ir.getChannelData(0);let sum=0;
    for(let k=0;k<n;k++){const x=k-half,w=.42-.5*Math.cos(2*Math.PI*k/(n-1))+.08*Math.cos(4*Math.PI*k/(n-1));d[k]=(x?Math.sin(2*Math.PI*hz/sr*x)/(Math.PI*x):2*hz/sr)*w;sum+=d[k];}
    for(let k=0;k<n;k++)d[k]/=sum;
    const off=new OfflineAudioContext(buf.numberOfChannels,buf.length+half,sr),src=off.createBufferSource(),conv=off.createConvolver();conv.normalize=false;conv.buffer=ir;src.buffer=buf;src.connect(conv);conv.connect(off.destination);src.start();
    return {buf:await off.startRendering(),skip:half};
  }
  async function moveLows(hz){
    if(phase!=='idle'||base()===null)return;if(recOn||seqRecording){text='Stop recording first.';render();return;}
    const name=base(),generation=projectGeneration,old=[bufOf(1),bufOf(3)];phase='load';text=hz?'Moving the lows to Bass…':'Putting the lows back…';render();
    try{
      const kept=lows&&lows.base===name&&Math.abs(old[0].length-lows.length)<old[0].sampleRate*.05?lows:null;
      let bass=old[0],other=old[1];if(kept)[bass,other]=await Promise.all([decodeFile(asFile(kept.bass)),decodeFile(asFile(kept.other))]);
      const keep=kept||{base:name,length:bass.length,bass:await rec16(name+' - Bass',bass),other:await rec16(name+' - Other',other)};
      if(hz){
        const low=await deep(other,hz),ch=other.numberOfChannels,nb=new AudioBuffer({length:bass.length,numberOfChannels:ch,sampleRate:bass.sampleRate}),no=new AudioBuffer({length:other.length,numberOfChannels:ch,sampleRate:other.sampleRate});
        for(let c=0;c<ch;c++){const L=low.buf.getChannelData(c),B=bass.getChannelData(Math.min(c,bass.numberOfChannels-1)),O=other.getChannelData(c),x=nb.getChannelData(c),y=no.getChannelData(c);
          for(let k=0;k<y.length;k++){const v=L[k+low.skip]||0;y[k]=O[k]-v;if(k<x.length)x[k]=B[k]+v;}}
        bass=nb;other=no;
      }
      const recs=[await rec16(name+' - Bass',bass),await rec16(name+' - Other',other)];
      if(generation!==projectGeneration||bufOf(1)!==old[0]||bufOf(3)!==old[1])throw new Error('the stems changed');
      place(1,bass,meta(1),recs[0]);place(3,other,meta(3),recs[1]);
      if(hz){lows=keep;await vault.set(vkey(LOWS),keep);}else{lows=null;await vault.del(vkey(LOWS));}
      phase='idle';text=hz?'The lows are on Bass now.':'The lows are back in Other.';redraw();
    }catch(e){phase='idle';text='That did not work ('+e.message+'). Nothing was changed.';render();}
  }
  const countOf=i=>(i===chopContextTrack?slices:chopTracks[i].slices).length;
  const meta=i=>withChopTrack(i,()=>({name:sampleName,slices:slices.map(cleanSlice),sel:selSlice,mode:chopMode,sens:chopTracks[i].sens,bpm:sampleBpm,match:matchTempo,sampleMono}));
  function place(i,buf,m,rec){
    chopLoadTokens[i]++;stopChopTrack(i);chopTracks[i]=buf?projectChopState(buf,m):blankChopTrack();
    if(i===activeChopTrack){writeChopGlobals(chopTracks[i]);chopContextTrack=i;}
    const key=chopStorageKey('chop',i);
    chopPersistQueues[i]=chopPersistQueues[i].catch(()=>{}).then(()=>rec?vault.set(key,rec):vault.del(key));
    if(buf)withChopTrack(i,()=>saveChopState());else store.del(chopStorageKey('chopState',i));
  }
  function setMute(i,on){if(laneMuted[CHOP+i]!==on)machine.querySelector(`[data-mute="${CHOP+i}"]`)?.click();}
  function redraw(){for(let i=0;i<NCHOP;i++){updateLaneName(CHOP+i);for(let s=0;s<STEPS;s++)renderCell(CHOP+i,s);}refreshActiveChopUI();renderPatBar();renderSequenceTimeline();updateProjectUI();sync();render();}
  async function apply(r){
    const files=NAMES.map((n,i)=>new File([r.files[FILES[i]]],r.base+' - '+n+'.wav',{type:'audio/wav'}));
    const bufs=await Promise.all(files.map(f=>decodeFile(f)));
    if(!stillGood(r))return;
    for(const q of chopPersistQueues)await q.catch(()=>{});
    const recs=[];for(let i=0;i<NCHOP;i++){const b=bufOf(i);recs.push(b?await vault.get(chopStorageKey('chop',i))||{name:nameOf(i)+'.wav',blob:new Blob([encodeWav(b)],{type:'audio/wav'})}:null);}
    if(!stillGood(r))return;
    const m=meta(r.src),lane=CHOP+r.src,vol=Math.min(1,laneVol[lane]/(r.scale||1));
    const keep={base:r.base,project:currentProject.id,src:r.src,length:bufs[0].length,recs,metas:NAMES.map((_,i)=>bufOf(i)?meta(i):null),vols:laneVol.slice(CHOP,CHOP+NCHOP),mutes:laneMuted.slice(CHOP,CHOP+NCHOP),notes:snapNotes()};
    rememberSequence();spread(r.src);
    NAMES.forEach((n,i)=>{place(i,bufs[i],{...m,...(r.chops==='keep'?{}:{slices:pieces(bufs[i].duration,+r.chops),sel:0,mode:'hand'}),name:r.base+' - '+n},{name:files[i].name,blob:files[i]});setMute(i,false);setLaneVol(CHOP+i,vol);});
    before=keep;await vault.set(vkey(KEEP),keep);lows=null;await vault.del(vkey(LOWS));
    phase='idle';ready=null;text='Stems are ready.';redraw();window.dispatchEvent(new Event('bd:stems'));
  }
  function stillGood(r){
    if(r.generation===projectGeneration&&bufOf(r.src)===r.buf)return true;
    phase='idle';ready=null;text='The sample changed while it was splitting, so nothing was replaced.';render();return false;
  }
  const others=src=>[0,1,2,3].filter(i=>i!==src&&bufOf(i));
  const list=a=>'Chops '+a.map(i=>i+1).join(', ').replace(/, (\d)$/,' and $1');
  // While recording, wait for the take to finish before swapping sounds.
  async function land(){
    if(!ready||phase!=='ready')return;const r=ready;if(!stillGood(r))return;
    if(others(r.src).some(i=>!r.agreed.includes(i))){text='Stems are ready, but '+list(others(r.src))+' now has a sample on it. Split again to replace it.';render();return;}
    if(recOn||seqRecording){text='Stems are ready. They load when you stop recording.';render();return;}
    phase='load';text='Loading the stems…';render();
    try{await apply(r);}catch(e){phase='idle';ready=null;text='Could not load the stems ('+e.message+').';render();}
  }
  async function split(){
    const now=performance.now();
    if(phase==='work'){if(now<again){cancel();return;}again=now+5000;text='Still splitting. Press again to stop it.';render();return;}
    if(phase==='load')return;
    if(phase==='ready'){ready.agreed=others(ready.src);return land();}
    if(!api){text='Stems only work in the Beatdeck app.';render();return;}
    if(base()!==null){text='These are already stems. Put the original back first.';render();return;}
    const src=activeChopTrack,buf=bufOf(src);if(!buf){text='Load a sample on Chops '+(src+1)+' first.';render();return;}
    if(!(await api.check()).ready){text='The stem splitter was not found. Open Spin Deck and make stems for one song first; that sets it up.';render();return;}
    const full=others(src);
    if(full.length&&!(now<sure)){sure=performance.now()+8000;text='This replaces '+list(full)+'. Press again to go ahead. You can put them back after.';render();return;}
    sure=0;phase='work';pct=0;since=performance.now();text='';again=0;render();
    const job={src,buf,chops:startChops.value,agreed:full,generation:projectGeneration,base:(nameOf(src)||'Sample').slice(0,180)};let r;
    try{r=await api.split(encodeWav(buf));}catch(e){r={ok:false,reason:'failed',message:e.message};}
    if(phase!=='work')return;
    if(!r.ok){phase='idle';text=r.reason==='cancelled'?'Stopped. Nothing was changed.':r.reason==='missing'?'The stem splitter was not found. Open Spin Deck and make stems for one song first.':'Splitting did not work ('+r.message+'). Nothing was changed.';render();return;}
    ready={...job,files:r.files,scale:r.scale};phase='ready';await land();
  }
  function cancel(){if(phase==='work'){phase='idle';text='Stopped. Nothing was changed.';api.cancel();}else if(phase==='ready'){phase='idle';ready=null;text='';}render();}
  const canGoBack=()=>phase==='idle'&&!!before&&before.base===base()&&Math.abs(bufOf(0).length-before.length)<ac?.sampleRate*.05;
  async function putBack(){
    if(!canGoBack())return;if(recOn||seqRecording){text='Stop recording first.';render();return;}
    const b=before,generation=projectGeneration;phase='load';text='Putting the original back…';render();
    try{
      const bufs=await Promise.all(b.recs.map(r=>r?decodeFile(asFile(r)):null));
      if(generation!==projectGeneration)throw new Error('the song changed');
      rememberSequence();notesBack(b);
      for(let i=0;i<NCHOP;i++){place(i,bufs[i],b.metas[i],b.recs[i]);setMute(i,b.mutes[i]);setLaneVol(CHOP+i,b.vols[i]);}
      before=null;await vault.del(vkey(KEEP));phase='idle';text='The original is back.';setActiveChopTrack(b.src);redraw();
    }catch(e){phase='idle';text='Could not put it back ('+e.message+').';render();}
  }
  api?.onProgress(p=>{if(phase==='work'&&p.part!=null){pct=p.part;render();}});
  const working=()=>{const s=Math.round((performance.now()-since)/1000),left=pct>.12?Math.round(s/pct*(1-pct)):0;return `Splitting ${Math.round(pct*100)}% · ${left>2?'about '+(left>90?Math.round(left/60)+' min':left+' sec')+' left':s+' sec'}`;};
  const say=()=>phase==='work'&&performance.now()>again?working():text;

  /* ---- on the Sample page ---- */
  const css=document.createElement('style');css.textContent='#stemsBox{border:1px solid #3a4050;border-radius:6px;padding:8px 10px;margin:8px 12px;color:#e8eaf0;font-size:12px}#stemsBox .r{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}#stemsBox .r+.r{margin-top:8px}#stemsBox [hidden]{display:none!important}#stemsBox span,#stemsBox label{color:#e8eaf0}#stemsBox label{display:inline-flex;gap:6px;align-items:center}#stemsBox button.mini{background:#2a2f39!important;color:#fff!important;border:1px solid #535964!important}#stemsBox button.mini:disabled{opacity:.5}#stemsBox button.stem{min-width:64px;border-left:5px solid var(--c)!important}#stemsBox button.stem.off{opacity:.45;text-decoration:line-through}#stemsBox .stemrow{padding:4px 6px;border:1px solid transparent;border-radius:5px;margin-top:4px!important}#stemsBox .stemrow.on{border-color:#ff8a1e;background:#1d2129}#stemsBox button.edit{min-width:62px}#stemsBox .stemrow.on button.edit{background:#ff8a1e!important;color:#000!important}#stemsBox select{background:#2a2f39;color:#fff;border:1px solid #535964}#stemsBox input[type=range]{width:84px}#stemsBar{width:150px;height:9px;background:#2a2f39;border-radius:5px;overflow:hidden}#stemsBar i{display:block;height:100%;width:0;background:#ff8a1e}';document.head.append(css);
  const el=(t,p={},...k)=>{const e=document.createElement(t);for(const [a,v]of Object.entries(p))a in e?e[a]=v:e.setAttribute(a,v);e.append(...k);return e;};
  const go=el('button',{type:'button',className:'mini',id:'stemsGo',onclick:()=>phase==='work'?cancel():split()}),fill=el('i'),bar=el('div',{id:'stemsBar'},fill),said=el('span',{id:'stemsStatus',role:'status'}),back=el('button',{type:'button',className:'mini',id:'stemsBack',textContent:'Put the original back',onclick:()=>putBack()});
  const options=(list)=>list.map(([value,textContent])=>el('option',{value,textContent}));
  const words=n=>n===1?'1 (whole stem)':n+' chops';
  const startChops=el('select',{className:'kitsel',id:'stemsChops'},...options([['keep','Keep my chops'],...COUNTS.map(n=>[n,words(n)])])),startWrap=el('label',{},'Chops per stem',startChops);
  const rows=NAMES.map((n,i)=>{const b=el('button',{type:'button',className:'mini stem',textContent:n,onclick:()=>mute(i)});b.style.setProperty('--c',COLORS[i]);const v=el('input',{type:'range',min:0,max:100,oninput:()=>setLaneVol(CHOP+i,v.value/100)});v.setAttribute('aria-label',n+' volume');
    const c=el('select',{className:'kitsel',onchange:()=>chop(i,c.value)});c.setAttribute('aria-label',n+' chops');
    const add=el('button',{type:'button',className:'mini',textContent:'+ Chop',title:'Cut the picked chop in half',onclick:()=>addChop(i)}),undo=el('button',{type:'button',className:'mini',textContent:'Undo chop edit',onclick:()=>undoChop(i)});add.setAttribute('aria-label','Add a chop to '+n);
    const e=el('button',{type:'button',className:'mini edit',textContent:'Edit',onclick:()=>{setActiveChopTrack(i);render();}});e.setAttribute('aria-label','Edit '+n);
    return {b,v,c,e,add,undo,shown:'',wrap:el('div',{className:'r stemrow'},b,v,c,e,add,undo)};});
  const lowPick=el('select',{className:'kitsel',id:'lowsAmount'},...options([[130,'Only the deepest'],[200,'Normal'],[300,'More']])),lowGo=el('button',{type:'button',className:'mini',id:'lowsGo',textContent:'Move the lows to Bass',onclick:()=>moveLows(+lowPick.value)}),lowBack=el('button',{type:'button',className:'mini',id:'lowsBack',textContent:'Put the lows back',onclick:()=>moveLows(0)});lowPick.value='200';
  const mix=el('div',{},...rows.map(r=>r.wrap),el('div',{className:'r stemrow'},el('span',{textContent:'Bassline stuck in Other?'}),el('label',{},'How much',lowPick),lowGo,lowBack)),box=el('section',{id:'stemsBox'},el('div',{className:'r'},go,startWrap,bar,said,back),mix);box.setAttribute('aria-label','Stems');
  function render(){
    const set=base()!==null;go.textContent=phase==='work'?'Stop splitting':phase==='ready'?'Load the stems':performance.now()<sure?'Yes, split it':'Split into stems';go.hidden=set;startWrap.hidden=set||phase!=='idle';go.disabled=!!window.BeatdeckTrim?.active()||phase==='load'||phase==='idle'&&!bufOf(activeChopTrack);
    bar.hidden=phase!=='work';fill.style.width=pct*100+'%';said.textContent=say();back.hidden=!canGoBack();mix.hidden=!set;
    lowGo.disabled=phase!=='idle';lowBack.hidden=!lowsKept();
    if(set)rows.forEach((r,i)=>{const off=laneMuted[CHOP+i];r.b.classList.toggle('off',off);r.b.setAttribute('aria-pressed',!off);if(document.activeElement!==r.v)r.v.value=Math.round(laneVol[CHOP+i]*100);
      const editing=i===activeChopTrack,n=countOf(i),want=n+'/'+canGoBack();r.e.textContent=editing?'Editing':'Edit';r.e.setAttribute('aria-pressed',editing);r.wrap.classList.toggle('on',editing);r.undo.hidden=!editing||!sampleHistory.length;
      if(r.shown!==want){r.shown=want;r.c.replaceChildren(...options([...(COUNTS.includes(n)?[]:[['now',words(n)]]),...COUNTS.map(k=>[k,words(k)]),...(canGoBack()?[['keep','Original chops']]:[])]));r.c.value=COUNTS.includes(n)?n:'now';}});
  }
  document.getElementById('audioIO').after(box);
  setInterval(()=>{sync();if(phase==='ready'&&!recOn&&!seqRecording&&/when you stop/.test(text))land();if(sure&&performance.now()>sure){sure=0;if(/Press again to go ahead/.test(text))text='';}render();},250);
  vault.get(vkey(KEEP)).then(b=>{if(b&&!before)before=b;render();});
  vault.get(vkey(LOWS)).then(b=>{if(b&&!lows)lows=b;render();});
  window.BeatdeckStems={split,moveLows,addChop,chop,cancel,putBack,mute,padOn,padOff,names:NAMES,colors:COLORS,state:()=>({phase,pct,text:say(),set:base(),back:canGoBack()}),buffer:bufOf,tools:{place,meta,redraw,pages,rec16}};
  render();
})();
