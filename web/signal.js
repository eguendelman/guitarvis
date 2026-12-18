export { Attack, Fusion, Stroke, neck, shapeMatch };

// Spectral flux in the picking band, with a short adaptive noise floor.
class Attack {
  constructor(analyser, sampleRate) {
    this.node = analyser;
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.12;
    this.spectrum = new Float32Array(analyser.frequencyBinCount);
    this.prev = new Float32Array(this.spectrum.length);
    this.low = Math.ceil((140 * analyser.fftSize) / sampleRate);
    this.high = Math.min(
      this.prev.length,
      Math.floor((5500 * analyser.fftSize) / sampleRate),
    );
    this.floor = 0;
    this.last = -Infinity;
    this.frames = 0;
  }
  sample(now) {
    this.node.getFloatFrequencyData(this.spectrum);
    let rise = 0,
      energy = 0;
    for (let i = this.low; i < this.high; i++) {
      const value = 10 ** (this.spectrum[i] / 20);
      rise += Math.max(0, value - this.prev[i]);
      energy += value;
      this.prev[i] = value;
    }
    const hit =
      ++this.frames > 4 &&
      now - this.last > 95 &&
      rise > Math.max(0.008, 2.25 * this.floor, 0.15 * energy);
    this.floor += 0.09 * (rise - this.floor);
    if (hit) this.last = now;
    return hit;
  }
}

// Hysteresis: one candidate per excursion, not one per frame above threshold.
class Stroke {
  start(p, t) {
    this.prev = p;
    this.t = t;
    this.extreme = p.v;
    this.direction = 0;
    this.sent = false;
  }
  update(p, t, withMic) {
    const dt = t - this.t;
    if (
      !this.prev ||
      dt > 210 ||
      dt <= 0 ||
      Math.hypot(p.x - this.prev.x, p.y - this.prev.y) > 2.6 * p.size
    ) {
      this.start(p, t);
      return null;
    }
    const delta = p.v - this.prev.v;
    const dir = Math.sign(delta);
    const speed = ((Math.abs(delta) / p.size) * 1000) / dt;
    if (
      !this.direction ||
      (dir !== this.direction && Math.abs(p.v - this.extreme) > 0.12 * p.size)
    ) {
      this.direction = dir;
      this.origin = this.extreme;
      this.sent = false;
    }
    this.prev = p;
    this.t = t;
    if (dir !== this.direction) return null;
    if (dir * (p.v - this.extreme) > 0) this.extreme = p.v;
    const travel = Math.abs(p.v - this.origin) / p.size;
    if (
      this.sent ||
      speed < (withMic ? 0.9 : 1.55) ||
      travel < (withMic ? 0.13 : 0.24)
    )
      return null;
    this.sent = true;
    return { t, p, dir, speed };
  }
}

// Camera time, not worker completion time, is paired with microphone attacks.
class Fusion {
  constructor() {
    this.last = -Infinity;
    this.attacks = [];
    this.pending = null;
  }
  attack(t) {
    this.attacks.push(t);
    if (this.attacks.length > 6) this.attacks.shift();
  }
  update(now, motion, mic) {
    if (motion && motion.t - this.last > 125) this.pending = motion;
    const m = this.pending;
    if (!m) return null;
    const match = mic && this.attacks.some((t) => Math.abs(t - m.t) < 115);
    if (mic && !match && now - m.t < 85) return null;
    this.pending = null;
    if (mic && !match && m.speed < 2.5) return null;
    this.last = m.t;
    this.attacks = this.attacks.filter((t) => t > m.t + 115);
    return { ...m, match };
  }
}

// A two-point equal-temperament ruler; no assumption about open/muted strings.
function neck(a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = Math.hypot(dx, dy);
  return {
    length,
    point(fret) {
      const u = 2 * (1 - 2 ** (-fret / 12));
      return { x: a.x + dx * u, y: a.y + dy * u };
    },
    project(p) {
      const x = p.x - a.x,
        y = p.y - a.y;
      const u = (x * dx + y * dy) / (length * length),
        v = (y * dx - x * dy) / (length * length);
      const fret = Math.ceil(-12 * Math.log2(1 - u / 2));
      return {
        u,
        v,
        fret: Math.abs(v) < 0.125 && fret >= 1 && fret <= 12 ? fret : null,
      };
    },
  };
}
function shapeMatch(samples, pose) {
  if (samples.size < 2 || !pose) return null;
  const scores = Array.from(samples, ([name, ref]) => ({
    name,
    error: Math.sqrt(
      ref.reduce(
        (sum, p, i) => sum + (p.u - pose[i].u) ** 2 + (p.v - pose[i].v) ** 2,
        0,
      ) / ref.length,
    ),
  }));
  scores.sort((a, b) => a.error - b.error);
  return scores[0].error < 0.047 && scores[0].error < 0.72 * scores[1].error
    ? scores[0].name
    : null;
}
