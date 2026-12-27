// Trim: keep one part of a sample and drop the rest, so a small piece can be split into stems.
(function(){
  'use strict';
  const T=BeatdeckStems.tools,KEY='trimsBefore';
  let mode=null,busy=false,text='',stack=[[],[],[],[]];
  const time=s=>Math.floor(s/60)+':'+(s%60).toFixed(1).padStart(4,'0');
  const cloned=x=>JSON.parse(JSON.stringify(x));
  // The markers are one temporary chop, so the S and E handles, zoom, pad 1 and the knobs all work on it.
  function begin(){
    if(busy||mode||!sampleBuf)return;
    if(BeatdeckStems.state().set!==null){text='These are stems. Put the original back first, then trim.';render();return;}
    stopSampleVoices();mode={track:activeChopTrack,buf:sampleBuf,slices:slices.map(cleanSlice),sel:selSlice,chopMode,history:sampleHistory.slice()};
    slices=[cleanSlice({start:0,end:sampleBuf.duration,rev:false})];selSlice=0;chopMode='hand';sampleHistory.length=0;samplerZoom=1;sampleViewPosition=.5;text='';show();
  }
  function show(){peaks=null;stashActiveChopTrack();refreshActiveChopUI();render();}
  function cancel(){
    const m=mode;if(!m)return;mode=null;
    withChopTrack(m.track,()=>{if(sampleBuf!==m.buf)return;slices=m.slices;selSlice=m.sel;chopMode=m.chopMode;sampleHistory.splice(0,Infinity,...m.history);saveChopState();});
    text='';show();
  }
  // Notes point at chops by number. Give them the new numbers; drop the ones whose chop is gone, and remember those.
  function renumber(track,map){
    const lane=CHOP+track,gone={cells:{},events:[]};
    for(const [k,rows]of T.pages())rows[lane].forEach((c,s)=>{if(!c.on)return;const to=map.get(c.slice||0);if(to==null){(gone.cells[k]??={})[s]=cloned(c);c.on=false;}else c.slice=to;});
    seqEvents=seqEvents.filter(e=>{if(e.type!=='note'||e.lane!==lane)return true;const to=map.get(e.slice||0);if(to==null){gone.events.push(cloned(e));return false;}e.slice=to;return true;});
    return gone;
  }
  async function keep(){
    const m=mode;if(!m||busy||!sampleBuf||sampleBuf!==m.buf)return;
    if(recOn||seqRecording){text='Stop recording first.';render();return;}
    const buf=m.buf,sr=buf.sampleRate,from=Math.round(slices[0].start*sr),to=Math.min(buf.length,Math.round(slices[0].end*sr)),n=to-from;
    if(n<sr*.05){text='That part is too short to keep.';render();return;}
    if(n>=buf.length-2){text='Drag S and E in first, to mark the part you want.';render();return;}
    busy=true;text='Trimming…';render();
    try{
      const out=new AudioBuffer({length:n,numberOfChannels:buf.numberOfChannels,sampleRate:sr}),edge=Math.min(Math.round(sr*.0015),n>>2);
      for(let c=0;c<buf.numberOfChannels;c++){const d=buf.getChannelData(c).slice(from,to);for(let k=0;k<edge;k++){d[k]*=k/edge;d[n-1-k]*=k/edge;}out.copyToChannel(d,c);}
      const old={rec:await vault.get(chopStorageKey('chop',m.track))||await T.rec16(sampleName,buf)};
      const name=sampleName.replace(/ \(trimmed\)$/,'')+' (trimmed)',rec=await T.rec16(name,out);
      if(mode!==m||sampleBuf!==buf||activeChopTrack!==m.track)throw new Error('the sample changed');
      const a=from/sr,b=to/sr,map=new Map(),left=[];
      m.slices.forEach((s,i)=>{const x=Math.max(s.start,a),y=Math.min(s.end,b);if(y-x>Math.max(.02,(s.end-s.start)*.2)){map.set(i,left.length);left.push({...s,start:x-a,end:y-a});}});
      if(!left.length){left.push({start:0,end:n/sr,rev:false});const i=m.slices.findIndex(s=>s.start<=a+.001&&s.end>=b-.001);if(i>=0)map.set(i,0);}
      mode=null;slices=m.slices;selSlice=m.sel;chopMode=m.chopMode;
      old.meta=T.meta(m.track);old.length=n;old.newName=name;old.project=currentProject.id;
      rememberSequence();old.gone=renumber(m.track,map);old.map=[...map];
      T.place(m.track,out,{...old.meta,name,slices:left,sel:0,mode:'hand'},rec);
      stack[m.track].push(old);if(stack[m.track].length>3)stack[m.track].shift();await vault.set(vkey(KEY),stack);
      text='Trimmed to '+(n/sr).toFixed(1)+' seconds.';T.redraw();
    }catch(e){text='That did not work ('+e.message+'). Nothing was changed.';}
    busy=false;render();
  }
  const last=()=>{const o=stack[activeChopTrack].at(-1);return !mode&&!busy&&o&&sampleBuf&&o.newName===sampleName&&Math.abs(sampleBuf.length-o.length)<sampleBuf.sampleRate*.05?o:null;};
  async function undo(){
    const o=last(),track=activeChopTrack,now=sampleBuf;if(!o)return;if(recOn||seqRecording){text='Stop recording first.';render();return;}
    busy=true;text='Putting it back…';render();
    try{
      const buf=await decodeFile(asFile(o.rec));if(sampleBuf!==now||activeChopTrack!==track)throw new Error('the sample changed');
      rememberSequence();renumber(track,new Map(o.map.map(([a,b])=>[b,a])));
      if(o.project===currentProject.id){for(const [k,rows]of T.pages())for(const [s,c]of Object.entries(o.gone.cells[k]||{})){const x=rows[CHOP+track][s];if(x&&!x.on)Object.assign(x,c);}seqEvents=seqEvents.concat(o.gone.events).sort((x,y)=>x.tick-y.tick);}
      T.place(track,buf,o.meta,o.rec);stack[track].pop();await vault.set(vkey(KEY),stack);text='The full sample is back.';T.redraw();
    }catch(e){text='Could not put it back ('+e.message+').';}
    busy=false;render();
  }
  const el=(t,p={},...k)=>{const e=document.createElement(t);Object.assign(e,p);e.append(...k);return e;},btn=(id,textContent,onclick)=>el('button',{type:'button',className:'mini',id,textContent,onclick});
  const go=btn('trimGo','Trim sample',begin),ok=btn('trimKeep','Keep this part',()=>keep()),hear=btn('trimHear','▶ Hear it',()=>withSound(()=>{stopSampleVoices();playSlice(0,ac.currentTime+.005,.9);})),no=btn('trimCancel','Cancel',cancel),back=btn('trimUndo','Undo trim',()=>undo()),said=el('span',{id:'trimSaid'});said.setAttribute('role','status');
  const css=el('style',{textContent:'#trimRow.on{border:1px solid #ff8a1e;border-radius:5px;padding:6px 8px;margin-bottom:8px}#stemsBox #trimKeep{background:#ff8a1e!important;color:#000!important}'});document.head.append(css);
  const row=el('div',{className:'r',id:'trimRow'},go,hear,ok,no,back,said);document.getElementById('stemsBox').prepend(row);
  function render(){
    const on=!!mode;row.classList.toggle('on',on);go.hidden=on;hear.hidden=ok.hidden=no.hidden=!on;go.disabled=busy||!sampleBuf;ok.disabled=hear.disabled=no.disabled=busy;back.hidden=!last();
    const s=on&&slices[0];const t=on&&!text?'Drag S and E on the waveform · '+time(s.start)+' to '+time(s.end)+' ('+(s.end-s.start).toFixed(1)+' sec)':text;if(said.textContent!==t)said.textContent=t;
  }
  setInterval(()=>{
    if(mode&&!busy){
      if(activeChopTrack!==mode.track||sampleBuf!==mode.buf)cancel();
      else if(slices.length!==1){mode=null;text='';}   // you picked a new way to chop: that wins
      else if(text&&!/too short/.test(text)&&slices[0].end-slices[0].start<mode.buf.duration-.05)text='';
    }
    render();},150);
  vault.get(vkey(KEY)).then(s=>{if(Array.isArray(s)&&s.length===4&&!stack.some(x=>x.length))stack=s;}).catch(()=>{});
  window.BeatdeckTrim={begin,keep,cancel,undo,active:()=>!!mode||busy};
})();
