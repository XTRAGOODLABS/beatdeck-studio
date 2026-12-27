// Count-in: click for 1, 2 or 4 bars, then start recording right on the downbeat.
(function(){
  'use strict';
  const KEY='beatdeck:count-in',CHOICES=[0,1,2,4],words=n=>n?n+(n===1?' bar':' bars'):'off';
  let bars=CHOICES.includes(store.get(KEY))?store.get(KEY):4,job=null,going=false,mine=false;
  const beatLen=()=>60/bpm,linked=()=>linkOn&&linkSt;
  // Time of the first click. Joins Link, or the beat that's already playing, at its next bar.
  function firstBeat(j){
    const soon=ac.currentTime+.12;
    if(linked()){j.linkBeat=Math.ceil((linkBeatAt(performance.now())+.3)/4)*4;return ctxAt(linkPerfAt(j.linkBeat));}
    if(isPlaying&&recentSteps.length){const r=recentSteps.filter(x=>x.step%2===0).at(-1);if(r){let t=r.time+(STEPS-r.step)*secondsPer16();while(t<soon)t+=STEPS*secondsPer16();return t;}}
    return soon;
  }
  // fire(target) runs `lead` seconds before the downbeat; run() resolves false if it was cancelled
  function run(kind,lead,fire){
    cancel();const j=job={kind,bars,total:bars*4,next:0,heard:-1,times:[],done:null,linkBeat:null};
    const result=new Promise(r=>{j.done=r;});
    ensureSound().then(()=>{
      if(job!==j)return;
      if(kind!=='input')window.BeatdeckPrepare?.();
      j.times[0]=firstBeat(j);
      j.timer=setInterval(()=>{
        if(job!==j)return;const now=ac.currentTime;
        while(j.next<=j.total){
          if(j.next)j.times[j.next]=j.linkBeat!=null&&linked()?ctxAt(linkPerfAt(j.linkBeat+j.next)):j.times[j.next-1]+beatLen();
          if(j.times[j.next]>now+.15)break;
          if(j.next===j.total)break;
          metroClick(Math.max(now,j.times[j.next]),j.next%4===0);j.next++;
        }
        j.heard=j.times.filter((t,i)=>i<j.next&&t<=now).length-1;
        const end=j.next<j.total?Infinity:j.linkBeat!=null&&linked()?ctxAt(linkPerfAt(j.linkBeat+j.total)):j.times[j.total-1]+beatLen();
        if(now>=end-lead){clearInterval(j.timer);job=null;fire?.(end,j);j.done(true);show();}
      },15);
    }).catch(()=>{if(job===j)cancel();});
    show();return result;
  }
  function cancel(){const j=job;if(!j)return false;job=null;clearInterval(j.timer);j.done(false);show();return true;}
  // Start the sequencer so its first step lands exactly on the downbeat.
  function launch(end,j,go){
    mine=true;let r;try{r=go();}finally{mine=false;}
    const line=()=>{if(!isPlaying)return;if(j.linkBeat!=null&&linked())linkNext=(j.linkBeat+j.total)*4;else if(end>ac.currentTime)nextNoteTime=end;};
    if(isPlaying)line();else if(r?.then)r.then(line);
  }
  const oldStart=start;start=()=>{if(job&&!mine){cancel();return;}return oldStart();};
  const oldStop=stop;stop=()=>{if(!mine)cancel();oldStop();if(going&&!mine){going=false;oldRec(false);}};
  const oldRec=setRec;setRec=v=>{
    if(cancel())return;
    if(v&&bars&&!isPlaying&&!audioStarting&&!seqRecording){run('notes',.25,(end,j)=>{oldRec(true);going=true;launch(end,j,()=>start());});return;}
    going=false;oldRec(v);
  };
  const oldTake=recordSongTake;recordSongTake=()=>{
    if(cancel())return;if(seqRecording||!bars)return oldTake();
    stop();run('song',.25,(end,j)=>{let r;const was=start;start=()=>r=was();try{launch(end,j,()=>{oldTake();return r;});}finally{start=was;}});
  };
  seqEl('seqRecordSong').onclick=()=>recordSongTake();

  /* ---- the setting, next to the bar counter ---- */
  const css=document.createElement('style');css.textContent='#countIn{background:#2a2f39;color:#fff;border:1px solid #535964;border-radius:5px;padding:6px 4px;font-size:12px;max-width:128px}#recBtn.counting{animation:bdcount .5s infinite alternate}@keyframes bdcount{to{background:#c62828}}';document.head.append(css);
  const pick=document.createElement('select');pick.id='countIn';pick.title='How long to count in before recording starts';pick.setAttribute('aria-label','Count-in before recording');
  for(const n of CHOICES){const o=document.createElement('option');o.value=n;o.textContent=n?'Count-in: '+words(n):'No count-in';pick.append(o);}
  function set(n){bars=CHOICES.includes(+n)?+n:4;store.set(KEY,bars);show();}
  pick.onchange=()=>{set(pick.value);pick.blur();};document.getElementById('barCount').after(pick);
  function show(){pick.value=bars;recBtn.classList.toggle('counting',!!job&&job.kind!=='input');}
  show();
  const state=()=>job?{kind:job.kind,bars:job.bars,bar:Math.max(0,Math.floor(job.heard/4)),beat:job.heard<0?-1:job.heard%4}:null;
  window.BeatdeckCount={bars:()=>bars,set,cycle:()=>{set(CHOICES[(CHOICES.indexOf(bars)+1)%CHOICES.length]);return 'Count-in: '+words(bars);},run,cancel,state};
})();
