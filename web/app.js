import { Attack, Fusion, Stroke, neck, shapeMatch } from './signal.js';
import { createEffects } from './shared/effects.js';

const $ = (id) => document.getElementById(id);
const video = document.querySelector('video');
const canvas = $('overlay'),
  ctx = canvas.getContext('2d');
const strings = $('strings').getContext('2d');
const mint = '#8ff6d1',
  peach = '#ffae72';
const fingers = [4, 8, 12, 16, 20];
let camera = null,
  mic = null,
  worker = null,
  stream = null,
  frameId;
let stroke = new Stroke(),
  fusion = new Fusion(),
  count = 0,
  burst = null,
  trail = [];
let picks = null,
  frets = null,
  measured = -Infinity,
  axis = null,
  marking = false,
  nut = null,
  pose = null;
const shapes = new Map();
let view = 'live', effects = null, tracked = null, chord = null;
const history = [];
const point = ({ x, y }) => [x, y];
const hand = (landmarks) => landmarks ? { xy: landmarks.map(point) } : null;
const views = document.querySelectorAll('[data-view]');
function selectView(next) {
  view = next;
  for (const button of views) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
  $('trails').disabled = view === 'original';
}
for (const button of views) {
  button.onclick = () => selectView(button.dataset.view);
}
const defaultGuide = $('guide').textContent;
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
function line(c, a, b, color, width = 2) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(a.x, a.y);
  c.lineTo(b.x, b.y);
  c.stroke();
}
function circle(p, r, color, solid = true) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  if (solid) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}
function idle() {
  canvas.width = 1280;
  canvas.height = 720;
  $('stage').style.aspectRatio = '16/9';
  const center = { x: 1010, y: 355 };
  for (let i = 0; i < 13; i++) {
    ctx.globalAlpha = 0.8 - i * 0.052;
    circle(center, 124 + i * i * 1.6, i % 3 ? mint : peach, false);
  }
  ctx.globalAlpha = 1;
  circle(center, 118, '#0c1220');
  for (let i = 0; i < 6; i++) {
    const y = 295 + 24 * i;
    line(
      ctx,
      { x: 783, y: y + 110 },
      { x: 1290, y: y - 134 },
      i < 3 ? peach : mint,
      5 - i * 0.6,
    );
  }
  drawStrings(Infinity);
}
function drawStrings(age) {
  strings.clearRect(0, 0, 600, 112);
  const amplitude =
    age < 780 ? 13 * Math.exp(-age / 240) * Math.sin(age * 0.052) : 0;
  for (let i = 0; i < 6; i++) {
    const y = 10 + i * 18;
    strings.beginPath();
    strings.moveTo(0, y);
    const k = amplitude * Math.cos(i * 0.75);
    strings.bezierCurveTo(180, y + 3 * k, 420, y - k, 600, y);
    strings.strokeStyle = i < 3 ? peach : mint;
    strings.lineWidth = 4 - i * 0.5;
    strings.stroke();
  }
}
function drawHand(hand, color) {
  if (!hand) return;
  const scale = canvas.width / 960;
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.74;
  for (const end of fingers) {
    for (let j = end - 2; j <= end; j++)
      line(ctx, hand[j - 1], hand[j], color, 2 * scale);
    const start = end - 3;
    line(
      ctx,
      hand[start === 1 || start === 5 ? 0 : start - 4],
      hand[start],
      color,
      2 * scale,
    );
  }
  line(ctx, hand[17], hand[0], color, 2 * scale);
  ctx.globalAlpha = 1;
  for (const index of fingers) {
    circle(hand[index], 6 * scale, '#101720');
    circle(hand[index], 4 * scale, color);
  }
}
function drawBurst(now) {
  if (!burst) return;
  const age = Math.max(0, now - burst.time);
  drawStrings(age);
  if (age > 800) {
    burst = null;
    $('hit').textContent = 'Ready';
    return;
  }
  if (view !== 'live') return; // Keep the sidebar animation in every mode.
  const { p, dir, match, speed } = burst;
  const u = 1 - Math.exp(-age / 180),
    radius = p.size * (1.5 + Math.min(speed * 0.1, 1.5));
  ctx.save();
  ctx.globalAlpha = (1 - age / 800) ** 2;
  ctx.translate(p.x, p.y);
  ctx.shadowColor = mint;
  ctx.shadowBlur = 6;
  circle({ x: 0, y: 0 }, radius * u, match ? peach : mint, false);
  ctx.shadowBlur = 0;
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4,
      r = radius * u * (0.6 + (i % 5) * 0.18);
    const x = Math.cos(a) * r,
      y = Math.sin(a) * r + dir * radius * u * 0.47;
    line(
      ctx,
      { x: x * 0.75, y: y * 0.75 },
      { x, y },
      i % 2 ? mint : peach,
      2 + (i % 4),
    );
  }
  ctx.restore();
}
function drawRuler() {
  if (nut) circle(nut, 7, peach);
  if (!axis) return;
  const a = axis.point(0),
    b = axis.point(12);
  const dx = (b.y - a.y) * 0.1,
    dy = (a.x - b.x) * 0.1;
  ctx.font = `bold ${Math.max(14, canvas.width / 62)}px system-ui`;
  ctx.textAlign = 'center';
  for (let i = 0; i <= 12; i++) {
    const { x, y } = axis.point(i);
    line(
      ctx,
      { x: x - dx, y: y - dy },
      { x: x + dx, y: y + dy },
      '#ffdbb588',
      i ? 1 : 3,
    );
    if ([3, 5, 7, 9, 12].includes(i)) {
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#202332';
      ctx.fillStyle = peach;
      ctx.strokeText(i, x + dx * 1.4, y + dy * 1.4);
      ctx.fillText(i, x + dx * 1.4, y + dy * 1.4);
    }
  }
}
let lesson = null;
function cancelLesson() {
  clearInterval(lesson);
  lesson = null;
  $('save').textContent = 'Save in 4s';
}
function resetNeck() {
  cancelLesson();
  nut = null;
  axis = null;
  marking = false;
  pose = chord = null;
  shapes.clear();
  $('mark').textContent = 'Mark neck';
  $('guide').textContent = defaultGuide;
  $('clear').hidden = true;
  $('calibrated').hidden = true;
  $('name').value = '';
  $('learned').textContent = 'No shapes yet';
  canvas.style.cursor = '';
}
$('clear').onclick = resetNeck;
$('mark').onclick = () => {
  resetNeck();
  if (view === 'original' || view === 'comic') selectView('guide');
  marking = true;
  $('clear').hidden = false;
  canvas.style.cursor = 'crosshair';
  $('guide').textContent =
    '1 / 2 · Click the center of the nut, where the strings meet the headstock.';
};
canvas.onclick = (e) => {
  if (!marking) return;
  const rect = canvas.getBoundingClientRect();
  const p = {
    x: ((e.clientX - rect.left) * canvas.width) / rect.width,
    y: ((e.clientY - rect.top) * canvas.height) / rect.height,
  };
  if (!nut) {
    nut = p;
    $('guide').textContent =
      '2 / 2 · Click the center of the 12th fret wire, often marked with two dots.';
    return;
  }
  if (distance(p, nut) < canvas.width * 0.12) {
    $('guide').textContent = 'Too close to the nut. Try the 12th fret again.';
    return;
  }
  axis = neck(nut, p);
  marking = false;
  canvas.style.cursor = '';
  $('mark').textContent = 'Recalibrate';
  $('guide').textContent =
    'Approximate fingertips, frets 1–12. Recalibrating clears shapes. Reset if the guitar moves.';
  $('calibrated').hidden = false;
  resetMotion();
  updateNeck();
};
function updateNeck() {
  if (!axis) return;
  const tips = fingers
    .slice(1)
    .map((i) => (frets ? axis.project(frets[i]) : null));
  document.querySelectorAll('#tips b').forEach((el, i) => {
    el.textContent = tips[i]?.fret ?? '–';
  });
  pose =
    tips.filter((p) => p?.fret).length >= 2 &&
    tips.every((p) => Math.abs(p.v) < 0.24)
      ? tips
      : null;
  $('save').disabled = !!lesson;
  const name = shapeMatch(shapes, pose);
  if (name !== chord?.name) chord = name ? { name, t: measured / 1000 } : null;
  $('guess').textContent = name ?? '—';
}
document.querySelector('form').onsubmit = (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  if (!name || lesson || !axis) return;
  let remaining = 4;
  $('save').disabled = true;
  $('learned').textContent = `Hold ${name} · ${remaining}s`;
  lesson = setInterval(() => {
    remaining--;
    if (remaining) {
      $('learned').textContent = `Hold ${name} · ${remaining}s`;
      return;
    }
    cancelLesson();
    $('save').disabled = false;
    if (!pose || performance.now() - measured > 270) {
      $('learned').textContent = 'No clear fingertips on the neck. Try again.';
      return;
    }
    shapes.set(name, pose);
    $('name').value = '';
    $('learned').textContent =
      'Saved: ' + Array.from(shapes.keys()).join(' · ');
  }, 1000);
};
function resetMotion() {
  stroke = new Stroke();
  fusion = new Fusion();
  picks = frets = tracked = chord = null;
  history.length = 0;
  trail = [];
  burst = null;
  drawStrings(Infinity);
  $('hit').textContent = 'Waiting for motion';
}
$('side').onchange = () => {
  resetMotion();
  updateNeck();
};
function receive(hands, time) {
  measured = time;
  const right = $('side').value === 'right';
  const ordered = hands
    .map((hand) =>
      hand.map((p) => ({
        x: (1 - p.x) * canvas.width,
        y: p.y * canvas.height,
      })),
    )
    .sort((a, b) => (right ? 1 : -1) * (b[9].x - a[9].x));
  if (ordered.length === 1 && ordered[0][9].x > canvas.width / 2 !== right)
    ordered.unshift(null);
  [picks, frets] = ordered;
  // Sample trails on tracker results, never on repeated display frames.
  if (tracked) history.push(tracked);
  if (history.length > 7) history.shift();
  tracked = { t: time / 1000, pick: hand(picks), fret: hand(frets) };
  $('hands').textContent =
    hands.length === 2
      ? 'Both hands'
      : picks
        ? 'Picking hand'
        : frets
          ? 'Fretting hand'
          : 'No hands';
  updateNeck();
  if (!picks) {
    if (time - stroke.t > 160) trail = [];
    return;
  }
  const p = {
    x: (picks[4].x + picks[8].x + picks[5].x) / 3,
    y: (picks[4].y + picks[8].y + picks[5].y) / 3,
    size: Math.max(
      distance(picks[0], picks[9]),
      distance(picks[5], picks[17]),
      canvas.width * 0.035,
    ),
  };
  p.v = axis ? axis.project(p).v * axis.length : p.y;
  if (axis && axis.point(12).x < nut.x) p.v *= -1;
  trail.push({ p, time });
  const motion = stroke.update(p, time, !!mic?.attack);
  trigger(performance.now(), motion);
}
function trigger(now, motion) {
  const event = fusion.update(now, motion, !!mic?.attack);
  if (!event) return;
  burst = { ...event, time: now };
  $('count').textContent = ++count;
  $('hit').textContent =
    (event.dir > 0 ? '↓ Down' : '↑ Up') +
    (event.match ? ' + sound' : ' · motion');
}
function sizeCameraView() {
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  $('stage').style.aspectRatio = `${canvas.width}/${canvas.height}`;
}
function paint(now) {
  if (video.videoWidth && video.videoHeight &&
      (video.videoWidth !== canvas.width || video.videoHeight !== canvas.height)) {
    sizeCameraView();
    // A camera orientation / resolution change invalidates pixel calibration.
    resetMotion();
    resetNeck();
  }
  if (mic?.attack?.sample(now)) fusion.attack(now);
  trigger(now, null);
  if (now - measured >= 270 && (frets || picks)) {
    picks = frets = tracked = null;
    history.length = 0;
    updateNeck();
    $('hands').textContent = 'Searching…';
  }
  trail = trail.filter((t) => now - t.time < 245);
  if (view === 'live') {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawRuler();
    drawHand(picks, mint);
    drawHand(frets, peach);
    if ($('trails').checked) {
      for (let i = 1; i < trail.length; i++) {
        ctx.globalAlpha = (i / trail.length) * 0.65;
        line(ctx, trail[i - 1].p, trail[i].p, mint, (i / trail.length) * 12);
      }
      ctx.globalAlpha = 1;
    }
  } else {
    effects ??= createEffects(canvas);
    effects.draw({
      video, mode: view, time: now / 1000, mirror: true, chord,
      frame: {
        ...tracked,
        neck: axis ? { nut: point(nut), twelfth: point(axis.point(12)) } : null,
      },
      strum: burst && { t: burst.time / 1000, dir: burst.dir > 0 ? 'down' : 'up' },
      history: $('trails').checked ? history : [],
      frameKey: camera?.videoSeq || null,
    });
    if (view === 'guide' && marking && nut) circle(nut, 7, peach);
  }
  drawBurst(now);
  frameId = requestAnimationFrame(paint);
}
function release(s) {
  s?.getTracks().forEach((t) => t.stop());
}
function stopMic(note = 'Optional · listens for attacks') {
  const old = mic;
  mic = null;
  release(old?.stream);
  old?.source?.disconnect();
  old?.context?.close();
  fusion = new Fusion();
  $('mic').textContent = 'Enable mic';
  $('mic').classList.remove('active');
  $('mode').textContent = 'Motion';
  $('sound').textContent = note;
}
$('mic').onclick = async () => {
  if (mic) {
    stopMic();
    return;
  }
  if (!stream) return;
  const session = {};
  mic = session;
  $('mic').textContent = 'Cancel mic';
  $('sound').textContent = 'Requesting microphone…';
  try {
    session.context = new AudioContext();
    await session.context.resume();
    if (session !== mic) return;
    const audio = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: false,
      },
      video: false,
    });
    if (session !== mic) {
      release(audio);
      return;
    }
    session.stream = audio;
    audio.getAudioTracks()[0].onended = () => {
      if (session === mic) stopMic('Mic disconnected · motion only');
    };
    const source = session.context.createMediaStreamSource(audio);
    session.source = source;
    const analyser = session.context.createAnalyser();
    source.connect(analyser);
    session.attack = new Attack(analyser, session.context.sampleRate);
    $('mic').textContent = 'Stop mic';
    $('mic').classList.add('active');
    $('mode').textContent = 'Motion + mic';
    $('sound').textContent = 'Mic on · local only';
  } catch {
    if (session === mic) stopMic('Mic unavailable · motion only');
  }
};
const TASKS_VISION_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const TRACKER_MAX_WIDTH = 640;

