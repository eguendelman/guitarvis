import {layout} from './layout.js';
import {createEffects} from './effects.js';
import {setupEditor} from './editor.js';
import {timeline} from './score.js';
import {sample, at, blank, validate, clamp} from './tracks.js';

document.body.innerHTML = layout;
const $ = id => document.getElementById(id);
const video = $('video'), overlay = $('overlay'), picker = $('files');
const effects = createEffects(overlay);
let data, file, videoUrl, drawScore, dirty = false, loading = false;
let mode = 'guide', editing = false, shown = 0, frameToken = null;

function note(text, error = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error',error);
}
function render(t) {
  if (!data || video.readyState < 2 || loading) return;
  shown = clamp(t,0,data.source.duration);
  const state = sample(data,shown);
  effects.draw({video,mode,...state});
  drawScore(shown,state,mode);
  editor.paint(shown);
}
function redraw() {render(video.paused ? video.currentTime : shown);}
function setMode(next) {
  mode = next;
  for (const btn of document.querySelectorAll('[data-mode]')) btn.setAttribute('aria-pressed',btn.dataset.mode === mode);
  redraw();
}
function setData(next, changed = true) {
  data = next;
  dirty = changed;
  $('title').textContent = data.title || file.name;
  drawScore = timeline(data, seek);
  redraw();
}
function seek(t) {
  if (!data) return;
  video.currentTime = clamp(t,0,video.duration);
  $('seek').value = video.currentTime;
}
async function toggle() {
  if (!data || editor.busy || loading) return;
  if (!video.paused) return video.pause();
  editor.stop();
  try {await video.play();} catch (e) {if (e.name !== 'AbortError') note(e.message,true);}
}
const editor = setupEditor({
  get data() {return data;}, get file() {return file;},
  mode:setMode, set:setData, redraw, note, toggle,
});

function workspace(edit, push = false) {
  editing = edit;
  if (!editing) editor.stop();
  if (push) history.pushState(null,'',edit ? '../editor/' : '../player/');
  for (const id of ['player','editor']) {
    if (id === (edit ? 'editor' : 'player')) $(id).setAttribute('aria-current','page');
    else $(id).removeAttribute('aria-current');
  }
  $('editing').hidden = $('analysis').hidden = !edit;
  $('editTake').textContent = edit ? 'Preview in player →' : 'Edit annotations →';
  $('section').textContent = edit ? 'Annotation editor' : 'Interactive player';
  document.title = `Guitarvis · ${$('section').textContent}`;
  $('heading').textContent = edit ? 'Map your performance.' : 'Replay your take.';
  $('instruction').textContent = edit ? 'Analyze a recording on this device, adjust the hand and strum tracks, then label your chords.' : 'Bring a recording and its tracks to life. Switch between the untouched footage, a chord guide and animated comic ink.';
}
function route() {workspace(/\/editor\/(index\.html)?$/.test(location.pathname));}
for (const id of ['player','editor']) $(id).onclick = e => {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if (editing !== (id==='editor')) workspace(!editing,true);
};
$('editTake').onclick = () => workspace(!editing,true);
window.addEventListener('popstate',route);
window.addEventListener('beforeunload',e => {
  if (dirty || editor.busy) {e.preventDefault();e.returnValue='';}
});
window.addEventListener('pagehide', e => {
  if (!e.persisted) { if (videoUrl) URL.revokeObjectURL(videoUrl); effects.destroy(); }
});

