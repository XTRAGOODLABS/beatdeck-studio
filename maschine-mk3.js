// Maschine MK3: receive-only MIDI. Pads, buttons and knobs are learned from the hardware, never guessed.
(function(){
  'use strict';
  const PROFILE='maschine-mk3',SAVED='beatdeck:midi:mk3',PREVIOUS='beatdeck:midi:before-mk3';
  const copy=value=>JSON.parse(JSON.stringify(value));
  const active=()=>midiCfg.profile===PROFILE;
  // The 5-pin MIDI sockets on the back show up as their own port. They are not the pads.
  const isPort=p=>!!p&&/maschine/i.test(p.name||'')&&/mk\s*3/i.test(p.name||'')&&!/mikro|\bext\b|external|\bdin\b/i.test(p.name||'');
  const inputs=()=>midiAccess?[...midiAccess.inputs.values()].filter(p=>p.state!=='disconnected'&&isPort(p)):[];
  const CONTROLS=[
    {id:'play',ask:'Press PLAY'},
    {id:'mk3stop',ask:'Press STOP'},
    {id:'rec',ask:'Press REC'},
    {id:'modeplay',ask:'Press button 1 above the screens (it will pick Drums)'},
    {id:'modesteps',ask:'Press button 2 above the screens (Steps)'},
    {id:'modechops',ask:'Press button 3 above the screens (Chops)'},
    {id:'modeloops',ask:'Press button 4 above the screens (Loops)'},
    {id:'prev',ask:'Press button 5 above the screens (previous lane)'},
    {id:'next',ask:'Press button 6 above the screens (next lane)'},
    {id:'mute',ask:'Press MUTE (mutes the selected lane)'},
    {id:'ktempo',ask:'Turn knob 1 under the screens (tempo)',knob:true},
    {id:'kswing',ask:'Turn knob 2 (swing)',knob:true},
    {id:'khuman',ask:'Turn knob 3 (human feel)',knob:true},
    {id:'kmaster',ask:'Turn knob 4 (master volume)',knob:true},
    {id:'kvol',ask:'Turn knob 5 (selected lane volume)',knob:true}
  ];
  ACTIONS.push({id:'mk3stop',label:'Stop',kind:'button',run:()=>BD.transport('stop')});
  let teach=null,note='';
  const held=new Map();
  function letGo(){for(const pad of held.values())BD.padOff(pad);held.clear();}
  function forget(){for(const id of Object.keys(btnSeen))delete btnSeen[id];}
  function keep(){saveMidi();store.set(SAVED,copy(midiCfg));}
  function redraw(){forget();setPadMode(midiCfg.padMode||padMode);renderBinds();wirePorts();showMk2Preset();showVortexPreset();showCode25Preset();render();}

  async function use(){
    if(!active()){
      letGo();stopLearning();store.set(PREVIOUS,copy(midiCfg));
      const saved=store.get(SAVED);
      midiCfg=saved&&saved.profile===PROFILE?saved:{profile:PROFILE,pads:DEFAULT_PADS.slice(),padCh:null,taught:false,binds:{},padMode};
      if(!Array.isArray(midiCfg.pads)||midiCfg.pads.length!==16)midiCfg.pads=DEFAULT_PADS.slice();
      midiCfg.padMode=padMode;mk2ScreensOn=false;midiOut=null;keep();
      byId('readyBanner').hidden=true;
    }
    if(!midiAccess)await connectMidi();
    redraw();window.Code25?.refresh();
    if(!midiCfg.taught)teachPads();
  }
  function leave(){
    if(!active())return;
    teach=null;letGo();store.set(SAVED,copy(midiCfg));
    const before=store.get(PREVIOUS);
    if(before&&before.profile!==PROFILE)midiCfg=before;
    else midiCfg={pads:DEFAULT_PADS.slice(),binds:{},padMode};
    saveMidi();redraw();window.Code25?.refresh();
  }
  function teachPads(){stopLearning();letGo();teach={kind:'pads',pads:[]};note='';render();}
  function teachControls(){stopLearning();letGo();teach={kind:'controls',port:midiCfg.portName||null,index:0,used:new Set(),range:{},last:null};note='';render();}
  function advance(){teach.index++;teach.range={};if(teach.index>=CONTROLS.length){teach=null;note='All set. Hit a pad.';keep();renderBinds();}render();}
  function cancel(){teach=null;note='';render();}

  function teaching(type,ch,num,val){
    const key=type+':'+ch+':'+num;
    if(teach.kind==='pads'){
      if(type!=='note'||val===0)return;
      if(teach.pads.length&&teach.pads[0].ch!==ch)return;
      if(teach.pads.some(p=>p.num===num)){note='You already tapped that one.';render();return;}
      note='';teach.pads.push({ch,num});
      if(teach.pads.length===16){
        midiCfg.pads=teach.pads.map(p=>p.num);midiCfg.padCh=ch;midiCfg.taught=true;
        for(const [id,b]of Object.entries(midiCfg.binds))if(b.type==='note'&&b.ch===ch&&midiCfg.pads.includes(b.num))delete midiCfg.binds[id];
        keep();
        if(!Object.keys(midiCfg.binds).length){teachControls();return;}
        teach=null;note='Pads learned.';
      }
      render();return;
    }
    // Letting go of the button just learned tells us it sends on/off rather than flipping each press.
    if(teach.last&&teach.last.key===key&&val===0){
      const b=midiCfg.binds[teach.last.id];
      if(b&&!b.style){b.style=performance.now()-teach.last.at<1500?'gate':'toggle';if(btnSeen[teach.last.id])btnSeen[teach.last.id].on=false;keep();}
      return;
    }
    if(teach.used.has(key))return;
    if(type==='note'&&ch===midiCfg.padCh&&midiCfg.pads.includes(num))return;
    const step=CONTROLS[teach.index];
    if(step.knob){
      if(type!=='cc')return;
      const r=teach.range[key]||(teach.range[key]={lo:val,hi:val});
      r.lo=Math.min(r.lo,val);r.hi=Math.max(r.hi,val);
      if(r.hi-r.lo<12)return;
    }else if(val<64)return;
    for(const [id,b]of Object.entries(midiCfg.binds))if(b.type===type&&b.ch===ch&&b.num===num)delete midiCfg.binds[id];
    midiCfg.binds[step.id]={type,ch,num};teach.used.add(key);
    if(!step.knob){const now=performance.now();btnSeen[step.id]={on:true,onAt:now,ranAt:now};teach.last={id:step.id,key,at:now};}
    keep();advance();
  }

  const olderMidi=onMidi;
  onMidi=event=>{
    if(!active())return olderMidi(event);
    if(!isPort(event.target))return;
    const [st,num,val=0]=event.data,kind=st&0xf0,ch=st&15;
    const isNote=kind===0x90||kind===0x80;
    if(readyFlow){if(isNote||kind===0xb0)olderMidi(event);return;}
    if(!isNote&&kind!==0xb0)return;
    const value=kind===0x80?0:val;
    // One pad hit can arrive on two ports. Listen only to the port that was used first.
    if(teach){
      if(!teach.port){if(value===0)return;teach.port=event.target.name;if(teach.kind==='pads')midiCfg.portName=teach.port;}
      if(teach.port!==event.target.name)return;
      teaching(isNote?'note':'cc',ch,num,value);return;
    }
    if(midiCfg.portName&&midiCfg.portName!==event.target.name)return;
    if(learning)return olderMidi(event);
    if(isNote){
      const key=ch+':'+num;
      if(value===0){if(held.has(key)){BD.padOff(held.get(key));held.delete(key);return;}}
      else{
        const pad=midiCfg.taught&&ch===midiCfg.padCh?midiCfg.pads.indexOf(num):-1;
        if(pad>=0){if(held.has(key))BD.padOff(held.get(key));held.set(key,pad);BD.padOn(pad,value/127);logMidi('Pad '+(pad+1)+' · '+value);return;}
      }
      if(!Object.values(midiCfg.binds).some(b=>b.type==='note'&&b.ch===ch&&b.num===num)){if(value)logMidi('Note '+num+' (ch '+(ch+1)+') → not assigned');return;}
    }
    olderMidi(event);
  };
  const olderWire=wirePorts;
  wirePorts=()=>{
    olderWire();if(!active()||!midiAccess)return;
    midiOut=null;const found=inputs();
    setStatus(found.length?'live':'err',found.length?'Connected: Maschine MK3':'Maschine MK3 not found','On the Maschine, hold <b>Shift</b> and press <b>Channel</b> to switch it to MIDI mode.');
    render();
  };
  const olderReady=showReady;
  showReady=(text,options)=>olderReady(active()?text.replace('press Control','press Channel'):text,options);
  // Choosing the Code 25 brings its own setup back; the MK3 setup is kept for next time.
  const olderCode25=BD.useCode25;
  BD.useCode25=()=>{if(active())leave();olderCode25();render();};
  for(const id of ['mk2Preset','mk2Restore','vortexPreset','vortexRestore','code25Preset','code25Restore'])
    byId(id).addEventListener('click',()=>{teach=null;letGo();render();window.Code25?.refresh();});

  const panel=document.createElement('section');panel.id='mk3Panel';
  panel.style.cssText='color:#e8eaf0;border:1px solid #3a4050;border-radius:6px;padding:12px 14px;margin:0 0 12px';
  const make=(tag,text)=>{const el=document.createElement(tag);if(tag!=='button')el.style.color='#e8eaf0';el.textContent=text;return el;};
  const button=(text,run)=>{const el=make('button',text);el.type='button';el.className='mini';el.onclick=run;return el;};
  function render(){
    panel.replaceChildren(make('h3','Maschine MK3'));
    const row=document.createElement('div');row.className='btn-row';
    if(!active()){
      panel.append(make('p','Play Beatdeck from your Maschine MK3. Your current controller setup is kept.'));
      row.append(button('Use Maschine MK3',use));panel.append(row);return;
    }
    const status=make('p','');status.setAttribute('role','status');status.id='mk3Status';panel.append(status);
    if(teach){
      status.textContent=teach.kind==='pads'
        ?`Tap pad ${teach.pads.length+1} of 16. Start bottom-left, go left to right, then up a row.`
        :`${CONTROLS[teach.index].ask}. Step ${teach.index+1} of ${CONTROLS.length}.`;
      status.style.cssText='color:#e8eaf0;font-size:16px;font-weight:700';
      if(note)panel.append(make('p',note));
      if(teach.kind==='pads'&&!teach.pads.length)panel.append(make('p','Nothing happening? On the Maschine, hold Shift and press Channel to switch it to MIDI mode, then tap the pad again.'));
      if(teach.kind==='controls')row.append(button('Skip this one',advance));
      row.append(button('Stop setup',cancel));
    }else{
      status.textContent=!inputs().length?'Not found. Check the USB cable, then press Connect.':!midiCfg.taught?'Pads need to be set up.':note||'Ready. If the pads do nothing, hold Shift and press Channel on the Maschine.';
      row.append(button('Connect',connectMidi),button('Set up pads',teachPads),button('Set up buttons and knobs',teachControls),button('Go back to previous controller',leave));
    }
    panel.append(row);
  }
  const map=byId('studioCode25Map');map.parentNode.insertBefore(panel,map);
  if(active()){byId('readyBanner').hidden=true;redraw();}else render();
  window.MaschineMK3={use,leave,teachPads,teachControls,status:()=>({active:active(),teaching:teach&&teach.kind,config:copy(midiCfg)})};
})();
