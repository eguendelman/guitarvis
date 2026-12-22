import { createPrint } from './print.js';

const ink = '#110e26', paper = '#fffcec', gold = '#ffe435', pink = '#ff276d', blue = '#21edff';
const mint = '#80ffdb', peach = '#ffb56c';
const tau = 2 * Math.PI;
const tips = [4, 8, 12, 16, 20];
const valid = (p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const polar = ([x, y], angle, r) => [x + Math.cos(angle) * r, y + Math.sin(angle) * r];

function path(c, points, closed = false) {
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  if (closed) c.closePath();
}
function paint(c, color) {
  c.fillStyle = color;
  c.fill();
}
function stroke(c, color, width) {
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke();
}
function ring(c, [x, y], radius, color, s) {
  c.beginPath();
  c.arc(x, y, radius, 0, tau);
  stroke(c, ink, 4.5 * s);
  stroke(c, color, 2.3 * s);
}
function label(c, text, x, y, size, color, maxWidth, comic = false) {
  c.font = comic ? `italic 1000 ${size}px Impact, 'Arial Black', sans-serif`
                 : `bold ${size}px system-ui, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = size * (comic ? 0.13 : 0.22);
  c.strokeStyle = ink;
  c.fillStyle = color;
  c.strokeText(text, x, y, maxWidth);
  c.fillText(text, x, y, maxWidth);
}

// When only landmarks are available, trace the two sides of each finger,
// leaving the interior clear. Prefer supplied segmentation contours.
function silhouette(xy) {
  if (!valid(xy?.[0]) || !tips.every((i) => valid(xy[i]) && valid(xy[i-3]))) return [];
  const wrist = xy[0];
  const palm = distance(xy[5], xy[17]);
  const width = Math.max(palm, distance(wrist, xy[9])) * 0.105;
  const across = Math.atan2(xy[17][1]-xy[5][1], xy[17][0]-xy[5][0]);
  const contour = [polar(wrist, across, -2.4 * width)];
  for (const i of tips) {
    const root = xy[i-3], tip = xy[i];
    const axis = Math.atan2(tip[1]-root[1], tip[0]-root[0]);
    const normal = axis + Math.PI / 2;
    const side = Math.cos(normal-across) < 0 ? -width : width;
    const mid = valid(xy[i-2]) ? xy[i-2] : root;
    contour.push(polar(root, normal, -side), polar(mid, normal, -side),
      polar(tip, normal, -0.8*side), polar(tip, axis, width * 0.7),
      polar(tip, normal, 0.8*side), polar(mid, normal, side), polar(root, normal, side));
  }
  contour.push(polar(wrist, across, 2.4 * width));
  return [contour];
}

function outline(c, hand, color, s) {
  const polygons = hand.outline?.filter((p) => p?.length > 2 && p.every(valid));
  for (const points of polygons?.length ? polygons : silhouette(hand.xy)) {
    path(c, points, true);
    stroke(c, color, 5 * s);
    stroke(c, ink, 2.6 * s);
  }
}

function spark(c, p, r, angle, color, s) {
  const star = [];
  for (let i = 0; i < 8; i++) {
    star.push(polar(p, angle + i * tau / 8, r * (i % 2 ? 0.23 : i % 4 ? 0.7 : 1)));
  }
  path(c, star, true);
  stroke(c, ink, 3 * s);
  paint(c, color);
}

function trail(c, frames, role, index, p, time, s, color) {
  // Walk backwards so tracking dropouts, cuts and seeks break the trace.
  let next = p;
  for (let j = frames.length - 1; j >= 0; j--) {
    const sample = frames[j], point = sample?.[role]?.xy?.[index];
    const age = time - sample?.t;
    if (!valid(point) || !(age >= 0 && age < 0.32) || distance(next, point) > 175*s) break;
    const weight = 1 - age / 0.32;
    c.globalAlpha = weight * 0.9;
    path(c, [point, next]);
    stroke(c, ink, 8*s*weight);
    stroke(c, color, 5*s*weight);
    next = point;
  }
  c.globalAlpha = 1;
}

function hands(c, frame, history, time, s, comic) {
  for (const role of ['fret', 'pick']) {
    const hand = frame?.[role];
    if (!hand) continue;
    const picking = role === 'pick';
    const color = comic ? (picking ? blue : gold) : (picking ? mint : peach);
    if (comic) outline(c, hand, color, s);
    for (const [n, i] of tips.entries()) {
      const p = hand.xy?.[i];
      if (!valid(p) || (!picking && !n) || (picking && n > 1)) continue;
      if (comic || (picking && n === 1)) trail(c, history, role, i, p, time, s, color);
      if (comic) {
        const pulse = Math.sin(time * 10 + n * 2);
        spark(c, p, (picking ? 13 + 3*pulse : 8 + 2*pulse)*s, pulse*0.4, color, s);
        if (picking && n === 1) spark(c, polar(p, time*4, 22*s), 6*s, time, paper, s);
      } else {
        ring(c, p, (picking ? 8 : 10)*s, color, s);
        if (!picking) label(c, n, p[0], p[1]-21*s, 15*s, peach, 18*s);
      }
    }
  }
}

function guide(c, frame, s) {
  const a = frame?.neck?.nut, b = frame?.neck?.twelfth;
  if (valid(a) && valid(b) && distance(a, b) > 0) {
    const dx = b[0]-a[0], dy = b[1]-a[1];
    const sign = dx < 0 ? -1 : 1;
    const nx = sign * dy * 0.09, ny = -sign * dx * 0.09;
    for (let i = 0; i <= 12; i++) {
      // The twelfth fret is halfway along the vibrating string.
      const f = 2 * (1 - 2 ** (-i / 12));
      const x = a[0] + f*dx, y = a[1] + f*dy;
      path(c, [[x-nx, y-ny], [x+nx, y+ny]]);
      stroke(c, i ? '#fffceca6' : mint, (i ? 1.4 : 3.5)*s);
      if ([3,5,7,9,12].includes(i)) {
        label(c, i, x+nx*1.42, y+ny*1.42, 17*s, paper, 24*s);
      }
    }
  }
  for (const point of frame?.targets || []) {
    if (!valid(point)) continue;
    ring(c, point, 14*s, mint, s);
    ring(c, point, 2*s, paper, s);
  }
}

function attack(c, frame, history, strum, time, s, comic) {
  const age = time - strum?.t;
  if (!(age >= 0 && age < 0.48)) return;
  const down = strum.dir === 'down', direction = down ? 1 : -1;
  const u = age / 0.48, travel = 1 - (1-u)**3;
  const { width, height } = c.canvas;
  // Use the nearest known picking position, not the next stroke's fingertip.
  let tip, delta = Infinity;
  for (const sample of [frame, ...history]) {
    const p = sample?.pick?.xy?.[8], dt = Math.abs(sample?.t - strum.t);
    if (valid(p) && dt < delta) {
      tip = p;
      delta = dt;
    }
  }
  const [x,y] = tip || [width * 0.85, height * 0.5];
  c.save();
  c.globalAlpha = 1 - u*u;
  if (comic) {
    const center = [x, y + direction*travel*42*s];
    const angle = direction * Math.PI / 2;
    // Leave a hole over the hand; only the tapered rays carry solid ink.
    for (let i = 0; i < 19; i++) {
      const a = angle + (i-9) * 0.26;
      const r = (34 + travel*(72 + (i*37 % 69))) * s;
      path(c, [polar(center, a-0.042, r*0.59), polar(center, a, r),
        polar(center, a+0.042, r*0.59)], true);
      stroke(c, ink, 4*s);
      paint(c, [gold, paper, pink, blue][i % 4]);
      if (i % 5 === 0) spark(c, polar(center, a, r+19*s), 11*s, a, paper, s);
    }
  } else {
    const offset = x > width / 2 ? -66 : 66;
    c.translate(x + offset*s, Math.max(36*s, Math.min(height-36*s, y + direction*travel*28*s)));
    c.scale(s, direction*s);
    path(c, [[0,-29], [0,29], [-13,14], [0,29], [13,14]]);
    stroke(c, ink, 11);
    stroke(c, mint, 6);
  }
  c.restore();
}

// Pick a free corner in a fixed order so the chord doesn't follow the hands.
function chordPosition(canvas, frame, w, h) {
  const { width, height } = canvas;
  const points = [frame?.fret, frame?.pick].flatMap((hand) => hand?.xy || []).filter(valid);
  const corners = [[w,h], [width-w,h], [w,height-h], [width-w,height-h]];
  return corners.find(([x,y]) => points.every(([px,py]) =>
    Math.abs(px-x) > w || Math.abs(py-y) > h));
}

function chordMark(c, frame, chord, time, s, comic) {
  if (!chord?.name || time < chord.t) return;
  const name = chord.name;
  const showFrets = !comic && chord.frets?.length === 6;
  const w = (showFrets ? 130 : Math.min(150, 60 + 13*name.length)) * s;
  const h = (comic ? 80 : showFrets ? 66 : 48)*s;
  const position = chordPosition(c.canvas, frame, w, h);
  if (!position) return;
  c.save();
  c.translate(...position);
  if (comic) {
    const age = Math.min(1, (time-chord.t) / 0.24);
    const pop = 1 + 0.12 * Math.sin(age*Math.PI);
    c.rotate(-0.11);
    c.scale(pop, pop);
    const bubble = [];
    for (let i = 0; i < 28; i++) {
      const a = i * tau / 28, r = i % 2 ? 0.63 : 0.83;
      bubble.push([w*r*Math.cos(a), h*r*Math.sin(a)]);
    }
    path(c, bubble, true);
    stroke(c, ink, 11*s);
    stroke(c, pink, 6*s);
    paint(c, gold);
  }
  label(c, name, 0, showFrets ? -14*s : 0, (comic ? 48 : 40)*s, paper, w*1.23, comic);
  if (showFrets) {
    const values = chord.frets.map((f) => f < 0 ? '×' : f).join('  ');
    label(c, `E  ${values}  e`, 0, 24*s, 19*s, mint, w*1.8);
  }
  c.restore();
}

/**
 * One transparent, source-sized Canvas2D overlay. All times are seconds;
 * coordinates are already in display space. Only video pixels can be mirrored.
 * Supply history in chronological order, excluding the current frame.
 */
export function createEffects(canvas) {
  const ctx = canvas.getContext('2d');
  const print = createPrint();
  let destroyed = false;
  return {
    draw({ video, mode, time = 0, frame, chord, strum, history, mirror = false, frameKey = null }) {
      if (destroyed) return;
      if (video?.videoWidth && video.videoHeight) {
        if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
        if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
      }
      const { width, height } = canvas;
      ctx.save();
      try {
        ctx.resetTransform();
        ctx.clearRect(0, 0, width, height);
        const comic = mode === 'comic';
        if ((!comic && mode !== 'guide') || !width || !height) return;
        const s = Math.min(width, height) / 720;
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.globalAlpha = 1;
        if (comic) print.draw(ctx, video, mirror, frameKey);
        else guide(ctx, frame, s);
        attack(ctx, frame, history || [], strum, time, s, comic);
        hands(ctx, frame, history || [], time, s, comic);
        chordMark(ctx, frame, chord, time, s, comic);
      } finally {
        ctx.restore();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      print.destroy();
      ctx.save();
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    },
  };
}
