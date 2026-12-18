import {at, clamp, clock, nearest} from './tracks.js';

const get = id => document.getElementById(id);
const strings = 'EADGBe';

function diagram(chord) {
  const canvas = get('diagram'), ctx = canvas.getContext('2d');
  canvas.hidden = !chord?.frets;
  if (canvas.hidden) return;
  const {frets} = chord;
  const held = frets.filter(f => f > 0);
  const first = Math.max(1, Math.min(...held, Math.max(1, ...held) - 3));
  const columns = Math.max(4, Math.max(...held) - first + 1);
  const step = 450 / columns;
  ctx.clearRect(0,0,540,240);
  ctx.font = 'bold 22px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#abb5c7';
  for (let i = 0; i <= columns; i++) {
    const x = 62 + step * i;
    ctx.fillRect(x, 18, !i && first === 1 ? 7 : 2, 172);
    if (i < columns && (columns <= 15 || i % 3 === 0)) ctx.fillText(first + i, x + step/2, 219);
  }
  frets.forEach((f, i) => {
    const y = 188 - i * 34;
    ctx.fillStyle = '#bac4d1';
    ctx.fillText(strings[i], 12, y);
    ctx.fillRect(62, y, 450, 3.8 - i * 0.48);
    ctx.fillStyle = f < 0 ? '#ffae72' : '#8af3d1';
    if (f < 1) return ctx.fillText(f === 0 ? '○' : '×', 42, y);
    ctx.beginPath();
    ctx.arc(62 + step * (f - first + 0.5), y, Math.min(14,step * 0.44), 0, Math.PI * 2);
    ctx.fill();
  });
}

function lens(video, overlay, frame, mode) {
  const view = get('lens').getContext('2d');
  const role = get('hand').value, hand = frame[role];
  if (!hand) {
    view.fillStyle = '#0b0e17';
    view.fillRect(0,0,640,360);
    view.font = '28px system-ui';
    view.fillStyle = '#c3cada';
    view.textAlign = 'center';
    view.fillText('No hand tracked here',320,189);
    return;
  }
  const pts = (role === 'pick' ? [4,5,8] : [8,12,16,20]).map(i => hand.xy[i]);
  const mid = k => pts.reduce((s,p) => s + p[k],0) / pts.length;
  const w = Math.min(video.videoWidth, video.videoHeight*16/9) * 0.39, h = w*9/16;
  const x = clamp(mid(0)-w/2, 0, video.videoWidth-w), y = clamp(mid(1)-h/2, 0, video.videoHeight-h);
  view.drawImage(video, x,y,w,h,0,0,640,360);
  if (mode === 'guide') view.drawImage(overlay, x,y,w,h,0,0,640,360);
}

export function timeline(data, seek) {
  const duration = data.source.duration;
  get('seek').max = duration;
  get('bars').replaceChildren();
  data.chords.forEach((chord,i) => {
    const btn = document.createElement('button');
    const end = data.chords[i+1]?.t ?? duration;
    btn.textContent = chord.name;
    btn.title = `${chord.name} · ${clock(chord.t)}`;
    btn.style.left = `${100 * chord.t/duration}%`;
    btn.style.width = `${100 * (end-chord.t)/duration}%`;
    btn.onclick = () => seek(chord.t);
    get('bars').append(btn);
  });
  get('ticks').onclick = e => {
    const t = e.offsetX/get('ticks').clientWidth*duration;
    const closest = data.strums[nearest(data.strums,t)];
    seek(closest && Math.abs(closest.t-t) < duration*10/get('ticks').clientWidth ? closest.t : t);
  };
  const ctx = get('ticks').getContext('2d');
  ctx.clearRect(0,0,1500,25);
  for (const {t,dir} of data.strums) {
    ctx.fillStyle = dir === 'up' ? '#ffae72' : '#8af3d1';
    ctx.fillRect(t/duration*1498, 3, 3, dir === 'up' ? 10 : 19);
  }
  get('summary').textContent = `${data.frames.length} samples  ·  ${data.chords.length} chords  ·  ${data.strums.length} strums`;
  get('backChord').disabled = get('forwardChord').disabled = !data.chords.length;
  let active = -2;
  return (t, state, mode) => {
    const i = at(data.chords, t);
    if (i !== active) {
      get('bars').children[active]?.removeAttribute('aria-current');
      get('bars').children[i]?.setAttribute('aria-current','true');
      get('chord').textContent = state.chord?.name ?? '—';
      diagram(state.chord);
      active = i;
    }
    get('seek').value = t;
    get('time').textContent = `${clock(t)} / ${clock(duration)}`;
    get('cursor').style.left = `min(calc(100% - 2px), ${100*t/duration}%)`;
    const last = state.strum;
    get('direction').textContent = last && t-last.t < .22 ? (last.dir === 'down' ? '↓ Down' : '↑ Up') : '';
    const stroke = data.strums[nearest(data.strums,t)];
    get('closest').textContent = stroke ? `Nearest: ${stroke.dir} at ${clock(stroke.t)}` : 'No strums';
    get('removeStroke').disabled = !stroke;
    get('removeChord').disabled = i < 0;
    lens(get('video'), get('overlay'), state.frame, mode);
  };
}
