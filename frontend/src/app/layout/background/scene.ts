/**
 * The animated background (client design prompt): black space lit in electric blue, with small glossy objects
 * floating slowly — ₹ coins, shields, medical crosses and document cards — dark gloss with a blue rim light,
 * soft glow pools and rising sparks. Plain WebGL 1 (no libraries, works offline).
 *
 * Kept light for hospital laptops: ~1.6k triangles, drawn at 30 frames a second, at most 1.5× pixel ratio and
 * 0.8× resolution (the scene is soft anyway). The caller pauses it when the tab is hidden and draws one still
 * frame when animations are off. Colours come from CSS variables (--scene-*) so it follows light/dark.
 */

export interface SceneColours {
  bg: number[];
  body: number[];
  rim: number[];
  glow: number[];
  spark: number[];
  strength: number;
  light: boolean;
}

export interface Scene {
  /** Re-read colours (after a theme change) and redraw. */
  setColours(c: SceneColours): void;
  /** true: animate; false: hold one still frame. */
  setRunning(on: boolean): void;
  /** Called once the first frame is on screen. */
  onReady(cb: () => void): void;
  destroy(): void;
}

const MAX_DPR = 1.5;
const RENDER_SCALE = 0.8;
const FRAME_MS = 1000 / 30;

type Kind = 'coin' | 'shield' | 'cross' | 'doc';

interface Mesh {
  buf: WebGLBuffer;
  count: number;
}

interface Thing {
  kind: Kind;
  x: number;
  y: number;
  z: number;
  scale: number;
  axis: [number, number, number];
  spin: number;
  tilt: number;
  phase: number;
  bob: number;
}

// ─────────────────────────── Shaders ───────────────────────────
const OBJ_VS = `
attribute vec3 aPos; attribute vec3 aNormal; attribute vec2 aUv;
uniform mat4 uProj; uniform mat4 uModel; uniform mat3 uNormalMat;
varying vec3 vNormal; varying vec3 vWorld; varying vec2 vUv;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz; vNormal = uNormalMat * aNormal; vUv = aUv;
  gl_Position = uProj * w;
}`;

const OBJ_FS = `
precision mediump float;
varying vec3 vNormal; varying vec3 vWorld; varying vec2 vUv;
uniform vec3 uBody; uniform vec3 uRim; uniform vec3 uGlow; uniform vec3 uBg;
uniform float uStrength; uniform float uLight; uniform sampler2D uTex;
void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(-vWorld);
  vec3 L1 = normalize(vec3(-0.45, 0.65, 0.6));
  vec3 L2 = normalize(vec3(0.75, -0.35, 0.45));
  float diff = max(dot(N, L1), 0.0) * 0.55 + max(dot(N, L2), 0.0) * 0.22 + 0.28;
  float spec = pow(max(dot(N, normalize(L1 + V)), 0.0), 56.0) + 0.35 * pow(max(dot(N, normalize(L2 + V)), 0.0), 24.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.4);
  vec3 col = uBody * diff;
  col += vec3(1.0) * spec * mix(0.6, 0.35, uLight);
  col += uRim * fres * mix(1.6, 0.9, uLight);
  col += uGlow * pow(max(dot(N, normalize(vec3(0.0, -1.0, 0.35))), 0.0), 2.0) * 0.16;
  float inlay = texture2D(uTex, vUv).a;
  col = mix(col, uRim * mix(1.25, 1.0, uLight) + vec3(0.18) * (1.0 - uLight), inlay * 0.85);
  float fog = smoothstep(9.0, 19.0, -vWorld.z);
  col = mix(col, uBg, fog * 0.8);
  col = mix(uBg, col, uStrength);
  gl_FragColor = vec4(col, 1.0);
}`;

