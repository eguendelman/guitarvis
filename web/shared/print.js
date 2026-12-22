// A private print pass. Keep WebGL off the caller's canvas so vector art,
// hit testing and the unfiltered video can all use the same 2D overlay.
const vertex = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const fragment = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D image;
uniform vec2 size;
uniform bool mirror;

float value(vec3 c) { return dot(c, vec3(0.27, 0.62, 0.11)); }
float sampleValue(vec2 p) { return value(texture2D(image, p).rgb); }

// Two rotated press screens. Vary the radius, not the opacity, of each dot.
float screenDot(vec2 p, vec2 axis, float coverage, float pitch) {
  vec2 cell = mat2(axis.x, axis.y, -axis.y, axis.x) * p / pitch;
  float d = length(fract(cell) - 0.5);
  float r = 0.56 * sqrt(clamp(coverage, 0.0, 1.0));
  return 1.0 - smoothstep(r - 0.58 / pitch, r + 0.58 / pitch, d);
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 uv = p / size;
  // DOM video uploads start at the top; fragment coordinates start below.
  uv.y = 1.0 - uv.y;
  if (mirror) uv.x = 1.0 - uv.x;
  float scale = max(0.60, min(size.x, size.y) / 720.0);
  vec2 dx = vec2(1.28 * scale / size.x, 0.0);
  vec2 dy = vec2(0.0, 1.28 * scale / size.y);
  vec3 rgb = texture2D(image, uv).rgb;
  float y = value(rgb);
  float l = sampleValue(uv - dx), r = sampleValue(uv + dx);
  float t = sampleValue(uv - dy), b = sampleValue(uv + dy);
  float edge = length(vec2(l-r, t-b)) + abs(4.0*y - l-r-t-b) * 0.38;
  float key = smoothstep(0.115, 0.29, edge);

  vec3 ink = vec3(0.055, 0.039, 0.125);
  vec3 paper = vec3(1.0, 0.97, 0.847);
  vec3 cyan = vec3(0.01, 0.82, 0.95);
  vec3 rose = vec3(1.0, 0.115, 0.37);
  // Compress the photograph to broad flat value bands, retaining local hue.
  float v = clamp((y - 0.045) * 1.13, 0.0, 1.0);
  float band = floor(5.0 * v + 0.5) / 5.0;
  vec3 base = mix(ink, paper, mix(band, v, 0.25));
  base += (rgb - y) * 1.24;
  vec3 accent = mix(cyan, rose, smoothstep(-0.10, 0.22, rgb.r-rgb.b));
  base = mix(base, accent, 0.34 * (1.0 - smoothstep(0.24, 0.76, v)));
  base = mix(base, vec3(1.0, 0.77, 0.24), 0.21 * v * (1.0-v) * 4.0);
  base = clamp(base, 0.0, 1.0);

  float pitch = 6.6 * scale;
  float dots = screenDot(p, vec2(0.866, 0.5), (1.0-v)*(1.0-v), pitch);
  float colorDots = screenDot(p + vec2(2.0, 0.0)*scale,
                              vec2(0.966, -0.259), v*(1.0-v), pitch);
  base = mix(base, accent, colorDots * 0.42);
  base = mix(base, ink, dots * 0.66);
  // A slightly misregistered colour plate along high-contrast contours.
  float offset = sampleValue(uv - 2.4*dx + dy) - y;
  base = mix(base, offset > 0.0 ? rose : cyan, 0.76 * smoothstep(0.16, 0.45, abs(offset)));
  gl_FragColor = vec4(mix(base, ink, max(key, 1.0-smoothstep(0.02, 0.13, v))), 1.0);
}`;

function makePress() {
  const surface = document.createElement('canvas');
  const gl = surface.getContext('webgl', {
    alpha: false, antialias: false, depth: false, stencil: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return null;
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const texture = gl.createTexture();
  function destroy() {
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, vertex);
  attach(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    destroy();
    return null;
  }
  gl.useProgram(program);
  const position = gl.getAttribLocation(program, 'position');
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const size = gl.getUniformLocation(program, 'size');
  const mirror = gl.getUniformLocation(program, 'mirror');
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  let lastSource = null, lastKey = null, lastW = 0, lastH = 0, lastFlip = null;
  return {
    destroy,
    render(ctx, video, flipped, frameKey) {
      const { width, height } = ctx.canvas;
      if (gl.isContextLost() || Math.max(width, height) > limit) return false;
      const source = video.currentSrc || video.srcObject || video;
      const key = frameKey ?? (video.srcObject ? null : video.currentTime);
      const stale =
        key === null ||
        source !== lastSource ||
        key !== lastKey ||
        width !== lastW ||
        height !== lastH ||
        flipped !== lastFlip;
      if (stale) {
        if (surface.width !== width || surface.height !== height) {
          surface.width = width;
          surface.height = height;
        }
        gl.viewport(0, 0, width, height);
        gl.uniform2f(size, width, height);
        gl.uniform1i(mirror, flipped ? 1 : 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        lastSource = source;
        lastKey = key;
        lastW = width;
        lastH = height;
        lastFlip = flipped;
      }
      ctx.drawImage(surface, 0, 0);
      return true;
    },
  };
}

// A repeating tile keeps the non-WebGL path independent of CPU pixel reads.
function dotPattern(ctx, pitch) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = pitch * 2;
  const brush = tile.getContext('2d');
  for (const i of [0.5, 1.5]) {
    brush.beginPath();
    brush.arc(i * pitch, i * pitch, pitch * 0.35, 0, 2 * Math.PI);
    brush.fillStyle = '#160f3988';
    brush.fill();
    brush.fillStyle = '#00dafa55';
    brush.fillRect(i * pitch - pitch * 0.2, (2-i) * pitch, pitch * 0.4, pitch * 0.4);
  }
  return ctx.createPattern(tile, 'repeat');
}

export function createPrint() {
  let press, dots, pitch, blockedSource;
  return {
    draw(ctx, video, mirror, frameKey = null) {
      if (!video || video.readyState < 2) return;
      const { width, height } = ctx.canvas;
      const source = video.currentSrc || video.srcObject || video;
      if (blockedSource !== source) {
        try {
          if (press === undefined) press = makePress();
          if (press?.render(ctx, video, mirror, frameKey)) return;
        } catch (error) {
          // Don't taint the main canvas with a CORS-restricted video.
          if (error.name === 'SecurityError') blockedSource = source;
          else {
            press?.destroy();
            press = null;
          }
        }
      }
      if (blockedSource !== source) {
        ctx.save();
        try {
          if (mirror) {
            ctx.translate(width, 0);
            ctx.scale(-1, 1);
          }
          ctx.filter = 'contrast(145%) saturate(185%)';
          ctx.drawImage(video, 0, 0, width, height);
        } catch {
          // Between decodes the underlying video is still visible.
        } finally {
          ctx.restore();
        }
      }
      const step = Math.max(3, Math.round(Math.min(width, height) / 155));
      if (step !== pitch) {
        dots = dotPattern(ctx, step);
        pitch = step;
      }
      ctx.fillStyle = '#ff287019';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = dots;
      ctx.fillRect(0, 0, width, height);
    },
    destroy() {
      press?.destroy();
      press = dots = blockedSource = null;
    },
  };
}
