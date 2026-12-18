import { Stroke } from '../signal.js';

// A seek, a worker request and an audio decode must all be interruptible. Use
// short-lived listeners: there can be thousands of seeks on the same element.
async function waitFor(label, signal, start) {
  signal?.throwIfAborted();
  const scope = new AbortController();
  const options = { signal: scope.signal };
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), options);
      timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 30000);
      start(resolve, reject, options);
    });
  } finally {
    clearTimeout(timer);
    scope.abort();
  }
}

function readVideo(video, event, start, signal) {
  return waitFor(`video ${event}`, signal, (resolve, reject, options) => {
    const fail = () => reject(new Error(
      video.error?.message || 'Cannot decode this video. Try a browser-supported format.',
    ));
    if (video.error) return fail();
    video.addEventListener('error', fail, options);
    video.addEventListener(event, resolve, options);
    start();
  });
}

async function request(worker, message, signal) {
  try {
    return await waitFor('hand tracking', signal, (resolve, reject, options) => {
      const fail = (e) => reject(new Error(e.message || 'Hand tracking worker failed.'));
      worker.addEventListener('error', fail, options);
      worker.addEventListener('messageerror', fail, options);
      worker.addEventListener('message', ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else resolve(data.hands);
      }, options);
      worker.postMessage(message, message.frame ? [message.frame] : []);
    });
  } finally {
    // The worker closes transferred frames. Also cover a failed transfer.
    message.frame?.close();
  }
}

// Cheap offline attack detector: positive changes in 10 ms RMS energy and
// first-difference energy (emphasizes pick transients), vs. a local noise floor.
function attacks(buffer) {
  const samples = buffer.getChannelData(0);
  const hop = Math.round(buffer.sampleRate / 100);
  let level = 0, bright = 0, floor = 0, last = -Infinity;
  const hits = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let energy = 0, high = 0;
    for (let j = i; j < i + hop; j++) {
      const x = samples[j];
      energy += x * x;
      high += (x - (samples[j - 1] || 0)) ** 2;
    }
    const next = Math.sqrt(energy / hop);
    const treble = Math.sqrt(high / hop);
    const rise = Math.max(0, next - level) + 2 * Math.max(0, treble - bright);
    const t = (i + hop / 2) / buffer.sampleRate;
    if (i && t - last >= 0.09 && rise > Math.max(0.002, 3 * floor, 0.23 * (next + 2 * treble))) {
      hits.push(t);
      last = t;
    }
    level = next;
    bright = treble;
    floor += 0.08 * (rise - floor);
  }
  return hits;
}

async function readAttacks(file, duration, signal) {
  // decodeAudioData needs the entire container in memory. Keep large inputs
  // video-only, as well as silent clips and unsupported audio codecs.
  if (file.size > 256 * 1024 * 1024 || duration > 1200) return [];
  const reader = new FileReader();
  try {
    const context = new OfflineAudioContext(1, 1, 16000);
    await waitFor('audio read', signal, (resolve, reject, options) => {
      reader.addEventListener('load', resolve, options);
      reader.addEventListener('error', () => reject(reader.error), options);
      reader.readAsArrayBuffer(file);
    });
    const buffer = await waitFor('audio decode', signal, (resolve, reject) => {
      context.decodeAudioData(reader.result).then(resolve, reject);
    });
    return attacks(buffer);
  } catch {
    signal?.throwIfAborted();
    return [];
  } finally {
    if (reader.readyState === FileReader.LOADING) reader.abort();
  }
}

function hand(landmarks, width, height) {
  if (landmarks.length !== 21 || !landmarks.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))
    return null;
  const xy = landmarks.map(({ x, y }) => [
    Math.round(x * width * 10) / 10,
    Math.round(y * height * 10) / 10,
  ]);
  // Palm center is less sensitive to finger motion than a bounding box.
  const center = [0, 1].map(k => (xy[0][k] + xy[5][k] + xy[9][k] + xy[13][k] + xy[17][k]) / 5);
  const size = Math.max(distance(xy[0], xy[9]), distance(xy[5], xy[17]), width * 0.035);
  return { xy, center, size };
}

function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// Side refers to the source image, not MediaPipe handedness. When only one
// hand is visible, prefer recent palm positions over the screen midpoint. A
// first clear pair also tells us which hand was visible at the start of a clip.
function assignRoles(samples, width, pickingSide, axis) {
  const side = pickingSide === 'left' ? 1 : -1;
  for (const { hands } of samples)
    hands.sort((a, b) => side * (a.center[0] - b.center[0]));
  const firstPair = samples.find(s => s.hands.length === 2);
  let pick = firstPair && { ...firstPair.hands[0], t: firstPair.t };
  let fret = firstPair && { ...firstPair.hands[1], t: firstPair.t };

  return samples.map(({ t, hands }) => {
    let [a, b] = hands;
    // A clearly separated pair anchors the roles, even after a camera cut.
    // For ambiguous detections, reward a nearby match rather than penalizing
    // distance: an unobserved role must not beat a moving hand by default.
    if (a && (!b || Math.abs(a.center[0] - b.center[0]) < 0.12 * width)) {
      function cost(h, prev, role) {
        const x = side * (h.center[0] / width - 0.5);
        const prior = axis && side * axis.dx < 0
          ? Math.max(-0.5, Math.min(0.5, (1.15 - axis.along(h.center)) / 2))
          : x;
        if (!prev) return role * prior;
        const weight = Math.max(0, 1 - Math.abs(t - prev.t) / 1.5);
        const radius = Math.max(0.15 * width, 2 * prev.size);
        const nearby = Math.max(0, 1 - distance(h.center, prev.center) / radius);
        return role * prior * (1 - 0.8 * weight) - 0.65 * weight * nearby;
      }
      const normal = cost(a, pick, 1) + (b ? cost(b, fret, -1) : 0);
      const swapped = cost(a, fret, -1) + (b ? cost(b, pick, 1) : 0);
      if (swapped < normal) [a, b] = [b, a];
    }
    if (a) pick = { ...a, t };
    if (b) fret = { ...b, t };
    return { t, pick: a || null, fret: b || null };
  });
}

