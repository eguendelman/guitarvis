import {at, nearest, tips, roundTime, fretList, clamp, validate, clock} from './tracks.js';
import {analyze} from './analyze.js';

const $ = id => document.getElementById(id);
const help = () => $('help');

export function setupEditor(api) {
  const vid = $('video'), handles = $('handles'), ctx = handles.getContext('2d');
  const initialHelp = help().textContent;
  let action = '', nut = null, moving = null, job = null, undo = [];

  function editMode(next = '') {
    action = next;
    nut = moving = null;
    handles.classList.toggle('edit', !!next);
    $('calibrate').textContent = next === 'neck' ? 'Cancel marking' : 'Mark neck';
    $('drag').setAttribute('aria-pressed', next === 'tip');
    help().textContent = next === 'tip' ? 'Drag any highlighted fingertip. Step with ← or → to adjust another sample.' :
      next === 'neck' ? 'Click the nut at the center of the neck.' : initialHelp;
    if (next) vid.pause();
    api.redraw();
  }

  function remember() {
    undo.push(api.data);
    if (undo.length > 40) undo.shift();
    $('undo').disabled = false;
  }
  function change(patch, message) {
    remember();
    api.set({...api.data,...patch});
    api.note(message);
  }
  $('undo').onclick = () => {
    if (!undo.length) return;
    editMode();
    api.set(undo.pop());
    $('undo').disabled = !undo.length;
    api.note('Undid last edit.');
  };

  function put(key, fields) {
    vid.pause();
    const t = Math.min(api.data.source.duration, roundTime(vid.currentTime));
    const list = api.data[key].filter(c => Math.abs(c.t - t) > 0.001);
    const index = at(list,t) + 1;
    list.splice(index,0,{t,...fields});
    return { [key]: list };
  }
  // Fixed targets belong to the old chord. Other sections can retain their measured targets.
  function withTargetsReset(patch, from, end) {
    patch.frames = api.data.frames.map(f => {
      if (f.t < from - 0.00001 || f.t >= end || !f.targets) return f;
      const {targets, ...rest} = f;
      return rest;
    });
    return patch;
  }
  $('addChord').onclick = () => {
    const name = $('name').value.trim();
    if (!name) return $('name').focus();
    try {
      const frets = fretList($('shape').value);
      const patch = put('chords', frets ? {name,frets} : {name});
      const idx = at(patch.chords,vid.currentTime);
      const prev = api.data.chords[at(api.data.chords,vid.currentTime)];
      if (JSON.stringify(prev?.frets) !== JSON.stringify(frets)) {
        withTargetsReset(patch,patch.chords[idx].t,patch.chords[idx+1]?.t ?? Infinity);
      }
      change(patch,`Set ${name} at ${clock(vid.currentTime)}.`);
      $('name').value = $('shape').value = '';
    } catch (e) { api.note(e.message,true); }
  };
  $('removeChord').onclick = () => {
    vid.pause();
    const chords = api.data.chords.slice(), i = at(chords,vid.currentTime);
    if (i < 0) return;
    const [c] = chords.splice(i,1);
    change(withTargetsReset({chords}, c.t, chords[i]?.t ?? Infinity), `Deleted ${c.name}.`);
  };
  for (const dir of ['up','down']) $(dir).onclick = () => change(put('strums',{dir}), `Set ${dir}stroke at ${clock(vid.currentTime)}.`);
  $('removeStroke').onclick = () => {
    vid.pause();
    const strums = api.data.strums.slice();
    if (!strums.length) return;
    const [cue] = strums.splice(nearest(strums,vid.currentTime),1);
    change({strums},`Deleted ${cue.dir}stroke at ${clock(cue.t)}.`);
  };
  $('swap').onclick = () => {
    vid.pause();
    change({frames:api.data.frames.map(f => ({...f, pick:f.fret, fret:f.pick}))},'Swapped hands. Strum times are unchanged.');
  };
  $('calibrate').onclick = () => editMode(action === 'neck' ? '' : 'neck');
  $('drag').onclick = () => {
    if (!api.data.frames.length) return api.note('Analyze a recording or load tracks first.',true);
    editMode(action === 'tip' ? '' : 'tip');
  };
  const radius = () => handles.width / Math.max(1, handles.clientWidth) * 8;
  function point(e) {
    const rect = handles.getBoundingClientRect();
    return [clamp((e.clientX - rect.left)/rect.width,0,1)*handles.width,
      clamp((e.clientY - rect.top)/rect.height,0,1)*handles.height].map(x => Math.round(x*10)/10);
  }
  function eachTip(t, fn) {
    const index = at(api.data.frames, t);
    const frame = api.data.frames[index];
    if (!frame || t - frame.t > Math.max(0.16,2/api.data.source.fps)) return;
    for (const role of ['pick','fret']) {
      if (!frame[role]) continue;
      for (const id of tips) fn(frame[role].xy[id],{role,id,index});
    }
  }
  function ring([x,y],color) {
    ctx.beginPath();
    ctx.arc(x,y,radius(),0,Math.PI*2);
    ctx.strokeStyle = '#16111f';ctx.lineWidth = radius() * .65;ctx.stroke();
    ctx.strokeStyle = color;ctx.lineWidth = radius() * .35;ctx.stroke();
  }
  function paint(t) {
    ctx.clearRect(0,0,handles.width,handles.height);
    if (nut) ring(nut,'white');
    if (action !== 'tip') return;
    eachTip(t,(p,{id,role}) => {
      if (moving && moving.id === id && moving.role === role) p = moving.point;
      ring(p,role === 'pick' ? '#8af3d1' : '#ffb17c');
    });
  }
  let pointerWasEditing = false;
  handles.onpointerdown = e => {
    // Finishing calibration switches modes before the browser dispatches click.
    pointerWasEditing = Boolean(action);
    if (!action || !e.isPrimary) return;
    vid.pause();
    const p = point(e);
    if (action === 'neck') {
      if (!nut) {
        nut = p;
        help().textContent = 'Now click the center of the 12th fret wire.';
        api.redraw();
      } else if (Math.hypot(nut[0]-p[0],nut[1]-p[1]) < handles.width * .07) {
        help().textContent = 'That is too close to the nut. Try the 12th fret again.';
      } else {
        const frames = api.data.frames.map(({neck,targets,...f}) => f);
        change({neck:{nut,twelfth:p},frames},'Stationary neck marked. Per-frame targets replaced by estimates from the chord frets.');
        editMode();
      }
      return;
    }
    let best = 2.5 * radius();
    eachTip(vid.currentTime,(xy,k) => {
      const distance = Math.hypot(p[0]-xy[0],p[1]-xy[1]);
      if (distance < best) { best=distance; moving={...k,point:xy}; }
    });
    if (moving) handles.setPointerCapture(e.pointerId);
  };
  handles.onpointermove = e => {
    if (!moving || !e.isPrimary) return;
    moving.point = point(e);
    paint(vid.currentTime);
  };
  handles.onpointercancel = () => { moving=null; api.redraw(); };
  handles.onpointerup = e => {
    if (!moving || !e.isPrimary) return;
    const {role,id,index} = moving;
    moving = null;
    const frames = api.data.frames.slice(), frame = frames[index];
    const xy = frame[role].xy.slice();
    xy[id] = point(e);
    frames[index] = {...frame,[role]:{...frame[role],xy}};
    change({frames},`Adjusted ${role} fingertip at ${clock(frame.t)}.`);
  };
  handles.onclick = () => {
    if (!action && !pointerWasEditing && !job) api.toggle();
    pointerWasEditing = false;
  };

  function busy(enabled) {
    for (const id of ['controls','open','export','side','fps','audio','play']) $(id).disabled=enabled;
    $('run').textContent = enabled ? 'Cancel analysis' : 'Find hands & strums';
    $('progress').hidden = !enabled;
  }
  $('run').onclick = async () => {
    if (job) return job.abort();
    if (!api.file) return;
    vid.pause(); editMode();
    job = new AbortController();
    busy(true);
    api.note('Analyzing this file locally…');
    try {
      const next = await analyze(api.file, {
        signal:job.signal, pickingSide:$('side').value, fps:Number($('fps').value),
        audio:$('audio').checked, neck:api.data.neck,
        onProgress:fraction => { $('progress').value=fraction; },
      });
      job.signal.throwIfAborted();
      next.title = api.data.title;
      next.chords = api.data.chords;
      validate(next,vid);
      const seen = next.frames.filter(frame => frame.pick || frame.fret).length;
      change(next,`${seen} of ${next.frames.length} samples contain hands. ${next.strums.length} estimated strums. Check timing and enter chords below.`);
      api.mode('guide');
    } catch (e) {
      api.note(job.signal.aborted ? 'Analysis canceled. Your previous tracks are unchanged.' : e.message, !job.signal.aborted);
    } finally { job=null;busy(false); }
  };
  return {paint, get busy(){return !!job;}, stop:()=>editMode(), reset(){undo=[];$('undo').disabled=true;editMode();}};
}
