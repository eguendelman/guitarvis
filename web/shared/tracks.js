// Times are seconds on the original video clock. Points are source pixels, never CSS pixels.
export const FORMAT = 'guitarvis/1';
export const tips = [4, 8, 12, 16, 20];
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const roundTime = t => Math.round(t * 1e6) / 1e6;
export const clock = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export function blank(video, title) {
  return {
    schema: FORMAT, title,
    source: { width: video.videoWidth, height: video.videoHeight, duration: video.duration, fps: 30 },
    frames: [], chords: [], strums: [],
  };
}

export function at(list, t) {
  let a = 0, b = list.length;
  while (a < b) {
    const pivot = (a + b) >>> 1;
    if (list[pivot].t <= t + 0.00001) a = pivot + 1;
    else b = pivot;
  }
  return a - 1;
}

export function nearest(list, t) {
  if (!list.length) return -1;
  const i = at(list, t);
  if (i < 0) return 0;
  return i + 1 < list.length && list[i + 1].t - t < t - list[i].t ? i + 1 : i;
}

function convertTake(input) {
  const {source, sections, frames} = input;
  const time = f => f.seconds ?? f.pts * Number(source.time_base.split('/')[0]) / Number(source.time_base.split('/')[1]);
  const hand = h => h?.xy ? {xy: h.xy, outline: h.outline_xy ?? []} : null;
  const [num, den = 1] = String(source.fps).split('/').map(Number);
  return {
    schema: FORMAT,
    source: {width: source.width, height: source.height, fps: num / den, duration: time(frames.at(-1)) + den / num},
    frames: frames.map(f => ({t: time(f), pick: hand(f.pick), fret: hand(f.fret), targets: f.targets_xy ?? []})),
    chords: sections.map(s => {
      const frets = Array(6).fill(-1);
      for (const [string, fret] of s.string_fret) frets[string] = fret;
      return {t: time(frames[s.start]), name: s.chord, frets};
    }),
    strums: frames.filter(f => f.strum).map(f => ({t: time(f), dir: f.strum})),
  };
}

const finite = Number.isFinite;
const point = p => Array.isArray(p) && p.length === 2 && p.every(finite);
const points = p => Array.isArray(p) && p.every(point);
const neck = n => n && point(n.nut) && point(n.twelfth) && Math.hypot(n.nut[0] - n.twelfth[0], n.nut[1] - n.twelfth[1]) > 0;
const hand = h => h === null || (points(h?.xy) && h.xy.length === 21 &&
  (h.outline === undefined || (Array.isArray(h.outline) && h.outline.every(p => points(p) && p.length >= 3))));
const fingering = v => Array.isArray(v) && v.length === 6 && v.every(f => Number.isInteger(f) && f >= -1 && f <= 36);

export function validate(input, video) {
  const data = input?.schema === 'guitar-tracks/1' ? convertTake(input) : input;
  if (data?.schema !== FORMAT) throw Error('Choose a guitarvis/1 or guitar-tracks/1 annotation file.');
  const s = data.source;
  if (!s || ![s.width, s.height].every(n => Number.isInteger(n) && n > 0) ||
      ![s.fps, s.duration].every(n => finite(n) && n > 0) ||
      (data.title !== undefined && typeof data.title !== 'string') || (data.neck !== undefined && !neck(data.neck))) {
    throw Error('Invalid source dimensions, timing, title or neck calibration.');
  }
  if (video && (s.width !== video.videoWidth || s.height !== video.videoHeight || Math.abs(s.duration - video.duration) > Math.max(0.15, 1 / s.fps))) {
    throw Error('This annotation file does not match the video dimensions or duration.');
  }
  const checks = {
    frames: f => hand(f.pick) && hand(f.fret) && (f.targets === undefined || points(f.targets)) && (f.neck === undefined || neck(f.neck)),
    chords: c => typeof c.name === 'string' && c.name.trim() && (c.frets === undefined || fingering(c.frets)),
    strums: s => s.dir === 'up' || s.dir === 'down',
  };
  for (const [key, check] of Object.entries(checks)) {
    if (!Array.isArray(data[key])) throw Error(`Missing ${key} array.`);
    let previous = -1;
    for (const [i, value] of data[key].entries()) {
      if (!finite(value?.t) || value.t < 0 || value.t > s.duration + 0.001 || value.t <= previous || !check(value)) {
        throw Error(`Invalid ${key}[${i}]. Check values and increasing timestamps.`);
      }
      previous = value.t;
    }
  }
  return data;
}

export function fretList(string) {
  const raw = string.trim().toLowerCase();
  if (!raw) return undefined;
  const frets = (/^[0-9x]{6}$/.test(raw) ? [...raw] : raw.split(/[ ,]+/)).map(f => f === 'x' ? -1 : /^\d{1,2}$/.test(f) ? Number(f) : NaN);
  if (!fingering(frets)) throw Error('Enter six frets from low E to high e, for example x 0 2 2 1 0.');
  return frets;
}

// Approximate string lanes on a stationary, nearly front-facing fretboard.
function projectedTargets(axis, chord) {
  if (!axis || !chord?.frets) return [];
  const [x, y] = axis.nut, dx = axis.twelfth[0] - x, dy = axis.twelfth[1] - y;
  const result = [];
  chord.frets.forEach((fret, i) => {
    if (fret <= 0) return;
    const u = 2 * (1 - 2 ** (-(fret - 0.35) / 12));
    const v = Math.sign(dx || 1) * (i - 2.5) * 0.025;
    result.push([x + u * dx - v * dy, y + u * dy + v * dx]);
  });
  return result;
}

export function sample(data, t) {
  const i = at(data.frames, t), chord = data.chords[at(data.chords, t)] ?? null;
  const strum = data.strums[at(data.strums, t)] ?? null;
  const raw = data.frames[i];
  const recent = raw && t - raw.t <= Math.max(0.16, 2 / data.source.fps);
  const frame = recent ? {...raw} : {t, pick: null, fret: null};
  frame.neck ??= data.neck;
  frame.targets ??= projectedTargets(frame.neck, chord);
  const history = recent ? data.frames.slice(Math.max(i - 7, 0), i).filter(f => t - f.t <= 0.45) : [];
  return {time: t, frame, chord, strum, history, mirror: false};
}