function neckAxis({ nut, twelfth }) {
  const valid = p => p.length === 2 && p.every(Number.isFinite);
  const dx = twelfth[0] - nut[0], dy = twelfth[1] - nut[1];
  const length = Math.hypot(dx, dy);
  if (!valid(nut) || !valid(twelfth) || !length || !Number.isFinite(length))
    throw new RangeError('Invalid neck calibration.');
  return {
    dx,
    along: ([x, y]) => ((x - nut[0]) * dx + (y - nut[1]) * dy) / (length * length),
    // Positive is down in the image regardless of which end is the nut.
    across: (x, y) => (y * dx - x * dy) * (dx < 0 ? -1 : 1) / length,
  };
}

function findStrums(frames, hits, axis) {
  const stroke = new Stroke();
  const strums = [];
  let last = -Infinity, previous, i = 0;
  for (const { t, pick } of frames) {
    if (!pick) continue;
    const { xy, size } = pick;
    const x = (xy[4][0] + xy[8][0] + xy[5][0]) / 3;
    const y = (xy[4][1] + xy[8][1] + xy[5][1]) / 3;
    const v = axis ? axis.across(x, y) : y;
    // Offline we can look ahead to either side of this motion interval.
    const mid = previous == null ? t : (t + previous) / 2;
    previous = t;
    while (i < hits.length && hits[i] < mid - 0.085) i++;
    if (i + 1 < hits.length && Math.abs(hits[i + 1] - mid) < Math.abs(hits[i] - mid)) i++;
    const match = i < hits.length && Math.abs(hits[i] - mid) <= 0.085;
    const motion = stroke.update({ x, y, size, v }, t * 1000, match);
    if (!motion) continue;
    const time = match ? hits[i++] : mid;
    if (time - last < 0.09) continue;
    strums.push({ t: time, dir: motion.dir > 0 ? 'down' : 'up' });
    last = time;
  }
  return strums;
}

/** Analyze a local File without playing it. All coordinates are source pixels. */
export async function analyze(file, {
  pickingSide = 'left', fps = 12, neck = null, audio = true, signal, onProgress,
} = {}) {
  signal?.throwIfAborted();
  if (!['left', 'right'].includes(pickingSide)) throw new RangeError('Invalid picking side.');
  if (!Number.isFinite(fps) || fps <= 0 || fps > 1000) throw new RangeError('Invalid sampling rate.');
  const calibration = neck && { nut: [...neck.nut], twelfth: [...neck.twelfth] };
  const axis = calibration && neckAxis(calibration);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(file);
  let worker, canvas;
  try {
    onProgress?.(0);
    await readVideo(video, 'loadeddata', () => { video.src = url; }, signal);
    const seek = t => readVideo(video, 'seeked', () => { video.currentTime = t; }, signal);
    // Some MediaRecorder WebMs have no duration header until the first end seek.
    if (video.duration === Infinity) {
      await seek(1e9);
      await seek(0);
    }
    const { videoWidth: width, videoHeight: height, duration } = video;
    if (!width || !height || !Number.isFinite(duration) || duration <= 0)
      throw new Error('Expected a video with a finite, positive duration.');
    const hits = audio ? await readAttacks(file, duration, signal) : [];
    worker = new Worker(new URL('../tracker.js', import.meta.url));
    await request(worker, { init: true }, signal);
    const scale = Math.min(1, 1280 / Math.max(width, height));
    canvas = new OffscreenCanvas(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
    );
    const ctx = canvas.getContext('2d', { alpha: false });
    const count = Math.ceil(duration * fps);
    const samples = [];
    // Paused, exact seeks with one request in flight. Don't gate on animation
    // callbacks: duplicate presentation frames may not produce a callback.
    for (let index = 0; index < count; index++) {
      const t = index / fps;
      if (index) await seek(t);
      signal?.throwIfAborted();
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = canvas.transferToImageBitmap();
      const landmarks = await request(worker, { frame, time: t * 1000 }, signal);
      const hands = landmarks.map(points => hand(points, width, height)).filter(Boolean);
      samples.push({ t, hands });
      onProgress?.((index + 1) / (count + 1));
    }
    signal?.throwIfAborted();
    const frames = assignRoles(samples, width, pickingSide, axis);
    const strums = findStrums(frames, hits.filter(t => t < duration), axis);
    for (const frame of frames) {
      if (frame.pick) frame.pick = { xy: frame.pick.xy };
      if (frame.fret) frame.fret = { xy: frame.fret.xy };
    }
    onProgress?.(1);
    return {
      schema: 'guitarvis/1', source: { width, height, duration, fps },
      frames, chords: [], strums, ...(calibration && { neck: calibration }),
    };
  } finally {
    worker?.terminate();
    if (canvas) canvas.width = canvas.height = 0;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
