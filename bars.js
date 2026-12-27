// See every bar of the sequence at once, know which one is playing, and double-stop to go back to bar 1.
(function(){
  'use strict';
  const $=id=>document.getElementById(id),el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;};
  const marks=[];let stoppedAt=-1e9,tiles=[],shape='',lastDraw=0,shownBar=-1;
  const inSong=()=>songMode&&song.length>0;

  /* ---- which bar is sounding ---- */
  const oldBar=barStart;barStart=time=>{const r=oldBar(time);if(r!==false){marks.push({time,bar:inSong()?seqTransportBar:playBar,total:inSong()?seqTotalBars():patternBars[playPat],pat:playPat,song:inSong()});if(marks.length>8)marks.shift();}return r;};
  function here(){   // {bar,total,beat,part} counted from 0, or null when stopped
    if(!isPlaying||!ac)return null;const now=ac.currentTime;let m=null;for(const x of marks)if(x.time<=now)m=x;if(!m)return null;
    let step=0;for(const r of recentSteps)if(r.time<=now&&r.time>=m.time-.001)step=r.step;
    return {...m,step,beat:Math.floor(step/4)};
  }

  /* ---- stop, then stop again = back to the start ---- */
  const oldStart=start;start=()=>{if(!isPlaying&&!audioStarting)marks.length=0;return oldStart();};
  const oldStop=stop;stop=()=>{if(isPlaying)stoppedAt=performance.now();oldStop();marks.length=0;};
  const justStopped=()=>!isPlaying&&performance.now()-stoppedAt<450;
  function zero(){
    stop();stoppedAt=-1e9;songPos=0;seqLastSongTick=0;
    if(inSong()&&currentRegionEditor())editIndependentSongBar(seqSections()[0],0,false);else setEditorBar(0);
    updateWholeSongCursor();strip.scrollLeft=0;draw(true);
  }
  const oldToggle=toggle;toggle=()=>justStopped()?zero():oldToggle();playBtn.onclick=()=>toggle();
  playBtn.title='Play / Stop. Click again right after stopping to go back to bar 1.';

  /* ---- the strip ---- */
  const css=el('style');css.textContent='#barStrip{display:flex;gap:6px;overflow-x:auto;padding:4px 2px 8px;margin:4px 0 6px}#barStrip button{position:relative;flex:1 0 74px;max-width:190px;height:62px;padding:0;background:#1b1f27!important;border:2px solid #3a4050!important;border-radius:6px;overflow:hidden;cursor:pointer}#barStrip b{position:absolute;left:6px;top:3px;font-size:13px;line-height:15px;color:#fff}#barStrip em{position:absolute;right:6px;top:3px;font-size:11px;line-height:15px;font-style:normal;color:#c4cad6}#barStrip canvas{position:absolute;left:4px;right:4px;bottom:4px;width:calc(100% - 8px);height:34px}#barStrip button.open{border-color:#fff!important}#barStrip button.now{border-color:#ff8a1e!important;background:#4a2a0c!important}#barStrip i{position:absolute;top:0;bottom:0;width:2px;background:#ff8a1e;display:none}#barStrip button.now i{display:block}#barCount{display:inline-block;min-width:132px;padding:6px 10px;border:1px solid #3a4050;border-radius:5px;background:#14171d;color:#fff;font:600 13px/1.2 ui-monospace,Menlo,monospace;text-align:center;white-space:nowrap}#barCount.on{border-color:#ff8a1e;color:#ffb36b}';document.head.append(css);
  const strip=el('div');strip.id='barStrip';strip.setAttribute('role','group');strip.setAttribute('aria-label','Bars in this sequence');
  const count=el('span');count.id='barCount';count.title='Bar and beat';
  const HUES=['#ff3b30','#ff6a24','#ff8f1f','#ffb640','#ffe23d','#b9f23a','#4cff3a','#30e070','#30e0c0','#30b0ff','#3a74ff','#6a4cff','#a04cff','#e04cff','#ff4cb8','#ff4c7a'];
  function plan(){
    if(inSong())return seqSections().flatMap(s=>Array.from({length:s.bars},(_,b)=>({key:s.id+'/'+b,section:s,b,tag:b?'':PAT_NAMES[s.pattern],rows:()=>songRegionPage(s.id,b)})));
    return Array.from({length:patternBars[editPat]},(_,b)=>({key:'p'+editPat+'/'+b,b,tag:'',rows:()=>patterns[editPat].map(r=>r.slice(b*STEPS,(b+1)*STEPS))}));
  }
  function open(p){if(isPlaying)seqEl('seqFollow').checked=false;if(p.section)editIndependentSongBar(p.section,p.b,false);else setEditorBar(p.b);draw(true);}
  function notes(t){
    const rows=t.plan.rows(),used=[];rows.forEach((r,l)=>{if(r.some(c=>c.on||c.notes?.length))used.push(l);});
    const sig=used.map(l=>l+':'+rows[l].map(c=>c.on||c.notes?.length?1:0).join('')).join();if(t.sig===sig)return;t.sig=sig;
    const c=t.canvas,x=c.getContext('2d');x.clearRect(0,0,c.width,c.height);x.fillStyle='#2c323d';for(let k=0;k<4;k++)x.fillRect(k*c.width/4,0,1,c.height);
    const h=c.height/Math.max(4,used.length),w=c.width/STEPS;used.forEach((l,n)=>{x.fillStyle=HUES[l%16];rows[l].forEach((q,s)=>{if(q.on||q.notes?.length)x.fillRect(s*w+1,n*h+.5,w-2,Math.max(1.5,h-1));});});
  }
  function draw(force){
    if(!strip.offsetParent)return;const list=plan(),next=list.map(p=>p.key+p.tag).join();
    if(next!==shape){shape=next;strip.replaceChildren();tiles=list.map((p,n)=>{const b=el('button'),canvas=el('canvas'),line=el('i');b.type='button';canvas.width=256;canvas.height=68;b.append(el('b','',n+1),el('em','',p.tag),canvas,line);const t={b,canvas,line,plan:p,sig:null};b.onclick=()=>open(t.plan);strip.append(b);return t;});shownBar=-1;}
    else list.forEach((p,n)=>{tiles[n].plan=p;});
    const now=performance.now();if(force||now-lastDraw>(tiles.length>64?1000:240)){lastDraw=now;tiles.forEach(notes);}
    const edit=currentRegionEditor();
    tiles.forEach((t,n)=>{const p=t.plan,o=p.section?edit?.id===p.section.id&&editBar===p.b:editBar===p.b;if(t.open!==o){t.open=o;t.b.classList.toggle('open',o);t.b.setAttribute('aria-pressed',o);t.b.setAttribute('aria-label','Bar '+(n+1)+(p.section?', pattern '+PAT_NAMES[p.section.pattern]:''));}});
  }
  function follow(){
    const h=here(),mine=h&&(h.song?inSong():!inSong()&&h.pat===editPat)?h.bar:-1;
    const total=inSong()?seqTotalBars():patternBars[editPat],at=h?h.bar:inSong()?Math.floor(Math.min(seqLastSongTick,total*STEPS-1)/STEPS):editBar;
    const c=window.BeatdeckCount?.state(),text=c?(c.beat<0?'GET READY':'COUNT '+(c.bar+1)+'/'+c.bars+' · '+(c.beat+1)):'BAR '+(at+1)+'/'+(h?h.total:total)+' · '+((h?h.beat:0)+1);if(count.textContent!==text)count.textContent=text;count.classList.toggle('on',!!h||!!c);
    if(!strip.offsetParent)return;
    if(mine!==shownBar){tiles[shownBar]?.b.classList.remove('now');const t=tiles[mine];if(t){t.b.classList.add('now');const l=t.b.offsetLeft-strip.offsetLeft;if(l<strip.scrollLeft||l+t.b.offsetWidth>strip.scrollLeft+strip.clientWidth)strip.scrollLeft=l-20;}shownBar=mine;}
    if(mine>=0&&tiles[mine])tiles[mine].line.style.left=(h.step+.5)/STEPS*100+'%';
  }
  seqEl('seqBar').closest('.seq-tools,.seq-toolbar,.btn-row,div').after(strip);
  ($('master').parentElement.parentElement).before(count);
  setInterval(()=>{draw(false);follow();},50);
  window.BeatdeckBars={zero,justStopped,here:()=>{const h=here(),total=inSong()?seqTotalBars():patternBars[editPat];return h||{bar:inSong()?Math.floor(Math.min(seqLastSongTick,total*STEPS-1)/STEPS):editBar,total,beat:-1,step:-1};}};
})();
