// Maschine MK3 Live: Beatdeck talks straight to the MK3 (screens, lights, pads, knobs, buttons).
// Hardware layout credit: ni-controllers-lib (ISC), shaduzlabs/cabl (MIT) and ktemkin's MK3 notes.
(function(){
  'use strict';
  if(!window.beatdeckMK3||!window.BD||!navigator.usb||!navigator.hid)return;
  const NI=0x17cc,MK3=0x1600,W=480,H=272,ON='beatdeck:mk3-live:on',LAYOUT='beatdeck:mk3-live:layout';
  const art=document.getElementById('launchArtwork')?.src;
  const BUTTONS={navPush:[1,1],navUp:[1,4],navRight:[1,8],navDown:[1,16],navLeft:[1,32],shift:[1,64],d8:[1,128],
    g1:[2,1],g2:[2,2],g3:[2,4],g4:[2,8],g5:[2,16],g6:[2,32],g7:[2,64],g8:[2,128],volume:[3,2],swing:[3,4],tempo:[3,8],
    padMode:[4,1],step:[4,8],fixedVel:[4,16],scene:[4,32],select:[5,8],muteChoke:[5,32],
    restartLoop:[6,2],eraseReplace:[6,4],tapMetro:[6,8],play:[6,32],recCountIn:[6,64],stop:[6,128],
    arrowRight:[7,4],sampling:[7,8],mixer:[7,16],arrowLeft:[8,8],fileSave:[8,16],d1:[9,1],d2:[9,2],d3:[9,4],d4:[9,8],d5:[9,16],d6:[9,32],d7:[9,64]};
  const LIGHT={mixer:4,arrowLeft:7,arrowRight:8,fileSave:9,d1:13,d2:14,d3:15,d4:16,d5:17,d6:18,d7:19,d8:20,volume:21,swing:22,tempo:24,
    restartLoop:38,eraseReplace:39,tapMetro:40,play:42,recCountIn:43,stop:44,shift:45,fixedVel:46,padMode:47,step:50,scene:51,select:56,muteChoke:58};
  const HEX=['#ff3b30','#ff6a2a','#ff9500','#ffb640','#ffe000','#b8f000','#4cff3a','#2fff70','#20f0e0','#30b0ff','#3f6cff','#6a4cff','#9a40ff','#d040e0','#ff40a0','#ff4870'];
  const MODE={play:['Drums','d1'],steps:['Steps','d2'],chops:['Chops','d3'],loops:['Loops','d4']};
  const stems=()=>window.BeatdeckStems,inStems=()=>stemView&&padMode==='chops';let stemView=false;
  window.addEventListener('bd:stems',()=>{stemView=true;if(live){setPadMode('chops');say('Stems are ready');}});
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const limit=(p,ms,what)=>Promise.race([p,wait(ms).then(()=>{throw new Error(what+' took too long');})]);
  const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
  let usb=null,hid=null,live=false,busy=false,message='',details='',timer=null,cal=null,layout=store.get(LAYOUT)||null,usedMidi=false;
  let down={},holdUsed={},prevKnob=null,prevWheel=null,wheel='select',fixed=false,taps=[],acc={},tick=0,splashUntil=0,hint='',hintUntil=0;
  let padDown=new Map(),padWait=new Map(),flash=new Array(16).fill(0),lastLights=['',''],lastSig=['',''],sending=[false,false],hidBusy=false,peakCache=new WeakMap();

  /* ---- connection ---- */
  async function find(api){const mine=d=>d.vendorId===NI&&d.productId===MK3;
    let list=(await api.getDevices()).filter(mine);
    if(!list.length){const r=await api.requestDevice({filters:[{vendorId:NI,productId:MK3}]});list=(Array.isArray(r)?r:[r]).filter(Boolean);}
    return list;}
  // Second way in: if macOS doesn't offer the pads and lights as an input device, use the same connection over USB directly.
  async function usbPads(){
    const f=usb.configuration.interfaces.find(i=>i.interfaceNumber===4)?.alternate;
    const input=f?.endpoints.find(e=>e.direction==='in'&&e.type==='interrupt'),output=f?.endpoints.find(e=>e.direction==='out'&&e.type==='interrupt');
    if(!f||f.interfaceClass!==3||!input)throw new Error("This MK3's pad connection isn't the one I expected");
    await limit(usb.claimInterface(4),4000,'Connecting to the pads over USB');
    const u=usb,pads={opened:true,direct:true,heard:null,
      addEventListener(_,f){this.heard=f;(async()=>{let misses=0;while(this.opened&&this.heard){try{const r=await u.transferIn(input.endpointNumber,64);misses=0;
        if(r.status==='stall'){await u.clearHalt('in',input.endpointNumber);continue;}
        if(r.data?.byteLength>1&&this.heard)this.heard({reportId:r.data.getUint8(0),data:new DataView(r.data.buffer,r.data.byteOffset+1,r.data.byteLength-1)});
        }catch(e){if(!this.opened||!this.heard)return;if(++misses>5){if(live)stopLive('Lost the MK3 pads ('+e.message+'). Turn this on again.');return;}await wait(50);}}})();},
      removeEventListener(){this.heard=null;},
      async sendReport(id,data){const b=new Uint8Array(data.length+1);b[0]=id;b.set(data,1);
        const r=output?await u.transferOut(output.endpointNumber,b):await u.controlTransferOut({requestType:'class',recipient:'interface',request:9,value:0x200|id,index:4},b);
        if(r.status!=='ok')throw new Error('lights said '+r.status);},
      async close(){this.opened=false;try{await u.releaseInterface(4);}catch{}}};
    return pads;
  }
  async function inputDevice(){let hs=[];try{hs=await find(navigator.hid);}catch(e){pathNote='input device: '+e.name;}
    return hs.find(d=>d.collections?.some(c=>c.outputReports?.some(r=>r.reportId===0x80)))||hs[0]||null;}
  let pathNote='';
  async function connect(){
    const u=(await find(navigator.usb))[0];if(!u)throw new Error('The MK3 was not found. Check its USB cable');
    usb=u;const h=await inputDevice();
    if(!usb.opened)await limit(usb.open(),4000,'Connecting');
    const f=usb.configuration?.interfaces.find(i=>i.interfaceNumber===5)?.alternate;
    if(!f||f.interfaceClass!==0xff||!f.endpoints.some(e=>e.direction==='out'&&e.type==='bulk'&&e.endpointNumber===4))throw new Error("This MK3's screen connection isn't the one I expected");
    await limit(usb.claimInterface(5),4000,'Connecting to the screens');
    if(h)try{if(!h.opened)await limit(h.open(),4000,'Connecting to the pads');hid=h;pathNote='input device';}catch(e){pathNote='input device: '+e.message;}
    if(!hid){hid=await usbPads();pathNote+=' · direct USB';}
    await limit(hid.sendReport(0x80,new Uint8Array(62)),2000,'Lights');   // prove the lights answer before going live
  }
  async function disconnect(clear){
    const u=usb,h=hid;usb=hid=null;
    if(h){h.removeEventListener('inputreport',onReport);
      if(clear&&h.opened)try{await limit(h.sendReport(0x80,new Uint8Array(62)),800,'Lights');await limit(h.sendReport(0x81,new Uint8Array(41)),800,'Lights');}catch{}
      try{await limit(h.close(),1500,'Close');}catch{}}
    if(u){try{await limit(u.releaseInterface(5),1500,'Release');}catch{}try{await limit(u.close(),1500,'Close');}catch{}}
  }
  async function helpersBack(){try{const s=await beatdeckMK3.status();if(!s.paused)return '';const r=await beatdeckMK3.resume();return r.ok?'':' Restart your Mac to bring the Native Instruments helpers back.';}catch{return ' Restart your Mac to bring the Native Instruments helpers back.';}}
  async function start(){
    if(busy||live)return;busy=true;details='';message='Connecting to the MK3…';panel();
    try{
      if(!(await navigator.usb.getDevices()).length)await find(navigator.usb);
      const p=await beatdeckMK3.pause();
      if(!p.ok)throw new Error(p.reason==='maschine-open'?'Quit the Maschine software first, then turn this on':'The Native Instruments helpers would not pause');
      let ok=false,last;for(let i=0;i<6&&!ok;i++){try{await connect();ok=true;}catch(e){last=e;details='Try '+(i+1)+': '+e.message+(pathNote?' ['+pathNote+']':'');await disconnect(false);await wait(600);}}
      if(!ok)throw last;
      usedMidi=window.MaschineMK3?.status().active||false;if(usedMidi)MaschineMK3.leave();
      down={};holdUsed={};prevKnob=prevWheel=null;acc={};turned.fill(0);lastLights=['',''];lastSig=['',''];sending=[false,false];hidBusy=false;padWait.clear();padDown.clear();
      cal=layout?null:{step:'pad'};hid.addEventListener('inputreport',onReport);
      live=true;store.set(ON,true);details='';message='';splashUntil=performance.now()+1800;await splash();timer=setInterval(loop,33);
    }catch(e){await disconnect(false);const b=await helpersBack();message=(e.name==='NotFoundError'?'The MK3 was not found. Check its USB cable':e.message)+'.'+b;}
    if(!live)try{details+=' · '+await beatdeckMK3.diagnose();}catch{}
    busy=false;panel();
  }
  async function stopLive(why){
    if(busy||!live)return;busy=true;live=false;clearInterval(timer);if(!why)store.set(ON,false);message='Turning off…';panel();
    for(const [p,how]of padDown)how==='stems'?stems().padOff(p):BD.padOff(p);padDown.clear();for(const w of padWait.values())clearTimeout(w.t);padWait.clear();
    await disconnect(!why);const b=await helpersBack();if(usedMidi)MaschineMK3.use();
    message=(why||'Off. The Native Instruments helpers are back on.')+b;busy=false;panel();
  }
  // Beatdeck is closing: let the picture in progress finish, turn the lights off, then let go of the MK3 properly.
  async function letGo(){
    if(!live)return;live=false;clearInterval(timer);
    for(let i=0;i<48&&(sending[0]||sending[1]||hidBusy);i++)await wait(25);
    await disconnect(true);
  }
  const lost=e=>{if(live&&(e.device===usb||e.device===hid))stopLive('The MK3 was unplugged. Plug it in and turn this on again.');};
  navigator.usb.addEventListener?.('disconnect',lost);navigator.hid.addEventListener?.('disconnect',lost);

  /* ---- what you press ---- */
  function say(t){hint=t;hintUntil=performance.now()+1600;}
  function onReport(ev){
    if(!live)return;const d=new Uint8Array(ev.data.buffer,ev.data.byteOffset,ev.data.byteLength);
    try{if(ev.reportId===1)controls(d);else if(ev.reportId===2)pads(d);}catch(e){console.error(e);}
  }
  function controls(d){
    if(d.length<27)return;
    const first=!prevKnob;
    for(const [name,[a,m]]of Object.entries(BUTTONS)){const v=!!(d[a-1]&m);if(first){down[name]=v;continue;}if(v!==!!down[name]){down[name]=v;if(!cal)v?press(name):release(name);}}
    const k=Array.from({length:8},(_,i)=>(d[11+i*2]|d[12+i*2]<<8)&0x3ff),w=d[10]&15;
    if(first){prevKnob=k;prevWheel=w;return;}
    for(let i=0;i<8;i++){let n=k[i]-prevKnob[i];if(!n)continue;if(n>500)n-=1000;else if(n<-500)n+=1000;
      if(cal){if(cal.step==='knob'){cal.k[i]+=Math.abs(n);if(cal.k[i]>40&&(i===0||i===7)){layout={padFlip:cal.padFlip,knobFlip:i===7};store.set(LAYOUT,layout);cal=null;say('All set');panel();break;}}}
      else turn(layout?.knobFlip?7-i:i,n);}
    prevKnob=k;
    if(w!==prevWheel){let n=w-prevWheel;if(n>8)n-=16;else if(n<-8)n+=16;prevWheel=w;if(!cal)spin(n);}
    if(d.length>=31&&!cal){const s=(d[29]|d[30]<<8)&0x3ff;if(s&&s!==strip.last)setLaneVol(selLane,clamp((s-10)/1000));strip.last=s;}
  }
  const strip={last:0};
  function pads(d){
    for(let o=0,n=0;o+2<d.length&&n<21;o+=3,n++){
      const idx=d[o];if(idx===0&&n)break;if(idx>15||!(d[o+1]&0xf0))continue;
      const force=(d[o+1]&15)<<8|d[o+2];
      if(cal){if(cal.step==='pad'&&force>500&&(idx===0||idx===12)){cal={step:'knob',padFlip:idx===12,k:new Array(8).fill(0)};panel();}continue;}
      const pad=layout?.padFlip?(3-(idx>>2))*4+(idx&3):idx;
      if(force>256){
        if(padDown.has(pad))continue;
        const w=padWait.get(pad);if(w){w.peak=Math.max(w.peak,force);clearTimeout(w.t);padWait.delete(pad);hit(pad,w.peak);}
        else padWait.set(pad,{peak:force,t:setTimeout(()=>{padWait.delete(pad);hit(pad,force);},5)});   // a second reading gives a truer velocity
      }else if(force<=128){
        const w=padWait.get(pad);if(w){clearTimeout(w.t);padWait.delete(pad);hit(pad,w.peak);}
        if(padDown.has(pad)){const how=padDown.get(pad);if(how==='stems')stems().padOff(pad);else if(how)BD.padOff(pad);padDown.delete(pad);}
      }
    }
  }
  function hit(pad,force){
    if(!live)return;padDown.set(pad,false);flash[pad]=performance.now()+110;
    if(down.shift){if(pad===0){BD.transport('undo');say('Undo');}else if(pad===1){BD.transport('redo');say('Redo');}return;}
    if(down.muteChoke){holdUsed.muteChoke=true;if(pad>11&&inStems()&&stems().state().set!==null){const i=pad-12;stems().mute(i);say(stems().names[i]+(laneMuted[CHOP+i]?' off':' on'));}else mute(pad);return;}
    if(down.eraseReplace){rememberSequence();for(let s=0;s<STEPS;s++){steps[pad][s].on=false;renderCell(pad,s);}say('Erased '+laneName(pad));return;}
    if(down.select){if(padMode==='chops')BD.selectSlice(pad);else selectLane(pad);return;}
    if(inStems()&&stems().state().set!==null){
      if(pad>11){const i=pad-12;BD.selectTrack(i);say('Pads play '+stems().names[i]+(laneMuted[CHOP+i]?' (it is off)':''));return;}
      padDown.set(pad,'stems');stems().padOn(pad,strength(force));lights();return;}
    if(padMode==='play')selectLane(pad);
    padDown.set(pad,true);BD.padOn(pad,strength(force));lights();
  }
  const strength=force=>fixed?1:clamp(.2+.8*Math.pow(clamp((force-256)/2600),.65));
  function mute(l){machine.querySelector(`[data-mute="${l}"]`)?.click();say((laneMuted[l]?'Muted ':'Unmuted ')+laneName(l));}
  function track(n){if(padMode==='chops')BD.selectTrack(clamp(activeChopTrack+n,0,3));else selectLane(selLane+n);}
  function press(b){
    if(/^g\d$/.test(b))return clickPattern(+b[1]-1);
    if(b==='mixer'&&stems()){const was=inStems();setPadMode('chops');if(down.shift){stemView=true;stems().split();}else stemView=!was;return;}
    if(['d1','d2','d3','d4','padMode','step','sampling'].includes(b))stemView=false;
    switch(b){
      case 'play':BD.transport('play');break;case 'stop':{const was=isPlaying;BD.transport('stop');if(!was)say('Back to bar 1');break;}case 'recCountIn':if(down.shift&&window.BeatdeckCount)say(BeatdeckCount.cycle());else BD.transport('record');break;case 'restartLoop':BD.transport('rewind');break;
      case 'd1':case 'padMode':setPadMode('play');break;case 'd2':case 'step':setPadMode('steps');break;case 'sampling':if(down.shift&&window.BeatdeckAudio){setPadMode('chops');BeatdeckAudio.toggle();break;}setPadMode('chops');break;case 'd3':setPadMode('chops');break;case 'd4':setPadMode('loops');break;
      case 'd5':case 'arrowLeft':case 'navUp':track(-1);break;case 'd6':case 'arrowRight':case 'navDown':track(1);break;
      case 'd7':case 'scene':setSongMode(!songMode);break;case 'd8':setClick(!clickOn);break;
      case 'navLeft':clickPattern(Math.max(0,editPat-1));break;case 'navRight':clickPattern(Math.min(7,editPat+1));break;
      case 'navPush':withSound(()=>padMode==='chops'?playChopPad(selSlice,.8):isChopLane(selLane)?0:playDrumPad(selLane,.8));break;
      case 'tempo':case 'swing':case 'volume':wheel=wheel===b?'select':b;break;
      case 'fixedVel':fixed=!fixed;say(fixed?'Full velocity on':'Full velocity off');break;
      case 'fileSave':BD.save();say('Save');break;
      case 'tapMetro':if(down.shift){setClick(!clickOn);break;}tap();break;
      case 'eraseReplace':say('Hold ERASE + tap a pad');break;
      case 'muteChoke':case 'select':holdUsed[b]=false;break;
    }
  }
  function release(b){if(b==='muteChoke'&&!holdUsed.muteChoke)mute(selLane);}
  function tap(){const t=performance.now();if(taps.length&&t-taps.at(-1)>2000)taps=[];taps.push(t);taps=taps.slice(-6);if(taps.length>2)setBpm(clamp(Math.round(60000*(taps.length-1)/(taps.at(-1)-taps[0])),40,240));}
  function whole(key,n,apply){const t=performance.now(),a=acc[key]&&t-acc[key].t<600?acc[key]:{v:0};a.v+=n;a.t=t;const i=Math.trunc(a.v);a.v-=i;acc[key]=a;if(i)apply(i);}
  const KNOBS=()=>{
    const pct=v=>Math.round(v*100)+'%',chop=padMode==='chops'&&sampleBuf&&slices[selSlice],s=chop?cleanSlice(slices[selSlice]):null;
    const main=[['Tempo',bpm+'',(bpm-40)/200,n=>whole('t',n/10,i=>setBpm(clamp(bpm+i,40,240)))],
      ['Swing',swing+'%',swing/60,n=>whole('s',n/12,i=>setSwing(clamp(swing+i,0,60)))],
      ['Feel',human+'%',human/100,n=>whole('h',n/10,i=>setHuman(clamp(human+i,0,100)))],
      ['Master',master.value+'%',master.value/100,n=>whole('m',n/10,i=>setMaster(clamp(+master.value+i,0,100)))]];
    if(inStems()&&stems().state().set!==null)return [...stems().names.map((t,i)=>{const l=CHOP+i;return [t,laneMuted[l]?'off':pct(laneVol[l]),laneVol[l],n=>setLaneVol(l,clamp(laneVol[l]+n/1000))];}),...main];
    const Z=window.BeatdeckStretchChop,places=samplerZoom>8?3:2;
    // Chops: the left knobs work on the waveform above them. Tempo, swing and volume keep their own buttons.
    const view=chop&&Z?[['Zoom',samplerZoom>1?(+samplerZoom.toFixed(1))+'×':'off',Math.log2(samplerZoom)/6,n=>whole('z',n/12,i=>Z.zoomBy(i))],
      ['Move',samplerZoom>1?Math.round(sampleViewPosition*100)+'%':'–',samplerZoom>1?sampleViewPosition:0,n=>{if(!Z.move(n/500))say('Turn Zoom first');}],
      ['Length',Math.round(BD.getStretch()*100)+'%',(Math.log2(BD.getStretch())+2)/4,n=>whole('l',n/10,i=>{Z.percent(BD.getStretch()*100+i);say('Length '+Math.round(BD.getStretch()*100)+'% · '+BD.chopSeconds().toFixed(2)+' sec');})],main[3]]:main;
    return [...view,
      ...(chop?[['Start',s.start.toFixed(places)+'s',BD.getParam('trimStart'),n=>Z?Z.trimEdge('start',n/4000):BD.setParam('trimStart',BD.getParam('trimStart')+n/4000)],
        ['End',s.end.toFixed(places)+'s',BD.getParam('trimEnd'),n=>Z?Z.trimEdge('end',n/4000):BD.setParam('trimEnd',BD.getParam('trimEnd')+n/4000)],
        ['Pitch',(s.pitch>0?'+':'')+Math.round(s.pitch*100)/100,(s.pitch+24)/48,n=>whole('p',n/40,i=>BD.stepPitch(i))],
        ['Filter',s.cutoff>=1000?(s.cutoff/1000).toFixed(1)+'k':Math.round(s.cutoff)+'',BD.getParam('cutoff'),n=>BD.setParam('cutoff',BD.getParam('cutoff')+n/1500)]]
       :[['Volume',pct(laneVol[selLane]),laneVol[selLane],n=>setLaneVol(selLane,clamp(laneVol[selLane]+n/1000))],null,null,null])];
  };
  // Knobs can report hundreds of times a second. Add the turns up and apply them once per loop, so playback never waits.
  const turned=new Array(8).fill(0);
  function turn(i,n){turned[i]+=n;}
  function applyTurns(){if(!turned.some(n=>n))return;const ks=KNOBS();for(let i=0;i<8;i++){const n=turned[i];turned[i]=0;if(n)ks[i]?.[3](n);}}
  function spin(n){
    if(wheel==='tempo')setBpm(clamp(bpm+n,40,240));else if(wheel==='swing')setSwing(clamp(swing+n,0,60));else if(wheel==='volume')setMaster(clamp(+master.value+n*2,0,100));
    else if(padMode==='chops')BD.selectSlice(clamp(selSlice+n,0,Math.max(0,slices.length-1)));else selectLane(selLane+n);
  }

  /* ---- lights ---- */
  const recording=()=>window.BeatdeckAudio?.state().recording||false;
  const STEMHUE=[0,3,9,6];
  const lit=(hue,level)=>4+(hue%16)*4+level;   // level: 0 dim, 1 soft, 2 bright, 3 flash
  function padLight(p,now){
    if(flash[p]>now)return 71;
    if(down.shift)return p<2?70:0;
    if(down.muteChoke)return p>11&&inStems()&&stems().state().set!==null?lit(STEMHUE[p-12],laneMuted[CHOP+p-12]?0:2):laneMuted[p]?6:lit(p,0);
    if(down.eraseReplace||down.select&&padMode!=='chops')return lit(p,p===selLane?2:0);
    if(padMode==='steps'){const st=steps[selLane]?.[p];if(isPlaying&&p===lastCol)return 71;return st?.on?lit(selLane,st.vel>.6?2:1):(p%4===0?68:0);}
    if(inStems()){const s=stems().state(),i=p-12;
      if(s.phase==='work')return i>=0&&s.pct*4>i?lit(STEMHUE[i],2):0;
      if(s.set!==null)return i>=0?lit(STEMHUE[i],i===activeChopTrack?3:laneMuted[CHOP+i]?0:1):slices[p]?lit(STEMHUE[activeChopTrack],p===selSlice?2:1):0;}
    if(padMode==='chops')return slices[p]?lit(p,p===selSlice?2:0):0;
    if(padMode==='loops'){if(p<8){const L=loops[p];return !L.buf?0:lit(p,L.state==='playing'?2:L.state==='off'?0:1);}const q=p-8;return isPlaying&&q===playPat?71:q===editPat?70:patHasNotes(q)?68:0;}
    if(laneMuted[p])return 68;
    if(isPlaying&&lastCol>=0&&steps[p]?.[lastCol]?.on)return lit(p,3);
    return lit(p,p===selLane?2:0);
  }
  function lights(){
    if(!hid||hidBusy)return;const a=new Uint8Array(62),b=new Uint8Array(41),now=performance.now();
    const set=(n,on)=>{a[LIGHT[n]-1]=on?63:6;};
    if(cal){if(cal.step==='pad')b[37]=71;}
    else{
      for(const n in LIGHT)set(n,!!down[n]);
      set('play',isPlaying);{const c=window.BeatdeckCount?.state();set('recCountIn',recOn||!!c&&c.beat%2===0);}set('padMode',padMode==='play');set('step',padMode==='steps');
      set('d1',padMode==='play');set('d2',padMode==='steps');set('d3',padMode==='chops'&&!stemView);set('mixer',inStems());set('d4',padMode==='loops');set('d7',songMode);set('scene',songMode);set('d8',clickOn);set('fixedVel',fixed);
      for(const n of ['tempo','swing','volume'])set(n,wheel===n);
      if(clickOn&&isPlaying&&lastCol>=0&&lastCol%4===0)set('tapMetro',true);
      a[5]=recording()?lit(0,2):padMode==='chops'?lit(8,2):lit(8,0);                                                             // Sampling
      for(let g=0;g<8;g++)a[29+g]=isPlaying&&g===playPat?71:g===editPat?lit(g*2,2):patHasNotes(g)?lit(g*2,0):0;
      const v=Math.round(laneVol[selLane]*25);for(let i=0;i<25;i++)b[i]=i<v?lit(selLane,1):0;
      for(let p=0;p<16;p++)b[25+(3-(p>>2))*4+(p&3)]=padLight(p,now);
    }
    const sa=a.join(),sb=b.join(),jobs=[];if(sa!==lastLights[0])jobs.push([0x80,a]);if(sb!==lastLights[1])jobs.push([0x81,b]);if(!jobs.length)return;
    lastLights=[sa,sb];hidBusy=true;const h=hid;
    (async()=>{for(const [id,x]of jobs)await limit(h.sendReport(id,x),2000,'Lights');})().catch(e=>{if(live&&h===hid)stopLive('Lost the MK3 lights ('+e.message+'). Turn this on again.');}).finally(()=>{hidBusy=false;});
  }

  /* ---- screens ---- */
  const cv=[0,1].map(()=>{const c=document.createElement('canvas');c.width=W;c.height=H;return c.getContext('2d',{willReadFrequently:true});});
  const packets=[0,1].map(s=>{const n=W*H,v=new DataView(new ArrayBuffer(28+n*2));v.setUint8(0,0x84);v.setUint8(2,s);v.setUint8(3,0x60);v.setUint16(12,W);v.setUint16(14,H);v.setUint32(16,n/2);v.setUint8(16,0);v.setUint8(20+n*2,3);v.setUint8(24+n*2,0x40);return v;});
  function packet(s){const px=new Uint32Array(cv[s].getImageData(0,0,W,H).data.buffer),v=packets[s],out=new Uint8Array(v.buffer,20);
    for(let i=0,o=0;i<px.length;i++){const c=px[i],r=c&255,g=c>>8&255,b=c>>16&255;out[o++]=(r&0xf8)|(g>>5);out[o++]=(g<<3&0xe0)|(b>>3);}return v.buffer;}
  async function sendScreen(s){if(sending[s]||!usb)return;sending[s]=true;const u=usb;
    try{const r=await limit(u.transferOut(4,packet(s)),3000,'Drawing');if(r.status!=='ok')throw new Error('screen said '+r.status);}
    catch(e){if(live&&u===usb)stopLive('Lost the MK3 screens ('+e.message+'). Turn this on again.');else if(!live)throw e;}
    finally{sending[s]=false;}}
  async function splash(){
    for(const x of cv){x.fillStyle='#000';x.fillRect(0,0,W,H);}
    if(art)try{const i=new Image();i.src=art;await i.decode();const k=i.naturalWidth/2172;cv[0].drawImage(i,60*k,219*k,300*k,269*k,102,12,276,248);}catch{}
    const r=cv[1];r.fillStyle='#fff';r.textAlign='center';r.textBaseline='alphabetic';r.font='400 108px Impact,"Arial Black",sans-serif';r.fillText('BEATDECK',W/2,176,W-32);
    await sendScreen(0);await sendScreen(1);
  }
  const F=(n,w=600)=>`${w} ${n}px "Helvetica Neue",Arial,sans-serif`;
  function txt(x,t,px,py,size,color='#fff',align='left',max,w){x.font=F(size,w);x.fillStyle=color;x.textAlign=align;x.textBaseline='middle';x.fillText(t,px,py,max);}
  function tabs(x,items){items.forEach(([t,on],i)=>{x.fillStyle=on?'#fff':'#20242c';x.fillRect(i*120+3,0,114,28);txt(x,t,i*120+60,15,17,on?'#000':'#c4cad6','center',106);});}
  function knobs(x,ks){ks.forEach((k,i)=>{if(!k)return;const l=i*120;txt(x,k[0],l+60,222,15,'#9aa3b2','center',108);txt(x,k[1],l+60,243,21,'#fff','center',108);x.fillStyle='#2a2f39';x.fillRect(l+10,260,100,6);x.fillStyle='#ff8a1e';x.fillRect(l+10,260,100*clamp(k[2]||0),6);});}
  function peaksFor(buf){if(peakCache.has(buf))return peakCache.get(buf);const n=W-16,p=new Float32Array(n),d=buf.getChannelData(0),st=d.length/n,j=Math.max(1,Math.floor(st/60));
    for(let i=0;i<n;i++){let m=0;for(let k=Math.floor(i*st),e=Math.floor((i+1)*st);k<e;k+=j){const a=Math.abs(d[k]);if(a>m)m=a;}p[i]=m;}peakCache.set(buf,p);return p;}
  let zoomPeaks={};
  function peaksIn(buf,v){
    if(v.length>=buf.duration)return peaksFor(buf);if(zoomPeaks.buf===buf&&zoomPeaks.start===v.start&&zoomPeaks.end===v.end)return zoomPeaks.p;
    const n=W-16,p=new Float32Array(n),d=buf.getChannelData(0),from=v.start*buf.sampleRate,st=v.length*buf.sampleRate/n,j=Math.max(1,Math.floor(st/60));
    for(let i=0;i<n;i++){let m=0;const k0=Math.floor(from+i*st),e=Math.min(d.length,Math.max(k0+1,Math.floor(from+(i+1)*st)));for(let k=k0;k<e;k+=j){const a=Math.abs(d[k]);if(a>m)m=a;}p[i]=m;}
    zoomPeaks={buf,start:v.start,end:v.end,p};return p;}
  function left(x,ks){
    x.fillStyle='#000';x.fillRect(0,0,W,H);
    tabs(x,Object.entries(MODE).map(([m,[t]])=>[t,padMode===m&&!inStems()]));
    if(inStems()){const s=stems().state();if(s.set===null)return stemWait(x,s);knobs(x,ks.slice(0,4));return stemRows(x);}
    knobs(x,ks.slice(0,4));
    if(padMode==='chops'){
      if(!sampleBuf){txt(x,'No sample on Chops '+(activeChopTrack+1),W/2,110,24,'#9aa3b2','center');txt(x,'Load one in Beatdeck',W/2,142,18,'#6d7584','center');return;}
      const v=window.BeatdeckStretchChop?.view()||{start:0,end:sampleBuf.duration,length:sampleBuf.duration},p=peaksIn(sampleBuf,v),dur=sampleBuf.duration,X=t=>8+(t-v.start)/v.length*(W-16),sel=slices[selSlice],base=v.length<dur?126:130;
      x.save();x.beginPath();x.rect(8,30,W-16,180);x.clip();
      if(sel){x.fillStyle='#2b2140';x.fillRect(X(sel.start),36,Math.max(2,X(sel.end)-X(sel.start)),base*2-88);}
      for(let i=0;i<p.length;i++){const t=v.start+i/p.length*v.length;let c='#59616f';for(let s=slices.length-1;s>=0;s--)if(t>=slices[s].start&&t<slices[s].end){c=s===selSlice?'#fff':HEX[s%16];if(s===selSlice)break;}const h=Math.max(1,p[i]*(base-54));x.fillStyle=c;x.fillRect(8+i,base-h,1,h*2);}
      slices.forEach((s,i)=>{const l=X(s.start);if(l<0||l>W)return;x.fillStyle=HEX[i%16];x.fillRect(l,36,i===selSlice?3:1,base*2-88);txt(x,i+1+'',l+5,45,13,HEX[i%16]);});
      if(sel&&v.length<dur){x.fillStyle='#ff8a1e';x.fillRect(X(sel.end)-3,36,3,base*2-88);}
      x.restore();
      if(v.length<dur){x.fillStyle='#2a2f39';x.fillRect(8,204,W-16,5);x.fillStyle='#fff';x.fillRect(8+v.start/dur*(W-16),204,Math.max(5,v.length/dur*(W-16)),5);}   // where you are in the whole sample
      return;
    }
    if(padMode==='loops'){for(let i=0;i<8;i++){const L=loops[i],l=(i%4)*120+4,t=i<4?124:36;x.fillStyle=L.buf?HEX[i*2]:'#1a1d24';x.globalAlpha=L.state==='off'?.35:1;x.fillRect(l,t,112,82);x.globalAlpha=1;txt(x,i+1+'',l+8,t+16,16);txt(x,L.buf?L.name||'Loop':'empty',l+8,t+44,15,'#fff','left',98);if(L.buf&&L.state!=='off')txt(x,L.state,l+8,t+66,13,'#fff','left',98);}return;}
    const top=clamp(Math.floor(selLane/8)*8,0,LANES-8),rh=21.5;
    for(let r=0;r<8;r++){const l=top+r;if(l>=LANES)break;const y=36+r*rh;txt(x,isChopLane(l)?laneName(l):TRACKS[l].name,4,y+rh/2,14,laneMuted[l]?'#555c69':l===selLane?'#fff':'#9aa3b2','left',92);
      for(let s=0;s<STEPS;s++){const c=steps[l][s],on=c?.on||c?.notes?.length,px=100+s*23.6;x.fillStyle=on?HEX[l%16]:s===lastCol&&isPlaying?'#59616f':s%4===0?'#2c323d':'#1b1f27';x.globalAlpha=on?(laneMuted[l]?.3:s===lastCol&&isPlaying?1:.45+.4*c.vel||.7):1;x.fillRect(px,y+2,20.5,rh-4);x.globalAlpha=1;}
      if(l===selLane){x.strokeStyle='#fff';x.lineWidth=1.5;x.strokeRect(98,y+.5,379,rh-1);}}
  }
  function stemWait(x,s){
    if(s.phase==='work'){txt(x,s.text,W/2,100,26,'#fff','center',452);x.fillStyle='#2a2f39';x.fillRect(40,130,400,22);x.fillStyle='#ff8a1e';x.fillRect(40,130,400*Math.max(.01,s.pct),22);txt(x,'Keep playing, this runs by itself',W/2,184,17,'#9aa3b2','center',452);return;}
    txt(x,'Stems',W/2,70,34,'#ff8a1e','center');
    const words=(s.text||(sampleBuf?'Hold SHIFT and press MIXER to split "'+sampleName+'" into drums, bass, vocals and other.':'Load a sample on Chops '+(activeChopTrack+1)+' first.')).split(' ');
    x.font=F(21);let line='',y=118;for(const w of words){const t=line?line+' '+w:w;if(line&&x.measureText(t).width>440){txt(x,line,W/2,y,21,'#fff','center',452);y+=30;line=w;}else line=t;}txt(x,line,W/2,y,21,'#fff','center',452);
  }
  function stemRows(x){
    stems().names.forEach((n,i)=>{const y=35+i*44,off=laneMuted[CHOP+i],c=stems().colors[i],buf=stems().buffer(i);x.globalAlpha=off?.3:1;
      if(i===activeChopTrack){x.fillStyle='#2b313c';x.fillRect(0,y-2,W,42);}x.fillStyle=c;x.fillRect(4,y,6,38);txt(x,n,18,y+19,18,'#fff','left',70);x.fillStyle=c;
      if(buf){const p=peaksFor(buf);for(let k=0;k<384;k++){const h=Math.max(1,p[Math.floor(k/384*p.length)]*19);x.fillRect(92+k,y+19-h,1,h*2);}
        const s=slices[selSlice];if(s){x.fillStyle='rgba(255,255,255,.2)';x.fillRect(92+s.start/buf.duration*384,y,Math.max(2,(s.end-s.start)/buf.duration*384),38);}}
      x.globalAlpha=1;});
  }
  function right(x,ks,now){
    x.fillStyle='#000';x.fillRect(0,0,W,H);const ch=padMode==='chops';
    tabs(x,[[ch?'‹ Track':'‹ Lane',0],[ch?'Track ›':'Lane ›',0],['Song',songMode],['Click',clickOn]]);knobs(x,ks.slice(4));
    txt(x,bpm+'',14,82,68,'#fff','left',150,700);txt(x,'BPM',16,126,15,'#9aa3b2');
    x.fillStyle=HEX[editPat*2];x.fillRect(180,48,84,84);txt(x,PAT_NAMES[editPat],222,92,58,'#000','center',70,800);
    if(isPlaying){x.fillStyle='#30e070';x.beginPath();x.moveTo(292,52);x.lineTo(292,92);x.lineTo(326,72);x.fill();txt(x,'Playing '+(PAT_NAMES[playPat]||''),340,73,20,'#30e070','left',134);}else{x.fillStyle='#59616f';x.fillRect(292,54,34,34);txt(x,'Stopped',340,73,20,'#9aa3b2');}
    if(recOn){x.fillStyle='#ff3b30';x.beginPath();x.arc(309,114,11,0,7);x.fill();txt(x,'Recording',340,115,20,'#ff3b30');}
    const at=window.BeatdeckBars?.here();
    if(at){if(!recOn)txt(x,'Bar '+(at.bar+1)+' / '+at.total,292,115,24,'#fff','left',182,700);const n=Math.min(at.total,32),from=Math.floor(at.bar/32)*32,w=452/n;for(let i=0;i<n&&from+i<at.total;i++){x.fillStyle=from+i===at.bar?(at.beat<0?'#fff':'#ff8a1e'):'#2a2f39';x.fillRect(14+i*w,137,Math.max(2,w-3),8);}}
    const cnt=window.BeatdeckCount?.state();
    if(cnt){x.fillStyle='#000';x.fillRect(0,34,W,H-34);txt(x,cnt.beat<0?'…':cnt.beat+1+'',W/2,125,150,cnt.beat===0?'#ff8a1e':'#fff','center',300,800);txt(x,cnt.beat<0?'Get ready':'Count-in: bar '+(cnt.bar+1)+' of '+cnt.bars,W/2,232,28,'#ffd23a','center',460);return;}
    const what=inStems()?(stems().state().set??'Stems'):ch?`Chops ${activeChopTrack+1} · chop ${selSlice+1} of ${slices.length||0}`:laneName(selLane)+(laneMuted[selLane]?' · muted':'');
    const io=window.BeatdeckAudio?.state();
    if(io?.recording){txt(x,'Sampling to Chops '+(io.track+1)+'  '+io.seconds.toFixed(1)+'s',14,152,25,'#ff5a4f','left',452,700);x.fillStyle='#2a2f39';x.fillRect(14,178,452,14);x.fillStyle=io.level>.98?'#ff3b30':io.level>.7?'#ffb640':'#30c060';x.fillRect(14,178,452*Math.min(1,Math.sqrt(io.level)),14);return;}
    txt(x,hintUntil>now?hint:what,14,165,25,hintUntil>now?'#ffd23a':HEX[(ch?selSlice:selLane)%16],'left',452);
    txt(x,'Big knob: '+({tempo:'tempo',swing:'swing',volume:'master volume'}[wheel]||(ch?'pick a chop':'pick a lane'))+(inStems()&&stems().state().set!==null?'   ·   top pads pick a stem':'')+(fixed?'   ·   full velocity':''),14,189,16,'#9aa3b2','left',452);
  }
  function calScreen(){const [a,b]=cv;for(const x of cv){x.fillStyle='#000';x.fillRect(0,0,W,H);}
    const pad=cal.step==='pad';txt(a,'Quick setup',W/2,70,30,'#ff8a1e','center');txt(a,pad?'Tap the bottom-left pad':'Turn the far-left knob',W/2,130,36,'#fff','center',450);txt(a,(pad?'1':'2')+' of 2',W/2,180,20,'#9aa3b2','center');
    txt(b,pad?'It should be lit up':'Just under these screens',W/2,130,26,'#9aa3b2','center',450);}
  function signature(now){
    if(cal)return ['cal'+cal.step,'cal'+cal.step];
    const k=KNOBS().map(q=>q?q[1]:'').join('|'),h=hintUntil>now?hint:'',base=[padMode,inStems()?JSON.stringify(stems().state()):'',selLane,selSlice,activeChopTrack,k,laneMuted.join('')];
    const body=padMode==='chops'?[sampleName,!!sampleBuf,sampleBuf?.length,samplerZoom,sampleViewPosition,slices[selSlice]!==followedSamplerSlice,slices.map(s=>s.start.toFixed(4)+','+s.end.toFixed(4)).join()]
      :padMode==='loops'?loops.map(L=>L.name+L.state+!!L.buf):[isPlaying?lastCol:-1,steps.map(r=>r.map(c=>c.on||c.notes?.length?Math.round(c.vel*20):'').join('.')).join('/')];
    return [base.concat(body).join('~'),[...base,slices.length,songMode,clickOn,editPat,isPlaying,playPat,recOn,JSON.stringify(window.BeatdeckCount?.state()||0),JSON.stringify((({bar,total,beat})=>[bar,total,beat<0])(window.BeatdeckBars?.here()||{})),h,wheel,fixed,recording()?tick:''].join('~')];
  }
  function loop(){
    if(!live)return;try{applyTurns();}catch(e){console.error(e);}lights();if(++tick%2)return;const now=performance.now();if(now<splashUntil)return;
    const sig=signature(now),ks=cal?null:KNOBS();
    if(cal&&(sig[0]!==lastSig[0]||sig[1]!==lastSig[1])&&!sending[0]&&!sending[1])calScreen();
    for(const s of [0,1])if(sig[s]!==lastSig[s]&&!sending[s]){if(!cal)(s?right(cv[1],ks,now):left(cv[0],ks));lastSig[s]=sig[s];sendScreen(s);}
  }

  /* ---- on-screen switch ---- */
  const box=document.createElement('section');box.id='mk3Live';box.style.cssText='border:1px solid #ff8a1e;border-radius:6px;padding:12px 14px;margin:0 0 12px';
  function panel(){
    const make=(tag,t)=>{const e=document.createElement(tag);e.textContent=t;e.style.color='#e8eaf0';return e;};
    const button=(t,f)=>{const b=document.createElement('button');b.type='button';b.className='mini';b.textContent=t;b.disabled=busy;b.onclick=f;return b;};
    const p=make('p',message||(live?(cal?'Follow the two quick steps on the MK3 screens.':'On. Screens, lights, pads, knobs and buttons are running.'):'Runs the MK3 screens and lights with no MIDI mode needed. Quit the Maschine software first.'));p.id='mk3LiveStatus';p.setAttribute('role','status');
    box.replaceChildren(make('h3','Maschine MK3 Live'),p);if(details)box.append(make('p','Details: '+details));
    const row=document.createElement('div');row.className='btn-row';
    if(live){row.append(button('Turn off',()=>stopLive()));if(!cal)row.append(button('Redo quick setup',()=>{layout=null;cal={step:'pad'};panel();}));}else row.append(button('Turn on MK3 Live',start));
    box.append(row);
  }
  document.getElementById('mk3Panel').before(box);panel();
  window.MK3Live={letGo:()=>limit(letGo(),3000,'Closing').catch(()=>{}),start,stop:()=>stopLive(),state:()=>({live,cal,layout,wheel,fixed,message,details}),canvases:cv};
  if(store.get(ON))setTimeout(start,2500);
})();