const GLOW_VS = `
attribute vec2 aPos; varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const GLOW_FS = `
precision mediump float;
varying vec2 vUv;
uniform vec2 uAspect; uniform vec3 uRim; uniform vec3 uGlow; uniform float uT; uniform float uAmount;
float pool(vec2 c, float r) { float d = length((vUv - c) * uAspect); return exp(-d * d / (r * r)); }
void main() {
  vec2 a = vec2(0.82 + 0.03 * sin(uT * 0.11), 0.78 + 0.03 * cos(uT * 0.09));
  vec2 b = vec2(0.14 + 0.03 * cos(uT * 0.08), 0.22 + 0.03 * sin(uT * 0.12));
  vec2 c = vec2(0.52 + 0.05 * sin(uT * 0.05), 0.08);
  vec3 col = uRim * pool(a, 0.34) * 0.16 + uGlow * pool(b, 0.30) * 0.10 + uRim * pool(c, 0.26) * 0.07;
  // Tiny per-pixel noise (dither) so the soft glow shows no rings (8-bit colour banding)
  float n = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  col = max(col + n, 0.0);
  float al = clamp(max(col.r, max(col.g, col.b)) * uAmount, 0.0, 1.0);
  gl_FragColor = vec4(col * uAmount, al);
}`;

const SPARK_VS = `
attribute vec4 aSpark; // x, z, speed, seed
uniform mat4 uProj; uniform float uT; uniform float uDpr;
varying float vA;
void main() {
  float y = mod(aSpark.w * 13.0 + uT * aSpark.z, 13.0) - 6.5;
  vec4 p = vec4(aSpark.x + 0.25 * sin(uT * 0.4 + aSpark.w * 6.0), y, aSpark.y, 1.0);
  gl_Position = uProj * p;
  float tw = 0.55 + 0.45 * sin(uT * 2.2 + aSpark.w * 40.0);
  vA = tw * smoothstep(-6.5, -4.5, y) * (1.0 - smoothstep(4.5, 6.5, y));
  gl_PointSize = (2.0 + 2.5 * fract(aSpark.w * 7.0)) * uDpr * (12.0 / -p.z);
}`;

const SPARK_FS = `
precision mediump float;
varying float vA; uniform vec3 uSpark; uniform float uAmount;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d) * vA * uAmount;
  gl_FragColor = vec4(uSpark * a, a);
}`;

// ─────────────────────────── Small maths ───────────────────────────
function perspective(fovY: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}

/** Rotation about a unit axis (Rodrigues) as a 3×3, column-major. */
function rotation(ax: number, ay: number, az: number, angle: number): number[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * ax * ax + c, t * ax * ay + s * az, t * ax * az - s * ay,
    t * ax * ay - s * az, t * ay * ay + c, t * ay * az + s * ax,
    t * ax * az + s * ay, t * ay * az - s * ax, t * az * az + c,
  ];
}

function mul3(a: number[], b: number[]): number[] {
  const r = new Array(9).fill(0);
  for (let c = 0; c < 3; c++) for (let rr = 0; rr < 3; rr++) for (let k = 0; k < 3; k++) r[c * 3 + rr] += a[k * 3 + rr] * b[c * 3 + k];
  return r;
}

// ─────────────────────────── Geometry ───────────────────────────
/** Atlas cells (u0, v0) for the front-face inlay of each kind; back and sides use an empty corner. */
const CELL: Record<Kind, [number, number]> = { coin: [0, 0], shield: [0.5, 0], cross: [0, 0.5], doc: [0.5, 0.5] };
const EMPTY_UV: [number, number] = [0.999, 0.999];

/**
 * Extrudes a closed outline (star-shaped around its centre, counter-clockwise) into a slab of `depth`.
 * Faces are fanned from the centre. `smooth` rounds the side normals (coins); otherwise sides are flat.
 * Layout per vertex: x y z nx ny nz u v.
 */
function extrude(outline: [number, number][], depth: number, kind: Kind, smooth: boolean, half: number): number[] {
  const out: number[] = [];
  const z = depth / 2;
  const [cu, cv] = CELL[kind];
  const uv = (x: number, y: number): [number, number] => [cu + (x / half) * 0.22 + 0.25, cv + (-y / half) * 0.22 + 0.25];
  const v = (x: number, y: number, zz: number, nx: number, ny: number, nz: number, u: number, w: number) => out.push(x, y, zz, nx, ny, nz, u, w);
  const n = outline.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = outline[i];
    const [x2, y2] = outline[(i + 1) % n];
    // front (+z, counter-clockwise) and back (−z, reversed)
    const [u0, w0] = uv(0, 0);
    const [u1, w1] = uv(x1, y1);
    const [u2, w2] = uv(x2, y2);
    v(0, 0, z, 0, 0, 1, u0, w0); v(x1, y1, z, 0, 0, 1, u1, w1); v(x2, y2, z, 0, 0, 1, u2, w2);
    v(0, 0, -z, 0, 0, -1, ...EMPTY_UV); v(x2, y2, -z, 0, 0, -1, ...EMPTY_UV); v(x1, y1, -z, 0, 0, -1, ...EMPTY_UV);
    // side
    let nx1: number, ny1: number, nx2: number, ny2: number;
    if (smooth) {
      const l1 = Math.hypot(x1, y1) || 1;
      const l2 = Math.hypot(x2, y2) || 1;
      [nx1, ny1, nx2, ny2] = [x1 / l1, y1 / l1, x2 / l2, y2 / l2];
    } else {
      const ex = x2 - x1;
      const ey = y2 - y1;
      const l = Math.hypot(ex, ey) || 1;
      nx1 = nx2 = ey / l;
      ny1 = ny2 = -ex / l;
    }
    v(x1, y1, z, nx1, ny1, 0, ...EMPTY_UV); v(x1, y1, -z, nx1, ny1, 0, ...EMPTY_UV); v(x2, y2, -z, nx2, ny2, 0, ...EMPTY_UV);
    v(x1, y1, z, nx1, ny1, 0, ...EMPTY_UV); v(x2, y2, -z, nx2, ny2, 0, ...EMPTY_UV); v(x2, y2, z, nx2, ny2, 0, ...EMPTY_UV);
  }
  return out;
}

function circle(r: number, seg: number): [number, number][] {
  return Array.from({ length: seg }, (_, i) => {
    const a = (i / seg) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  });
}

function roundedRect(w: number, h: number, r: number, seg = 5): [number, number][] {
  const pts: [number, number][] = [];
  const corners: [number, number, number][] = [
    [w / 2 - r, -h / 2 + r, -Math.PI / 2],
    [w / 2 - r, h / 2 - r, 0],
    [-w / 2 + r, h / 2 - r, Math.PI / 2],
    [-w / 2 + r, -h / 2 + r, Math.PI],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  }
  return pts;
}

function shieldOutline(): [number, number][] {
  const pts: [number, number][] = [];
  // pointed bottom → right side → rounded top → left side (counter-clockwise)
  pts.push([0, -1.05]);
  for (let i = 1; i <= 6; i++) {
    const t = i / 6;
    pts.push([0.85 * Math.sin(t * Math.PI * 0.5), -1.05 + 1.55 * t ** 0.85]);
  }
  pts.push([0.86, 0.72], [0.62, 0.86], [0.3, 0.92], [0, 0.95], [-0.3, 0.92], [-0.62, 0.86], [-0.86, 0.72]);
  for (let i = 6; i >= 1; i--) {
    const t = i / 6;
    pts.push([-0.85 * Math.sin(t * Math.PI * 0.5), -1.05 + 1.55 * t ** 0.85]);
  }
  return pts;
}

function crossOutline(a = 0.32, b = 0.95): [number, number][] {
  return [
    [a, -b], [a, -a], [b, -a], [b, a], [a, a], [a, b],
    [-a, b], [-a, a], [-b, a], [-b, -a], [-a, -a], [-a, -b],
  ];
}

/** White-on-transparent inlays: ₹ on coins, a tick on shields, text lines on documents. */
function drawAtlas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 512, 512);
  g.fillStyle = g.strokeStyle = 'white';
  // coin (cell 0,0): ring + ₹
  g.lineWidth = 9;
  g.beginPath();
  g.arc(128, 128, 98, 0, Math.PI * 2);
  g.stroke();
  g.font = 'bold 132px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('₹', 128, 136);
  // shield (cell 0.5,0): tick
  g.lineWidth = 20;
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(330, 130);
  g.lineTo(370, 172);
  g.lineTo(440, 92);
  g.stroke();
  // cross (cell 0,0.5): thin inner outline of the plus
  g.lineWidth = 6;
  g.strokeRect(108, 330, 40, 110);
  g.strokeRect(73, 365, 110, 40);
  // document (cell 0.5,0.5): header bar + lines
  g.fillRect(320, 300, 90, 14);
  for (let i = 0; i < 6; i++) g.fillRect(320, 336 + i * 22, i % 3 === 2 ? 70 : 128, 8);
  return c;
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ─────────────────────────── Scene ───────────────────────────
export function createScene(canvas: HTMLCanvasElement, colours: SceneColours): Scene | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
  if (!gl) return null;

  const compile = (vs: string, fs: string): WebGLProgram | null => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type);
      if (!s || !p) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
      gl.attachShader(p, s);
    }
    if (!p) return null;
    gl.linkProgram(p);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  };
  const objProg = compile(OBJ_VS, OBJ_FS);
  const glowProg = compile(GLOW_VS, GLOW_FS);
  const sparkProg = compile(SPARK_VS, SPARK_FS);
  if (!objProg || !glowProg || !sparkProg) return null;

  // Meshes
  const mesh = (data: number[]): Mesh => {
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    return { buf, count: data.length / 8 };
  };
  const meshes: Record<Kind, Mesh> = {
    coin: mesh(extrude(circle(1, 40), 0.16, 'coin', true, 1)),
    shield: mesh(extrude(shieldOutline(), 0.22, 'shield', false, 1.05)),
    cross: mesh(extrude(crossOutline(), 0.26, 'cross', false, 1)),
    doc: mesh(extrude(roundedRect(1.45, 1.85, 0.14), 0.07, 'doc', false, 0.95)),
  };

  // Inlay texture
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawAtlas());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // Full-screen triangle for the glow pools
  const quad = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  // Sparks: x, z, speed, seed
  const rnd = seeded(20261209);
  const SPARKS = 70;
  const sparkData = new Float32Array(SPARKS * 4);
  for (let i = 0; i < SPARKS; i++) {
    sparkData.set([(rnd() * 2 - 1) * 10, -5 - rnd() * 10, 0.18 + rnd() * 0.35, rnd()], i * 4);
  }
  const sparkBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, sparkBuf);
  gl.bufferData(gl.ARRAY_BUFFER, sparkData, gl.STATIC_DRAW);

  // Objects, mostly towards the edges so the middle of the page stays calm
  const kinds: Kind[] = ['coin', 'shield', 'doc', 'coin', 'cross', 'doc', 'coin', 'shield', 'cross', 'doc', 'coin', 'shield'];
  const things: Thing[] = kinds.map((kind, i) => {
    const side = i % 2 === 0 ? 1 : -1;
    const ax = rnd() * 2 - 1;
    const ay = rnd() * 2 - 1;
    const az = rnd() * 0.6;
    const l = Math.hypot(ax, ay, az) || 1;
    return {
      kind,
      x: side * (2.6 + rnd() * 5.2),
      y: (rnd() * 2 - 1) * 4.2,
      z: -8 - rnd() * 8,
      scale: 0.45 + rnd() * 0.35,
      axis: [ax / l, ay / l, az / l],
      spin: (0.08 + rnd() * 0.16) * (rnd() < 0.5 ? -1 : 1),
      tilt: rnd() * Math.PI * 2,
      phase: rnd() * Math.PI * 2,
      bob: 0.25 + rnd() * 0.45,
    };
  });

  const loc = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
  const U = {
    obj: {
      proj: loc(objProg, 'uProj'), model: loc(objProg, 'uModel'), nmat: loc(objProg, 'uNormalMat'),
      body: loc(objProg, 'uBody'), rim: loc(objProg, 'uRim'), glow: loc(objProg, 'uGlow'), bg: loc(objProg, 'uBg'),
      strength: loc(objProg, 'uStrength'), light: loc(objProg, 'uLight'), tex: loc(objProg, 'uTex'),
    },
    glow: { aspect: loc(glowProg, 'uAspect'), rim: loc(glowProg, 'uRim'), glow: loc(glowProg, 'uGlow'), t: loc(glowProg, 'uT'), amount: loc(glowProg, 'uAmount') },
    spark: { proj: loc(sparkProg, 'uProj'), t: loc(sparkProg, 'uT'), dpr: loc(sparkProg, 'uDpr'), spark: loc(sparkProg, 'uSpark'), amount: loc(sparkProg, 'uAmount') },
  };
  const A = {
    pos: gl.getAttribLocation(objProg, 'aPos'),
    normal: gl.getAttribLocation(objProg, 'aNormal'),
    uv: gl.getAttribLocation(objProg, 'aUv'),
    quad: gl.getAttribLocation(glowProg, 'aPos'),
    spark: gl.getAttribLocation(sparkProg, 'aSpark'),
  };

  let col = colours;
  let running = false;
  let raf = 0;
  let last = 0;
  let t = 0;
  let readyCb: (() => void) | null = null;
  let drewOnce = false;
  let dpr = 1;
  let proj = perspective((40 * Math.PI) / 180, 1, 0.1, 60);

  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR) * RENDER_SCALE;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    proj = perspective((40 * Math.PI) / 180, w / h, 0.1, 60);
  };

  const draw = () => {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const amount = col.light ? 0.55 : 1;

    // 1. Glow pools (premultiplied, behind everything)
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(glowProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(A.quad);
    gl.vertexAttribPointer(A.quad, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(U.glow.aspect, canvas.width / canvas.height, 1);
    gl.uniform3fv(U.glow.rim, col.rim);
    gl.uniform3fv(U.glow.glow, col.glow);
    gl.uniform1f(U.glow.t, t);
    gl.uniform1f(U.glow.amount, amount);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(A.quad);

    // 2. Objects (opaque, depth tested)
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(objProg);
    gl.uniformMatrix4fv(U.obj.proj, false, proj);
    gl.uniform3fv(U.obj.body, col.body);
    gl.uniform3fv(U.obj.rim, col.rim);
    gl.uniform3fv(U.obj.glow, col.glow);
    gl.uniform3fv(U.obj.bg, col.bg);
    gl.uniform1f(U.obj.strength, col.strength);
    gl.uniform1f(U.obj.light, col.light ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(U.obj.tex, 0);
    gl.enableVertexAttribArray(A.pos);
    gl.enableVertexAttribArray(A.normal);
    gl.enableVertexAttribArray(A.uv);
    for (const o of things) {
      const m = meshes[o.kind];
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
      gl.vertexAttribPointer(A.pos, 3, gl.FLOAT, false, 32, 0);
      gl.vertexAttribPointer(A.normal, 3, gl.FLOAT, false, 32, 12);
      gl.vertexAttribPointer(A.uv, 2, gl.FLOAT, false, 32, 24);
      const r = mul3(rotation(o.axis[0], o.axis[1], o.axis[2], o.tilt + t * o.spin), rotation(0, 1, 0, Math.sin(t * 0.3 + o.phase) * 0.5));
      const s = o.scale;
      const y = o.y + Math.sin(t * 0.18 + o.phase) * o.bob;
      const x = o.x + Math.cos(t * 0.11 + o.phase) * 0.25;
      gl.uniformMatrix3fv(U.obj.nmat, false, new Float32Array(r));
      gl.uniformMatrix4fv(U.obj.model, false, new Float32Array([
        r[0] * s, r[1] * s, r[2] * s, 0,
        r[3] * s, r[4] * s, r[5] * s, 0,
        r[6] * s, r[7] * s, r[8] * s, 0,
        x, y, o.z, 1,
      ]));
      gl.drawArrays(gl.TRIANGLES, 0, m.count);
    }
    gl.disableVertexAttribArray(A.pos);
    gl.disableVertexAttribArray(A.normal);
    gl.disableVertexAttribArray(A.uv);

    // 3. Sparks (premultiplied, no depth write)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(sparkProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, sparkBuf);
    gl.enableVertexAttribArray(A.spark);
    gl.vertexAttribPointer(A.spark, 4, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(U.spark.proj, false, proj);
    gl.uniform1f(U.spark.t, t);
    gl.uniform1f(U.spark.dpr, dpr);
    gl.uniform3fv(U.spark.spark, col.spark);
    gl.uniform1f(U.spark.amount, amount);
    gl.drawArrays(gl.POINTS, 0, SPARKS);
    gl.disableVertexAttribArray(A.spark);
    gl.depthMask(true);

    if (!drewOnce) {
      drewOnce = true;
      readyCb?.();
    }
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (now - last < FRAME_MS) return;
    const dt = last ? Math.min(now - last, 100) : FRAME_MS;
    last = now;
    t += dt / 1000;
    draw();
  };

  const start = () => {
    if (raf || !running || document.hidden) return;
    last = 0;
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };

  const onVisibility = () => (document.hidden ? stop() : start());
  const onResize = () => {
    resize();
    if (!raf) draw();
  };
  const onLost = (e: Event) => {
    e.preventDefault();
    stop();
    canvas.style.display = 'none';
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('resize', onResize);
  canvas.addEventListener('webglcontextlost', onLost);

  t = 12; // a pleasant first arrangement for the still frame
  resize();
  draw();

  return {
    setColours(c) {
      col = c;
      if (!raf) draw();
    },
    setRunning(on) {
      running = on;
      if (on) start();
      else {
        stop();
        draw();
      }
    },
    onReady(cb) {
      readyCb = cb;
      if (drewOnce) cb();
    },
    destroy() {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('webglcontextlost', onLost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

/** Reads the --scene-* CSS variables (src/tailwind.css) for the current theme. */
export function readSceneColours(): SceneColours {
  const css = getComputedStyle(document.documentElement);
  const hex = (name: string, fallback: string): number[] => {
    const v = (css.getPropertyValue(name).trim() || fallback).replace('#', '');
    const full = v.length === 3 ? v.split('').map((c) => c + c).join('') : v.slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  };
  return {
    bg: hex('--scene-bg', '#05060a'),
    body: hex('--scene-body', '#0b1220'),
    rim: hex('--scene-rim', '#4c8dff'),
    glow: hex('--scene-glow', '#38bdf8'),
    spark: hex('--scene-spark', '#8db6ff'),
    strength: Number(css.getPropertyValue('--scene-strength').trim() || 1),
    light: document.documentElement.dataset['theme'] === 'light',
  };
}
