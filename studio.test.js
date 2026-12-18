import {validate, at, sample, fretList} from './shared/tracks.js';
const $ = id => document.getElementById(id);
const tick = () => new Promise(requestAnimationFrame);
function check(ok, label) {if (!ok) throw Error(label);}
async function wait(label, fn) {
  const start = performance.now();
  while (!fn()) {
    if (performance.now()-start>60000 || $('message').classList.contains('error')) throw Error(`${label}: ${$('message').textContent}`);
    await tick();
  }
}
async function demo() {
  const canvas = document.createElement('canvas');
  canvas.width=480;canvas.height=270;
  const ctx=canvas.getContext('2d'),stream=canvas.captureStream(24);
  const rec=new MediaRecorder(stream,{mimeType:'video/webm'}), chunks=[];
  rec.ondataavailable=e=>chunks.push(e.data);
  const done=new Promise(resolve=>{rec.onstop=resolve;});
  rec.start();
  for(let i=0;i<48;i++) {
    ctx.fillStyle='#264454';ctx.fillRect(0,0,480,270);ctx.fillStyle='#fa0';ctx.fillRect(i*4,132,90,24);
    await tick();
  }
  rec.stop();await done;stream.getTracks().forEach(t=>t.stop());
  return new File(chunks,'synthetic.webm',{type:'video/webm'});
}
function load(files) {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  $('files').files = transfer.files;
  $('files').dispatchEvent(new Event('change'));
}
export async function testStudio() {
  const token=location.hash.slice(1),video=$('video');
  check(at([{t:0},{t:1}],0.9)===0 && at([],10)===-1, 'Event order');
  check(fretList('x02210').join(',')==='-1,0,2,2,1,0','Fret parser');
  const files=[];
  let original;
  if (token) {
    const media=await fetch(`../${token}.mp4`),json=await fetch(`../${token}.json`);
    original=validate(await json.json());
    files.push(new File([await media.blob()],'performance.mp4',{type:'video/mp4'}),new File([JSON.stringify(original)],'take.json'));
  } else files.push(await demo());
  load(files);
  await wait('opening video',()=>!$('workspace').hidden && video.readyState>=2);
  if (token) {
    check($('bars').childElementCount===original.chords.length,'Annotation count');
    if (original.chords.length>1) {
      $('forwardChord').click();
      await wait('chord jump',()=>!video.seeking && $('chord').textContent===original.chords[1].name);
    }
  }
  for (const mode of ['original','guide','comic']) {
    document.querySelector(`[data-mode="${mode}"]`).click();
    const ctx=$('overlay').getContext('2d');
    if (mode!=='guide') check((ctx.getImageData(0,0,1,1).data[3]===0)===(mode==='original'),`Layer ${mode}`);
  }
  $('play').click();await wait('playback',()=>!video.paused && video.currentTime>.05);
  $('play').click();check(video.paused,'Pause');
  $('editor').click();check(!$('editing').hidden,'Editor open');
  $('seek').value=0;$('seek').dispatchEvent(new Event('input'));await wait('seek',()=>!video.seeking);
  const handles = $('handles');
  const pointer = (type, x, y) => {
    const rect = handles.getBoundingClientRect();
    handles.dispatchEvent(new PointerEvent(type, {isPrimary:true, pointerId:1,
      clientX:rect.x + x * rect.width / handles.width, clientY:rect.y + y * rect.height / handles.height}));
  };
  $('calibrate').click();
  pointer('pointerdown',handles.width*.85,handles.height*.4);
  pointer('pointerdown',handles.width*.35,handles.height*.5);
  check($('message').textContent.includes('neck marked'),'Neck calibration');
  $('undo').click();
  if (original?.frames[0]?.fret) {
    $('drag').click();
    const [x,y]=original.frames[0].fret.xy[8];
    // Synthetic PointerEvents do not create a browser pointer capture.
    handles.setPointerCapture = () => {};
    pointer('pointerdown',x,y);
    pointer('pointermove',x+8,y+4);
    pointer('pointerup',x+8,y+4);
    check($('message').textContent.includes('Adjusted fret fingertip'),'Fingertip drag');
    $('undo').click();
  }
  $('name').value='Am';$('shape').value='x02210';$('addChord').click();
  check($('chord').textContent==='Am' && !$('diagram').hidden, 'Chord edit');
  $('down').click();$('undo').click();
  $('fps').value='6';$('run').click();$('run').click();
  await wait('cancel',()=>$('progress').hidden);
  check($('message').textContent.includes('canceled'),'Cancellation');
  $('run').click();await wait('analysis',()=>$('progress').hidden);
  const analysis=$('message').textContent;
  check(analysis.includes('samples contain hands'),analysis);
  $('player').click();check($('editing').hidden && $('chord').textContent==='Am','Persistent edit');
  let saved;
  HTMLAnchorElement.prototype.click=function(){saved=fetch(this.href).then(response=>response.json());};
  $('export').click();check(saved,'JSON export');
  const data=validate(await saved,video);
  check(data.frames.length>0 && sample(data,0).chord.name==='Am','Roundtrip');
  const seen=data.frames.filter(f=>f.pick||f.fret).length;
  return `PASS: import, transport, effects, edits, cancellation, JSON export, ${seen}/${data.frames.length} samples with hands, ${data.strums.length} estimated strums`;
}
