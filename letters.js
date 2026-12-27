// Pattern letters A-H always change what you hear, also while Song mode is on.
// A letter that is in the song goes to that part. Any other letter leaves the song and loops that pattern.
(function(){
  'use strict';
  let next=null;     // applied on the next bar: {pat} loops a pattern, {part} goes to a song part
  let held=false;    // a letter took us out of the song, so a letter that is in the song takes us back
  let inside=false;  // Song mode is being changed from here, not by its own button
  const mode=on=>{inside=true;try{setSongMode(on);}finally{inside=false;}};
  const oldMode=setSongMode;
  setSongMode=on=>{if(!inside){next=null;held=false;}oldMode(on);};
  // The part with this letter: the one playing, else the next one along, else the first one.
  function partFor(i){
    if(isPlaying&&songMode&&song[songPos]===i)return songPos;
    const after=isPlaying&&songMode?song.indexOf(i,songPos+1):-1;return after>=0?after:song.indexOf(i);
  }
  function prepare(){const was=songMode;songMode=false;try{window.BeatdeckPrepare?.();}finally{songMode=was;}}

  const oldClick=clickPattern;
  clickPattern=i=>{
    i=(i+NPAT)%NPAT;
    if(seqRecording||(!songMode&&!held))return oldClick(i);
    const part=partFor(i);
    if(part>=0){
      next=null;queuedPat=null;
      if(isPlaying){
        // Show the part right away. The MK3 screen shows the same letter, also when Follow playback is off.
        const here=songMode&&part===songPos;if(!here)next={part};
        editIndependentSongBar(seqSections()[part],here?Math.max(0,seqPartBar):0,false);renderPatBar();return;
      }
      mode(true);held=false;editIndependentSongBar(seqSections()[part],0,false);next={part};renderPatBar();return;
    }
    selectPattern(i);prepare();
    if(isPlaying)next={pat:i};
    else{next=null;if(songMode){mode(false);held=true;}playPat=i;}
    renderPatBar();
    if(song.length)toast('Pattern '+PAT_NAMES[i]+' is not in your song, so it plays by itself. Press Play song to hear the song.');
  };

  const oldBar=barStart;
  barStart=time=>{
    const n=next;next=null;
    if(n&&!seqRecording){
      if(n.pat!=null){
        if(songMode){mode(false);held=true;closeSongClips(seqSongVoices,time);}
        queuedPat=n.pat;
      }else{
        const section=seqSections()[n.part];
        if(section){
          if(!songMode)mode(true);held=false;closeSongClips(seqSongVoices,time);
          songPos=section.index;seqPartBar=-1;seqTransportBar=section.start-1;playPat=section.pattern;queuedPat=null;firstBar=false;
        }
      }
    }
    return oldBar(time);
  };
  const oldStop=stop;stop=()=>{next=null;return oldStop();};

  // Going back to the song's own bars, or adding to the song, means Play should play the song again.
  const oldEdit=editIndependentSongBar;
  editIndependentSongBar=(section,bar,open)=>{if(held&&!isPlaying){mode(true);held=false;}return oldEdit(section,bar,open);};
  const add=seqEl('songAdd'),oldAdd=add.onclick;
  add.onclick=()=>{const was=held;oldAdd();if(was&&!isPlaying){mode(true);held=false;}};

  const oldRender=renderPatBar;
  renderPatBar=()=>{
    oldRender();if(!next||!isPlaying)return;
    patSeg.children[next.pat??song[next.part]]?.classList.add('queued');
  };
})();
