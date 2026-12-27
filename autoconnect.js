// Connects the Code 25 when Beatdeck opens, so the keys work without pressing Connect.
// Plugging it in later is picked up too, because the connection stays open and watches for new ports.
(function(){
  'use strict';
  if(!navigator.requestMIDIAccess||!window.Code25)return;
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const oldWire=wirePorts;
  wirePorts=()=>{oldWire();if(midiAccess)midiAccess.onstatechange=wirePorts;Code25.refresh();};
  (async()=>{
    for(let i=0;i<5&&!midiAccess;i++){
      if(i)await wait(1500);
      if(!isCode25()||midiAccess)return;   // another controller is in charge, or Connect was already pressed
      await connectMidi();
    }
  })().catch(e=>console.error(e));
})();