let localTracker = null;
let videoFrameId = null;

function formatCameraStatus(session, fps = null) {
  const mode = session.delegate
    ? `${session.delegate}${session.mainThread ? ' main' : ''}`
    : 'mirrored';
  return fps !== null
    ? `Camera on · ${mode} · ${fps} fps`
    : `Camera on · ${mode}`;
}
function recordTrackingFps(session, now) {
  session.times.push(now);
  while (session.times.length > 20 || (session.times.length > 2 && now - session.times[0] > 1500)) {
    session.times.shift();
  }
  if (session.times.length >= 2 && now - session.lastStatusAt >= 400) {
    const span = (session.times[session.times.length - 1] - session.times[0]) / 1000;
    if (span > 0.05) {
      const fps = Math.round((session.times.length - 1) / span);
      $('status').textContent = formatCameraStatus(session, fps);
      session.lastStatusAt = now;
    }
  }
}
function stopVideoWatch() {
  if (videoFrameId == null) return;
  if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(videoFrameId);
  else cancelAnimationFrame(videoFrameId);
  videoFrameId = null;
}
function watchVideoFrames(session) {
  if (camera !== session || !stream) return;
  const onFrame = () => {
    videoFrameId = null;
    if (camera !== session || !stream) return;
    session.videoSeq++;
    maybeSendFrame(session);
    watchVideoFrames(session);
  };
  videoFrameId = video.requestVideoFrameCallback
    ? video.requestVideoFrameCallback(onFrame)
    : requestAnimationFrame(onFrame);
}
function stop(note = 'Camera off') {
  camera = null;
  stopVideoWatch();
  release(stream);
  stream = null;
  video.srcObject = null;
  stopMic();
  worker?.terminate();
  worker = null;
  localTracker?.close?.();
  localTracker = null;
  cancelAnimationFrame(frameId);
  effects?.destroy();
  effects = null;
  resetMotion();
  resetNeck();
  idle();
  $('mic').disabled = $('mark').disabled = true;
  $('camera').textContent = 'Start camera';
  $('camera').classList.remove('active');
  $('intro').hidden = false;
  $('status').textContent = note;
  $('hands').textContent = 'Mirrored view';
}
function reportError(error) {
  console.error(error);
  const detail = error?.message || String(error || '');
  stop(
    detail
      ? `Tracker unavailable (${detail}).`
      : 'Tracker unavailable. Try a recent Chrome, Edge, or Safari with WebGL 2.',
  );
}
async function captureFrame() {
  if (video.videoWidth > TRACKER_MAX_WIDTH) {
    const resizeWidth = TRACKER_MAX_WIDTH;
    const resizeHeight = Math.max(
      1,
      Math.round((video.videoHeight * resizeWidth) / video.videoWidth),
    );
    try {
      return await createImageBitmap(video, {
        resizeWidth,
        resizeHeight,
        resizeQuality: 'low',
      });
    } catch {
      // Fall back to full-resolution bitmap if resize options aren't supported.
    }
  }
  return createImageBitmap(video);
}
function maybeSendFrame(session) {
  if (camera !== session || !stream || !session.ready || session.busy) return;
  if (video.readyState < 2 || !video.videoWidth) return;
  if (session.videoSeq > 0 && session.processedSeq >= session.videoSeq) return;
  session.busy = true;
  session.processedSeq = session.videoSeq;
  sendFrame(session);
}
async function sendFrame(session) {
  if (camera !== session || !stream || !session.ready) {
    session.busy = false;
    return;
  }
  try {
    const time = Math.max(performance.now(), session.lastTime + 1);
    session.lastTime = time;
    if (localTracker) {
      const { landmarks } = localTracker.detectForVideo(video, time);
      if (camera !== session) return;
      recordTrackingFps(session, performance.now());
      receive(landmarks, time);
      session.busy = false;
      if (session.videoSeq > session.processedSeq) {
        requestAnimationFrame(() => maybeSendFrame(session));
      }
      return;
    }
    const frame = await captureFrame();
    if (camera !== session || !worker) {
      frame.close();
      session.busy = false;
      return;
    }
    worker.postMessage({ frame, time }, [frame]);
  } catch (error) {
    session.busy = false;
    if (camera === session) reportError(error);
  }
}
function onTrackerReady(session, delegate, mainThread = false) {
  if (camera !== session) return;
  session.ready = true;
  session.delegate = delegate || 'CPU';
  session.mainThread = mainThread;
  if (stream) {
    $('status').textContent = formatCameraStatus(session);
    maybeSendFrame(session);
  }
}
async function createMainThreadTracker(delegate) {
  const { HandLandmarker } = await import(
    `${TASKS_VISION_CDN}/vision_bundle.mjs`
  );
  return HandLandmarker.createFromOptions(
    {
      wasmLoaderPath: `${TASKS_VISION_CDN}/wasm/vision_wasm_internal.js`,
      wasmBinaryPath: `${TASKS_VISION_CDN}/wasm/vision_wasm_internal.wasm`,
    },
    {
      canvas: document.createElement('canvas'),
      baseOptions: {
        modelAssetPath: MODEL_URL,
        delegate,
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.38,
      minHandPresenceConfidence: 0.38,
      minTrackingConfidence: 0.42,
    },
  );
}
async function startMainThreadTracker(session) {
  try {
    let tracker = null;
    let chosen = 'CPU';
    for (const delegate of ['GPU', 'CPU']) {
      try {
        tracker = await createMainThreadTracker(delegate);
        chosen = delegate;
        break;
      } catch (error) {
        if (delegate === 'CPU') throw error;
        console.warn('Main-thread GPU delegate unavailable, falling back to CPU:', error);
      }
    }
    if (camera !== session) {
      tracker?.close?.();
      return;
    }
    localTracker = tracker;
    onTrackerReady(session, chosen, true);
  } catch (error) {
    if (camera === session) reportError(error);
  }
}
function startTracker(session) {
  let fellBack = false;
  const fallback = (reason) => {
    if (camera !== session || fellBack) return;
    fellBack = true;
    console.warn('Worker tracker failed, falling back to main thread:', reason);
    worker?.terminate();
    worker = null;
    startMainThreadTracker(session);
  };
  try {
    worker = new Worker(new URL('./tracker.js', import.meta.url));
    worker.onerror = (e) => {
      if (camera !== session) return;
      if (!session.ready) fallback(e.message || e);
      else reportError(e.message || e);
    };
    worker.onmessage = ({ data }) => {
      if (camera !== session) return;
      if (data.error) {
        if (!session.ready) fallback(data.error);
        else reportError(data.error);
        return;
      }
      if (data.ready) {
        onTrackerReady(session, data.delegate, false);
        return;
      }
      if (data.delegate) session.delegate = data.delegate;
      recordTrackingFps(session, performance.now());
      receive(data.hands, data.time);
      session.busy = false;
      if (session.videoSeq > session.processedSeq) {
        maybeSendFrame(session);
      }
    };
    worker.postMessage({ init: true });
  } catch (error) {
    fallback(error);
  }
}
async function openCamera(session) {
  $('status').textContent = 'Waiting for camera permission…';
  try {
    const input = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: 'user',
      },
    });
    if (camera !== session) {
      release(input);
      return;
    }
    stream = input;
    input.getVideoTracks()[0].onended = () => {
      if (session === camera) stop('Camera disconnected');
    };
    video.srcObject = input;
    await video.play();
    if (camera !== session) return;
    if (video.videoWidth && video.videoHeight) sizeCameraView();
    $('intro').hidden = true;
    $('status').textContent = session.ready
      ? formatCameraStatus(session)
      : 'Camera on · preparing hand tracking…';
    $('hands').textContent = 'Searching…';
    $('camera').textContent = 'Stop camera';
    $('mic').disabled = $('mark').disabled = false;
    count = 0;
    $('count').textContent = '0';
    frameId = requestAnimationFrame(paint);
    watchVideoFrames(session);
    maybeSendFrame(session);
  } catch (error) {
    console.error(error);
    if (camera === session) {
      const reason = error?.name ? ` (${error.name})` : '';
      stop(`Camera unavailable${reason}. Check permission and try again.`);
    }
  }
}
$('camera').onclick = () => {
  if (camera) {
    stop();
    return;
  }
  const session = {
    ready: false,
    busy: false,
    delegate: '',
    mainThread: false,
    lastTime: 0,
    videoSeq: 0,
    processedSeq: 0,
    times: [],
    lastStatusAt: 0,
  };
  camera = session;
  $('camera').textContent = 'Cancel';
  $('camera').classList.add('active');
  // Request camera inside the tap/click gesture (required by iOS/iPadOS WebKit)
  // while initializing the hand tracker in parallel.
  openCamera(session);
  startTracker(session);
};
window.addEventListener('pagehide', () => stop());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && camera) stop('Stopped while tab was hidden');
});
idle();
if (navigator.mediaDevices?.getUserMedia && window.isSecureContext) {
  $('camera').disabled = false;
} else {
  $('status').textContent =
    'Open this page directly over HTTPS in a supported browser.';
}
