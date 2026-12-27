// Maschine MK3 screens, first test: draw the logo on both displays.
// Display format credit: ni-controllers-lib (ISC) and shaduzlabs/cabl (MIT).
(function(){
  'use strict';
  const NI=0x17cc,MK3=0x1600,W=480,H=272;
  const art=document.getElementById('launchArtwork')?.src;
  const box=document.createElement('section');box.id='mk3Screens';
  box.style.cssText='color:#e8eaf0;border:1px solid #3a4050;border-radius:6px;padding:12px 14px;margin:0 0 12px';
  let device=null,port=null,busy=false,message='',details='';
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const limit=(p,ms,what)=>Promise.race([p,wait(ms).then(()=>{throw new Error(what+' took too long');})]);
  function canvas(){const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d',{willReadFrequently:true});x.fillStyle='#000';x.fillRect(0,0,W,H);return [c,x];}
  async function pictures(){
    const [,l]=canvas(),[,r]=canvas();
    if(art){const img=new Image();img.src=art;await img.decode();const k=img.naturalWidth/2172;l.drawImage(img,60*k,219*k,300*k,269*k,102,12,276,248);}
    r.fillStyle='#fff';r.textAlign='center';r.font='400 104px Impact,"Arial Black",sans-serif';r.fillText('BEATDECK',W/2,150,W-32);
    ['#ff2020','#ff8a00','#ffe000','#20c040','#2070ff','#a040ff'].forEach((c,i)=>{r.fillStyle=c;r.fillRect(16+i*75,196,68,44);});
    return [l,r].map(x=>x.getImageData(0,0,W,H).data);
  }
  function packet(screen,rgba){
    const count=W*H,buf=new ArrayBuffer(16+12+count*2),v=new DataView(buf);
    v.setUint8(0,0x84);v.setUint8(2,screen);v.setUint8(3,0x60);v.setUint16(12,W);v.setUint16(14,H);
    v.setUint32(16,count/2);v.setUint8(16,0);
    for(let i=0;i<count;i++)v.setUint16(20+i*2,((rgba[i*4]&0xf8)<<8)|((rgba[i*4+1]&0xfc)<<3)|(rgba[i*4+2]>>3));
    v.setUint8(20+count*2,0x03);v.setUint8(24+count*2,0x40);return buf;
  }
  // Only ever use the screens' own connection. If this unit looks different from what's documented, stop.
  function screenPort(d){
    const f=d.configuration?.interfaces.find(i=>i.interfaceNumber===5),a=f?.alternate;
    const e=a?.endpoints.find(x=>x.direction==='out'&&x.type==='bulk'&&x.endpointNumber===4);
    if(!e||a.interfaceClass!==0xff)throw new Error("This MK3's screen connection isn't the one I expected, so I didn't send anything");
    return {iface:5,endpoint:4};
  }
  async function take(){
    if(!device.opened)await limit(device.open(),4000,'Connecting');
    port=screenPort(device);await limit(device.claimInterface(port.iface),4000,'Connecting to the screens');
  }
  async function drop(){
    const d=device;device=null;
    if(d?.opened){try{await limit(d.releaseInterface(port?.iface??5),2000,'Release');}catch{}try{await limit(d.close(),2000,'Close');}catch{}}
    port=null;
  }
  async function test(){
    if(busy)return;busy=true;details='';message='Connecting to the screens…';render();
    try{
      device=await navigator.usb.requestDevice({filters:[{vendorId:NI,productId:MK3}]});
      const s=await beatdeckMK3.status();
      if(s.maschineOpen)throw new Error('Quit the Maschine software first, then try again');
      let ready=false;
      try{await take();ready=true;}catch(e){details='First try: '+e.message;if(/isn't the one/.test(e.message))throw e;}
      if(!ready){
        message='Pausing the Native Instruments helpers…';render();
        const p=await beatdeckMK3.pause();
        if(!p.ok)throw new Error(p.reason==='maschine-open'?'Quit the Maschine software first, then try again':'The Native Instruments helpers would not pause');
        for(let i=0;i<5&&!ready;i++){await wait(600);try{await take();ready=true;}catch(e){details='Try '+(i+2)+': '+e.message;}}
        if(!ready)throw new Error("Couldn't reach the screens");
      }
      const pics=await pictures();
      for(let i=0;i<2;i++){const r=await limit(device.transferOut(port.endpoint,packet(i,pics[i])),4000,'Drawing');if(r.status!=='ok')throw new Error('The screen refused the picture');}
      message='Sent. Look at the Maschine: crate logo on the left, BEATDECK and six color bars on the right. The pads may not play until you finish the test.';
      details='';
    }catch(e){
      await drop();
      let back='';try{const s=await beatdeckMK3.status();if(s.paused){const r=await beatdeckMK3.resume();back=r.ok?' The Native Instruments helpers are back on.':' Restart your Mac to bring the Native Instruments helpers back.';}}catch{back=' Restart your Mac to bring the Native Instruments helpers back.';}
      message=(e.name==='NotFoundError'?'The MK3 was not found. Check its USB cable':e.message)+'.'+back;
    }
    busy=false;render();
  }
  async function finish(){
    if(busy)return;busy=true;message='Turning the Native Instruments helpers back on…';render();
    await drop();
    let r;try{r=await beatdeckMK3.resume();}catch{r={ok:false};}
    message=r.ok?'Done. The Native Instruments helpers are on. On the Maschine, hold Shift and press Channel, then tap a pad to check it still plays.':'A Native Instruments helper did not come back on. Restart your Mac to bring it back.';
    busy=false;render();
  }
  const make=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
  function render(){
    box.replaceChildren(make('h3','MK3 screens · test'));
    const p=make('p',message||'Puts your logo on the MK3 screens. It may briefly pause the Native Instruments helpers, so quit the Maschine software first.');p.setAttribute('role','status');p.id='mk3ScreenStatus';box.append(p);
    if(details){const d=make('p','Details: '+details);d.style.opacity='.7';box.append(d);}
    for(const el of box.children)el.style.color='#e8eaf0';
    const row=document.createElement('div');row.className='btn-row';
    const b=make('button',device?'Finish the test':'Test my logo on the screens');b.type='button';b.className='mini';b.disabled=busy;b.onclick=device?finish:test;row.append(b);box.append(row);
  }
  if(!window.beatdeckMK3||!navigator.usb)return;
  document.getElementById('mk3Panel').after(box);render();
  window.MK3Screens={packet,pictures};
})();
