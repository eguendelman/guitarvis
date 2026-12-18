import { Attack, Fusion, Stroke, neck, shapeMatch } from './signal.js';

const byId = (id) => document.getElementById(id);
function check(condition, message) {
  if (!condition) throw new Error(message);
}

function testSignals() {
  const stroke = new Stroke();
  const events = [0, 3, 15, 35, 59, 62, 60, 61, 44, 18, 0]
    .map((y, i) => stroke.update({ x: 0, y, v: y, size: 100 }, i * 40, false))
    .filter(Boolean);
  check(events.length === 2 && events[0].dir === 1 && events[1].dir === -1, 'Stroke reversal');
  const analyser = { frequencyBinCount: 512, getFloatFrequencyData: (bins) => bins.fill(-120) };
  const attack = new Attack(analyser, 48000);
  for (let i = 0; i < 8; i++) check(!attack.sample(16 * i), 'Quiet lead-in');
  analyser.getFloatFrequencyData = (bins) => { bins[12] = -20; };
  check(attack.sample(150) && !attack.sample(300), 'Attack versus sustained sound');
  const fusion = new Fusion();
  fusion.attack(95);
  check(!fusion.update(100, null, true), 'Sound alone must not trigger a burst');
  check(fusion.update(120, events[0], true)?.match, 'Audio confirmation');
  check(!fusion.update(155, { t: 150, speed: 6 }, true), 'Duplicate burst');
  const axis = neck({ x: 10, y: 50 }, { x: -190, y: 130 });
  for (let i = 1; i <= 12; i++) check(axis.project(axis.point(i - 0.4)).fret === i, 'Neck ruler');
  const sample = (u) => [0, 1, 2, 3].map((i) => ({ u: u + i * 0.05, v: 0 }));
  const shapes = new Map([['A', sample(0.1)], ['B', sample(0.16)]]);
  check(shapeMatch(shapes, sample(0.11)) === 'A' && !shapeMatch(shapes, sample(0.13)), 'Shape matching');
}

async function until(ready) {
  const start = performance.now();
  while (!ready()) {
    if (performance.now() - start > 16000) throw new Error(`${byId('status').textContent}: ${byId('sound').textContent}`);
    await new Promise(requestAnimationFrame);
  }
}

async function run() {
  testSignals();
  if (!byId('camera')) {
    const { testStudio } = await import('./studio.test.js');
    return testStudio();
  }
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  const camera = canvas.captureStream(25);
  const sound = new AudioContext();
  const mic = sound.createMediaStreamDestination().stream;
  const tracks = [...camera.getTracks(), ...mic.getTracks()];
  const animate = () => {
    ctx.fillStyle = '#174537';
    ctx.fillRect(0, 0, 640, 360);
    if (tracks[0].readyState === 'live') requestAnimationFrame(animate);
  };
  animate();
  navigator.mediaDevices.getUserMedia = async (options) => options.video ? camera : mic;
  check(!byId('camera').disabled, 'Start camera unavailable');
  byId('camera').click();
  await until(() => byId('hands').textContent === 'No hands');
  check(byId('overlay').width === 640, 'Camera canvas alignment');
  for (const mode of ['original', 'comic', 'guide', 'live']) {
    const button = document.querySelector(`[data-view="${mode}"]`);
    button.click();
    await new Promise(requestAnimationFrame);
    check(button.getAttribute('aria-pressed') === 'true', `Live mode ${mode}`);
  }
  byId('mic').click();
  await until(() => byId('mode').textContent === 'Motion + mic');
  byId('camera').click();
  check(tracks.every((track) => track.readyState === 'ended'), 'Device cleanup');
  await sound.close();
  return 'PASS: signal logic, worker inference, simulated camera and microphone, stop cleanup';
}

const report = (body) => fetch('/result', { method: 'POST', body });
window.addEventListener('error', (e) => report(e.message));
window.addEventListener('load', () => run().then(report, (error) => report(`${error}\n${error.stack}`)));