function loadMetadata(element, url) {
  return new Promise((resolve,reject) => {
    const finish = (error) => {
      clearTimeout(timeout);
      element.onloadedmetadata = element.ondurationchange = element.onerror = null;
      if (error) reject(Error(error)); else resolve();
    };
    const timeout = setTimeout(() => finish('Cannot determine duration. Try an MP4 with H.264 video.'),15000);
    element.onerror = () => finish('Cannot open that video. Try an MP4 with H.264 video or a WebM file.');
    element.ondurationchange = element.onloadedmetadata = () => {
      if (!element.videoWidth) return;
      if (Number.isFinite(element.duration) && element.duration > 0) finish();
      else if (element.duration === Infinity) element.currentTime = 1e9;
    };
    element.preload = 'metadata';
    element.src = url;
  });
}
async function load(files) {
  if (loading || editor.busy || !files.length) return;
  const json = files.filter(f => /\.json$/i.test(f.name));
  const media = files.filter(f => !json.includes(f) && (f.type.startsWith('video/') || /\.(mov|m4v|webm|mp4)$/i.test(f.name)));
  if (json.length>1 || media.length>1 || json.length + media.length !== files.length) return note('Select one video and optionally one JSON annotation file.',true);
  if (!media.length && !file) return note('Choose a video together with your JSON, or load the video first.',true);
  if (dirty && !confirm('Replace the current annotations? Download your edits first if you need to keep them.')) return;
  loading = true;
  video.pause();
  let url;
  const probe = document.createElement('video');
  try {
    const movie = media[0] ?? file;
    if (media.length) {
      url = URL.createObjectURL(movie);
      await loadMetadata(probe,url);
    }
    const source = media.length ? probe : video;
    const next = json.length ? validate(JSON.parse(await json[0].text()),source) : blank(source,movie.name.replace(/\.[^.]+$/,''));
    if (media.length) {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      file = movie;
      videoUrl = url;
      url = null;
      video.src = videoUrl;
      for (const layer of [overlay,$('handles')]) {
        layer.width = source.videoWidth;
        layer.height = source.videoHeight;
      }
      video.playbackRate = Number($('rate').value);
      shown = 0;
    }
    $('welcome').hidden = true;
    $('workspace').hidden = false;
    setData(next,false);
    editor.reset();
    aspect();
    setMode(json.length ? 'comic' : 'original');
    note(json.length ? 'Tracks loaded. Click a chord or a strum tick to jump.' : 'Video ready. Open a JSON file or use the editor to find hands and strums.');
  } catch (e) {
    note(e.message,true);
  } finally {
    probe.removeAttribute('src');probe.load();
    if (url) URL.revokeObjectURL(url);
    loading = false;
    redraw();
  }
}
$('open').onclick = $('drop').onclick = () => picker.click();
picker.onchange = () => {load([...picker.files]);picker.value = '';};
window.ondragover = e => {e.preventDefault();document.body.classList.add('over');};
window.ondragleave = e => {if (!e.relatedTarget) document.body.classList.remove('over');};
window.ondrop = e => {e.preventDefault();document.body.classList.remove('over');load([...e.dataTransfer.files]);};
$('export').onclick = () => {
  try {
    validate(data,video);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
    link.download = file.name.replace(/\.[^.]+$/,'') + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),30000);
    dirty = false;
    note(`Requested download of ${link.download}. Keep this file with the video.`);
  } catch (e) {note(e.message,true);}
};

function aspect() {
  if (!data) return;
  const {width,height} = data.source, ratio = width / height;
  $('stage').style.aspectRatio = `${width}/${height}`;
  $('stage').style.maxWidth = `min(100%, ${Math.max(180,innerHeight - (document.fullscreenElement ? 190 : 275))*ratio}px)`;
}
window.addEventListener('resize',aspect);
document.addEventListener('fullscreenchange',aspect);
$('full').hidden = !document.fullscreenEnabled;
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : $('deck').requestFullscreen();
$('modes').onclick = e => { if (e.target.dataset.mode) setMode(e.target.dataset.mode); };
$('hand').onchange = redraw;
$('play').onclick = toggle;
$('loop').onclick = () => {video.loop=!video.loop;$('loop').setAttribute('aria-pressed',video.loop);};
$('mute').onclick = () => {video.muted=!video.muted;$('mute').textContent=video.muted?'Unmute':'Mute';};
$('rate').onchange = () => {video.playbackRate=Number($('rate').value);};
$('seek').oninput = () => seek(Number($('seek').value));
function step(dir) {
  video.pause();
  const {frames,source} = data;
  const i = at(frames,video.currentTime + dir*.0002);
  const target = frames[dir > 0 ? i + 1 : i]?.t;
  seek(target ?? video.currentTime + dir / source.fps);
}
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
function jump(dir) {
  const n = data.chords.length;
  if (!n) return;
  const i = at(data.chords,video.currentTime);
  seek(data.chords[(i < 0 ? (dir<0 ? n-1 : 0) : (i+dir+n)%n)].t);
}
$('backChord').onclick = () => jump(-1);
$('forwardChord').onclick = () => jump(1);
window.addEventListener('keydown',e => {
  if (!data || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') {e.preventDefault();toggle();}
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {e.preventDefault();step(e.key==='ArrowRight'?1:-1);}
});
function pump() {
  if (video.paused || frameToken !== null) return;
  const next = (_, info) => {
    frameToken = null;
    if (!video.seeking && !video.paused) render(info?.mediaTime ?? video.currentTime);
    pump();
  };
  frameToken = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(next) : requestAnimationFrame(next);
}
video.onplay = () => {$('play').textContent='Pause';pump();};
video.onpause = () => {
  if (frameToken !== null) {
    if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameToken);
    else cancelAnimationFrame(frameToken);
    frameToken = null;
  }
  $('play').textContent='Play';redraw();
};
video.onseeked = video.onloadeddata = video.onended = () => render(video.currentTime);
video.onerror = () => note('Video decode failed. Try H.264/AAC MP4.',true);
route();
