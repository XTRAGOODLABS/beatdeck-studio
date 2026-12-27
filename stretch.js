// Length: make the selected chop longer or shorter without changing its pitch.
// Also keeps the zoomed waveform on the edge you are trimming.
(function(){
  'use strict';
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),bar=()=>240/bpm;
  function percent(v){return BD.setStretch(clamp(Math.round(v),25,400)/100);}
  // Fit works from the length you hear now, so pitch and tempo matching are already counted.
  function fit(bars){
    const now=BD.chopSeconds();if(!now)return false;
    const want=BD.getStretch()*bars*bar()/now;
    if(want<.25-1e-6||want>4+1e-6){toast('That is too far to stretch. Try '+(want>4?'fewer':'more')+' bars, or a different chop.');return false;}
    return BD.setStretch(want);
  }

  /* ---- keep playback smooth while a knob turns ---- */
  // Mixing a long sample down to one channel is slow, so do it once per sample instead of on every redraw.
  const mixes=new WeakMap(),oldMono=mono;mono=()=>{let m=mixes.get(sampleBuf);if(!m){m=oldMono();mixes.set(sampleBuf,m);}return m;};
  // Redraw the waveform at most once per screen refresh.
  let drawing=0;const drawNow=drawWave;drawWave=()=>{if(!drawing)drawing=requestAnimationFrame(()=>{drawing=0;drawNow();});};

  /* ---- zoom ---- */
  let edge='start',moved=false;   // moved: you slid the view yourself, so zoom in there
  const oldEdit=editSample;editSample=(field,...rest)=>{if(field==='start'||field==='end'){edge=field;moved=false;}return oldEdit(field,...rest);};
  function center(t){const travel=sampleBuf.duration*(1-1/samplerZoom);sampleViewPosition=travel>0?clamp((t-sampleBuf.duration/samplerZoom/2)/travel,0,1):0;peaks=null;}
  // A chop longer than the view would hide both its edges, so show the edge you last moved.
  let edgeSlice=null;
  const oldFocus=focusSamplerChop;focusSamplerChop=()=>{
    oldFocus();const s=slices[selSlice];if(!sampleBuf||!s)return;if(s!==edgeSlice){edgeSlice=s;edge='start';moved=false;}
    if((s.end-s.start)*1.1>sampleBuf.duration/samplerZoom)center(s[edge]);
  };
  function zoomBy(steps){if(!sampleBuf)return;const z=clamp(samplerZoom*Math.pow(2,steps/16),1,64);const v=waveView(),mid=v.start+v.length/2,keep=moved;setSamplerZoom(z<1.02?1:Math.round(z*100)/100);if(samplerZoom<=1)moved=false;else if(keep&&moved){center(mid);drawWave();}}
  function move(views){   // 1 = one whole view
    if(!sampleBuf||samplerZoom<=1)return false;
    sampleViewPosition=clamp(sampleViewPosition+views/(samplerZoom-1),0,1);moved=true;peaks=null;drawWave();return true;
  }
  // Turning Start or End: finer when zoomed in, and the view follows the edge.
  function trimEdge(field,turn){
    const s=slices[selSlice];if(!sampleBuf||!s)return;
    const snap=byId('trimSnap'),was=snap.checked;if(samplerZoom>1)snap.checked=false;   // snapping would undo the tiny moves
    try{editSample(field,s[field]+turn*sampleBuf.duration/samplerZoom,true,true);}finally{snap.checked=was;}
    if(samplerZoom>1){const v=waveView(),t=slices[selSlice][field];if(t<v.start+v.length*.1||t>v.end-v.length*.1){center(t);drawWave();}}
    updateProjectUI();
  }
  // For the MK3 screen, which draws even when the Sample page is closed.
  function view(){if(sampleBuf&&slices[selSlice]&&slices[selSlice]!==followedSamplerSlice)focusSamplerChop();return waveView();}
  window.BeatdeckStretchChop={percent,fit,zoomBy,move,trimEdge,view};

  /* ---- on the Sample page ---- */
  const strip=document.querySelector('.pages-musical-controls');if(!strip)return;
  const el=(t,p={},...k)=>{const e=document.createElement(t);Object.assign(e,p);e.append(...k);return e;};
  const now=()=>Math.round(BD.getStretch()*100),b=(text,title,f)=>{const x=el('button',{type:'button',className:'pages-musical-step',textContent:text,title,onclick:f});x.setAttribute('aria-label',title);return x;};
  const input=el('input',{type:'number',id:'sliceStretch',min:25,max:400,step:1,title:'Length of the selected chop in percent. Pitch stays the same.'});input.setAttribute('aria-label','Chop length in percent');
  input.onchange=()=>{const v=parseFloat(input.value);if(Number.isFinite(v))percent(v);input.blur();sync();};
  const pick=el('select',{id:'stretchFit',title:'Stretch the selected chop to fit this many bars at the song tempo'},el('option',{value:'',textContent:'Fit to…'}));pick.setAttribute('aria-label','Fit chop to bars');
  for(const [v,t]of [[.25,'1 beat'],[.5,'½ bar'],[1,'1 bar'],[2,'2 bars'],[4,'4 bars'],[8,'8 bars']])pick.append(el('option',{value:v,textContent:t}));
  pick.onchange=()=>{if(pick.value)fit(+pick.value);pick.value='';pick.blur();sync();};
  const reset=b('Reset','Put the chop back to its own length',()=>{percent(100);sync();});reset.className='pages-musical-reset';
  const secs=el('span',{id:'stretchSecs',className:'pages-note-reference'}),minus=b('−','Shorter',()=>{percent(now()-1);sync();}),plus=b('+','Longer',()=>{percent(now()+1);sync();});
  const group=el('div',{className:'pages-music-group'},el('span',{className:'pages-music-label',textContent:'CHOP LENGTH %'}),el('div',{className:'pages-music-row'},minus,input,plus,pick,reset),secs);
  strip.children[0].after(group);
  function sync(){
    const on=!!sampleBuf&&!!slices[selSlice];for(const x of [input,pick,reset,minus,plus])x.disabled=!on;
    if(document.activeElement!==input)input.value=on?now():100;
    const t=on?BD.chopSeconds().toFixed(2)+' sec':'';if(secs.textContent!==t)secs.textContent=t;
  }
  window.addEventListener('bd:state',sync);sync();
})();
