/* ===== APP: Ninja Saga runtime. Sections follow the Technical Spec order. ===== */
(function () {
'use strict';
const BUILD = '__BUILD__';
const FILE_SIZE = Number('__SIZE__');
const $ = (s) => document.querySelector(s);
const now = () => performance.now();
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------- tuning tables ---------- */
const PAL = { platTop: '#4b514a', platSide: '#2a302c', lava: '#8a2c0e', basalt: '#1f2421', cyan: '#00f5d4', orange: '#ff9f1c', teal: '#0f3d40', water: '#1c7c86', red: '#d62828', blue: '#3b8fe0', white: '#ffffff', ink: '#0b0d0c' };
const PALDEF = { skyTop: PAL.teal, horizon: PAL.orange, fog: PAL.teal, ground: PAL.basalt, rim: '#ff9f1c', platTop: PAL.platTop, platSide: PAL.platSide, lava: PAL.lava };
const PALNOW = Object.assign({}, PALDEF);
const TINTS = Object.assign({}, Models.TINT_DEF);
const LADDER = [1.5, 1.25, 1.0, 0.85];
const PART_SCALE = [1, 1, 0.5, 0.25];
const TUNE = { downMs: 18.5, upMs: 13.5, outlinePx: 3, fov: 55 };
const UI = { stickR: 56, stickDead: 0.12, slop: 8, stickZoneFrac: 0.4, edge: 44 };
const BTN = [
  { id: 'ATK', bit: Sim.B.ATK, r: 34, label: 'ATK', dx: 62, dy: 56 },
  { id: 'JMP', bit: Sim.B.JMP, r: 28, label: 'JMP', dx: 52, dy: 150 },
  { id: 'DSH', bit: Sim.B.DSH, r: 26, label: 'DSH', dx: 148, dy: 38 },
  { id: 'EAR', bit: Sim.B.EAR, r: 26, label: 'EAR', dx: 150, dy: 112 },
  { id: 'LCK', bit: Sim.B.LCK, r: 24, label: 'LCK', dx: 236, dy: 62 }
];
const DEFAULT_WORLD = 'temple';

/* ---------- math and utilities ---------- */
function hex3(h) { const n = parseInt(h.slice(1), 16); return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); }
function hexRGB(h) { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }
let cosSeed = 1234567;
function cosRand() { cosSeed = (cosSeed * 1664525 + 1013904223) >>> 0; return cosSeed / 4294967296; }
function tryStore(fn, dflt) { try { return fn(); } catch (e) { return dflt; } }

/* ---------- global state ---------- */
let W = innerWidth, H = innerHeight;
let started = false;
const P = new Set(); // pause reasons: rot, vis, audio, gl
const sim = Sim.create(DEFAULT_WORLD);
const CHK = {
  sandbox: null, render: null, touch: null, audio: { fx: 0, hit: 0, music: 0, amb: 0, uw: 0, silent: [], decodeOk: null, state: '' },
  soak: null, orient: { portraitPauses: 0, resizesApplied: 0, resizesSeen: 0, last: '', lateFixes: 0, lowestH: 9999 },
  replay: null, ctxLost: 0, ctxRestored: 0, visHidden: 0, renderRuns: {}
};
const M1 = { reach: null, play: null, cbot: null, perf: null, camMin: 1e9, camClip: 0, lastClip: 0, pre: null, aaVerdict: '' };
const M2 = { combat: null, perf: null, pre: null };
const M3 = { encounter: null, pre: null };
const M4 = { temple: null, pre: null };
const M5 = { boss: null, pre: null };
const TOUCH = { down: 0, maxSim: 0, slideAJ: 0, cancels: 0, edgeCancels: 0, violations: 0, testT0: 0, testEnd: 0, testMax: 0, edgeDrags: 0, edgeDowns: 0, minX0: 1e9, taps: 0, holds: 0, prevN: 0, prevB: 0, result: null };

/* ---------- input ---------- */
const inEl = $('#in');
const owners = new Map();
const held = [0, 0, 0, 0, 0], latch = [false, false, false, false, false];
const SN = { sx: 0, sy: 0, bits: 0, dx: 0, dy: 0 };
let pendDX = 0, pendDY = 0;
const insets = { t: 0, r: 0, b: 0, l: 0 };
const btnPos = BTN.map(() => ({ x: 0, y: 0 }));
const btnEl = [];
const dbgTaps = [];

function readInsets() {
  const p = $('#probe'), cs = getComputedStyle(p);
  insets.t = parseFloat(cs.paddingTop) || 0; insets.r = parseFloat(cs.paddingRight) || 0;
  insets.b = parseFloat(cs.paddingBottom) || 0; insets.l = parseFloat(cs.paddingLeft) || 0;
}
function layoutControls() {
  readInsets();
  const mR = Math.max(44, insets.r), mB = Math.max(44, insets.b), mL = Math.max(44, insets.l);
  const R = W - mR, Bm = H - mB;
  BTN.forEach((b, i) => {
    btnPos[i].x = R - b.dx; btnPos[i].y = Bm - b.dy;
    const e = btnEl[i];
    e.style.width = e.style.height = b.r * 2 + 'px';
    e.style.left = btnPos[i].x - b.r + 'px'; e.style.top = btnPos[i].y - b.r + 'px';
  });
  const hb = $('#hp'); hb.style.left = mL + 'px';
  const br = $('#breath'); br.style.left = mL + 'px';
  UI.edge = Math.max(72, insets.l + 25);
}
function buildControls() {
  const hud = $('#hud');
  BTN.forEach((b) => {
    const e = document.createElement('div'); e.className = 'btn'; e.textContent = b.label; hud.appendChild(e); btnEl.push(e);
  });
}
function btnAt(x, y) {
  let best = -1, bd = 1e9;
  for (let i = 0; i < BTN.length; i++) {
    const d = Math.hypot(x - btnPos[i].x, y - btnPos[i].y);
    if (d <= BTN[i].r + UI.slop && d < bd) { bd = d; best = i; }
  }
  return best;
}
function btnPress(i) { held[i]++; latch[i] = true; btnEl[i].classList.add('on'); }
function btnRelease(i) { if (held[i] > 0) held[i]--; if (held[i] === 0) btnEl[i].classList.remove('on'); }

function stickVec(o) {
  let dx = (o.x - o.ox) / UI.stickR, dy = (o.oy - o.y) / UI.stickR;
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  const m = Math.min(1, len);
  if (m < UI.stickDead) return [0, 0, 0, 0, 0];
  const k = (m - UI.stickDead) / (1 - UI.stickDead) / (m || 1);
  return [dx * k, dy * k, dx, dy, m];
}
function drawStick() {
  const base = $('#stBase'), th = $('#stThumb');
  let so = null; owners.forEach(o => { if (o.kind === 'stick') so = o; });
  if (!so) { base.style.display = th.style.display = 'none'; return; }
  const v = stickVec(so);
  base.style.display = th.style.display = 'block';
  base.style.transform = `translate(${so.ox - UI.stickR}px,${so.oy - UI.stickR}px)`;
  const tx = so.ox + (v[2] || 0) * UI.stickR, ty = so.oy - (v[3] || 0) * UI.stickR;
  th.style.transform = `translate(${tx - 22}px,${ty - 22}px)`;
}
function dropAllPointers() {
  owners.forEach(o => { if (o.kind === 'btn') btnRelease(o.btn); });
  owners.clear(); pendDX = pendDY = 0; drawStick();
}
function onDown(e) {
  e.preventDefault();
  const x = e.clientX, y = e.clientY, t = now();
  if (!started) return;
  if (y < 56 && Math.abs(x - W / 2) < 90) {
    dbgTaps.push(t); while (dbgTaps.length && t - dbgTaps[0] > 2000) dbgTaps.shift();
    if (dbgTaps.length >= 5) { dbgTaps.length = 0; toggleOverlay(); }
    return;
  }
  if (owners.size >= 5 || P.size) return;
  if (TOUCH.result === 'running') { TOUCH.minX0 = Math.min(TOUCH.minX0, x); if (x < UI.edge) TOUCH.edgeDowns++; }
  let o;
  const bi = btnAt(x, y);
  if (bi >= 0) { o = { kind: 'btn', btn: bi, x, y, x0: x, y0: y }; btnPress(bi); }
  else if (x < UI.edge) o = { kind: 'edge', x, y, x0: x, y0: y };
  else if (x < W * UI.stickZoneFrac) o = { kind: 'stick', ox: x, oy: y, x, y, x0: x, y0: y };
  else o = { kind: 'cam', x, y, x0: x, y0: y };
  try { inEl.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
  owners.set(e.pointerId, o);
  TOUCH.down++; TOUCH.maxSim = Math.max(TOUCH.maxSim, owners.size);
  if (TOUCH.result === 'running') TOUCH.testMax = Math.max(TOUCH.testMax, owners.size);
}
function onMove(e) {
  const o = owners.get(e.pointerId); if (!o) return;
  e.preventDefault();
  const x = e.clientX, y = e.clientY;
  if (o.kind === 'cam') { pendDX += x - o.x; pendDY += y - o.y; }
  else if (o.kind === 'btn') {
    const bi = btnAt(x, y);
    if (bi >= 0 && bi !== o.btn) {
      if (BTN[o.btn].id === 'ATK' && BTN[bi].id === 'JMP') TOUCH.slideAJ++;
      btnRelease(o.btn); o.btn = bi; btnPress(bi);
    }
  }
  o.x = x; o.y = y;
}
function onUp(e) {
  const o = owners.get(e.pointerId); if (!o) return;
  e.preventDefault();
  if (o.kind === 'btn') btnRelease(o.btn);
  if (o.kind === 'edge' && Math.hypot(o.x - o.x0, o.y - o.y0) > 40 && TOUCH.result === 'running') TOUCH.edgeDrags++;
  owners.delete(e.pointerId);
  try { inEl.releasePointerCapture(e.pointerId); } catch (er) { /* ignore */ }
}
function onCancel(e) {
  const o = owners.get(e.pointerId); if (!o) return;
  TOUCH.cancels++;
  if (o.x0 < UI.edge + 4 || o.x0 > W - UI.edge - 4) TOUCH.edgeCancels++;
  else if (TOUCH.result === 'running') TOUCH.violations++;
  if (o.kind === 'btn') btnRelease(o.btn);
  owners.delete(e.pointerId);
}
function sample() {
  let sx = 0, sy = 0;
  owners.forEach(o => { if (o.kind === 'stick') { const v = stickVec(o); sx = v[0]; sy = v[1]; } });
  let bits = 0;
  for (let i = 0; i < BTN.length; i++) { if (held[i] > 0 || latch[i]) bits |= BTN[i].bit; latch[i] = false; }
  SN.sx = sx; SN.sy = sy; SN.bits = bits; SN.dx = pendDX; SN.dy = pendDY; pendDX = pendDY = 0;
  return SN;
}
inEl.addEventListener('pointerdown', onDown);
inEl.addEventListener('pointermove', onMove);
inEl.addEventListener('pointerup', onUp);
inEl.addEventListener('pointercancel', onCancel);
['gesturestart', 'gesturechange', 'gestureend', 'contextmenu'].forEach(n => document.addEventListener(n, e => e.preventDefault()));
document.addEventListener('touchmove', e => { if (!e.target.closest || !e.target.closest('.scroll')) e.preventDefault(); }, { passive: false });

/* ---------- renderer, materials and scene ---------- */
let renderer = null, canvas = null, aaOn = true;
const stage = $('#stage');
const camera = new THREE.PerspectiveCamera(TUNE.fov, W / H, 0.1, 300);
const scene = new THREE.Scene();
let ladderStep = 0, floorMode = false, lpm = false;

function webgl2Ok() { try { return !!document.createElement('canvas').getContext('webgl2'); } catch (e) { return false; } }
function makeRenderer(aa) {
  if (canvas) { canvas.remove(); try { renderer.dispose(); } catch (e) { /* ignore */ } }
  canvas = document.createElement('canvas'); canvas.id = 'gl'; stage.appendChild(canvas);
  renderer = new THREE.WebGLRenderer({ canvas, antialias: aa, alpha: false, stencil: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(LADDER[ladderStep]); renderer.setSize(W, H, false);
  renderer.setClearColor(0x0f3d40, 1);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); CHK.ctxLost++; P.add('gl'); updatePause(); });
  canvas.addEventListener('webglcontextrestored', () => { CHK.ctxRestored++; P.delete('gl'); updatePause(); });
  aaOn = aa;
}

const U = {
  uKeyDir: { value: new THREE.Vector3(-0.45, 0.75, 0.5).normalize() },
  uKeyCol: { value: hex3('#ffd9a0') }, uSky: { value: hex3('#2a7a80') }, uGround: { value: hex3('#2b1c14') },
  uRim: { value: hex3('#ff9f1c') }, uFogCol: { value: hex3(PAL.teal) },
  uFogNear: { value: 40 }, uFogFar: { value: 220 }
};
const VERT_TOON = `
attribute vec3 aCol; varying vec3 vN; varying vec3 vCol; varying vec3 vW; varying float vD;
void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz; vN=normalize(mat3(modelMatrix)*normal); vCol=aCol;
 vec4 mv=viewMatrix*wp; vD=-mv.z; gl_Position=projectionMatrix*mv; }`;
const FRAG_TOON = `
precision highp float;
uniform vec3 uKeyDir,uKeyCol,uSky,uGround,uRim,uFogCol,uFlashCol; uniform float uSteps,uFogNear,uFogFar,uRimAmt,uFlash;
varying vec3 vN; varying vec3 vCol; varying vec3 vW; varying float vD;
void main(){ vec3 n=normalize(vN); float ndl=dot(n,uKeyDir)*0.5+0.5;
 float band=min(floor(ndl*uSteps),uSteps-1.0)/(uSteps-1.0); float lit=mix(0.32,1.0,band);
 vec3 hemi=mix(uGround,uSky,n.y*0.5+0.5); vec3 v=normalize(cameraPosition-vW);
 float rim=smoothstep(0.62,0.92,1.0-max(dot(n,v),0.0))*step(0.35,ndl);
 vec3 col=vCol*(uKeyCol*lit*0.85+hemi*0.4)+uRim*rim*uRimAmt;
 col=mix(col,uFlashCol,uFlash);
 float f=clamp((vD-uFogNear)/(uFogFar-uFogNear),0.0,1.0); gl_FragColor=vec4(mix(col,uFogCol,f),1.0); }`;
const VERT_OUT = `
uniform float uPx,uTan; varying float vD;
void main(){ vec4 mv=viewMatrix*modelMatrix*vec4(position,1.0); float d=-mv.z; float w=uPx*2.0*d*uTan/1080.0;
 vec4 mv2=viewMatrix*modelMatrix*vec4(position+normal*w,1.0); vD=d; gl_Position=projectionMatrix*mv2; }`;
const FRAG_OUT = `
precision highp float; uniform vec3 uInk,uFogCol; uniform float uFogNear,uFogFar; varying float vD;
void main(){ float f=clamp((vD-uFogNear)/(uFogFar-uFogNear),0.0,1.0); gl_FragColor=vec4(mix(uInk,uFogCol,f),1.0); }`;
const OUT_U = { uPx: { value: TUNE.outlinePx }, uTan: { value: Math.tan(TUNE.fov * Math.PI / 360) }, uInk: { value: hex3(PAL.ink) }, uFogCol: U.uFogCol, uFogNear: U.uFogNear, uFogFar: U.uFogFar };

const ROLE_FLAGS = [];
function toonMaterial(role, steps, rimAmt) {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT_TOON, fragmentShader: FRAG_TOON,
    uniforms: Object.assign({ uSteps: { value: steps }, uRimAmt: { value: rimAmt }, uFlash: { value: 0 }, uFlashCol: { value: hex3(PAL.white) } }, U)
  });
  m.userData.role = role; return m;
}
const matChar = toonMaterial('storm', 3, 0.45), matEnv = toonMaterial('env', 4, 0.08), matEnemy = toonMaterial('enemy', 3, 0.3);
function makeEnemyMat() { return toonMaterial('enemy', 3, 0.3); }
const FRAG_CUT = FRAG_TOON.replace('uniform vec3 uKeyDir', 'uniform float uFade; uniform vec3 uKeyDir').replace('mix(col,uFogCol,f),1.0)', 'mix(col,uFogCol,f),uFade)');
function cutMaterial() {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT_TOON, fragmentShader: FRAG_CUT, transparent: true,
    uniforms: Object.assign({ uSteps: { value: 4 }, uRimAmt: { value: 0.08 }, uFade: { value: 1 }, uFlash: { value: 0 }, uFlashCol: { value: hex3(PAL.white) } }, U)
  });
  m.userData.role = 'env'; return m;
}
const CUT_ALPHA = 0.18;
const matOutline = new THREE.ShaderMaterial({ vertexShader: VERT_OUT, fragmentShader: FRAG_OUT, uniforms: OUT_U, side: THREE.BackSide });
const BOSS_OUT_U = { uPx: { value: 4 }, uTan: OUT_U.uTan, uInk: OUT_U.uInk, uFogCol: U.uFogCol, uFogNear: U.uFogNear, uFogFar: U.uFogFar };
const matBossOutline = new THREE.ShaderMaterial({ vertexShader: VERT_OUT, fragmentShader: FRAG_OUT, uniforms: BOSS_OUT_U, side: THREE.BackSide });
function colorGeom(geo, hex, role) {
  if (hex.toLowerCase() === PAL.cyan && role !== 'storm' && role !== 'ui') ROLE_FLAGS.push('cyan on ' + role);
  const c = hexRGB(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c[0]; a[i * 3 + 1] = c[1]; a[i * 3 + 2] = c[2]; }
  geo.setAttribute('aCol', new THREE.BufferAttribute(a, 3)); return geo;
}

// Sky dome with painterly clouds
function makeCloudTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 256);
  for (let i = 0; i < 46; i++) {
    const x = cosRand() * 512, y = 40 + cosRand() * 150, rw = 30 + cosRand() * 70, rh = 5 + cosRand() * 12;
    for (const ox of [-512, 0, 512]) {
      g.fillStyle = 'rgba(255,255,255,' + (0.12 + cosRand() * 0.22).toFixed(2) + ')';
      g.beginPath(); g.ellipse(x + ox, y, rw, rh, 0, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; return t;
}
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false,
  uniforms: { uTop: { value: hex3(PAL.teal) }, uHor: { value: hex3(PAL.orange) }, uCloud: { value: makeCloudTexture() } },
  vertexShader: 'varying vec3 vDir; void main(){ vDir=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: `precision highp float; uniform vec3 uTop,uHor; uniform sampler2D uCloud; varying vec3 vDir;
  void main(){ float h=clamp(vDir.y,0.0,1.0); vec3 col=mix(uTop*0.8,uTop*1.3,smoothstep(0.1,0.7,h));
   col=mix(uHor,col,smoothstep(0.0,0.2,h)); float u=atan(vDir.z,vDir.x)/6.2831853+0.5;
   float cl=texture2D(uCloud,vec2(u*2.0,clamp(h*3.0,0.0,1.0))).a; col=mix(col,mix(uHor,vec3(0.55,0.85,0.8),smoothstep(0.0,0.4,h)),cl*0.55*smoothstep(0.02,0.12,h));
   gl_FragColor=vec4(col,1.0); }`
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 24, 12), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);

// M0 field scene
const groundR = [];
function fillGround(g, baseHex) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3), b = hexRGB(baseHex), o = hexRGB(PAL.orange);
  for (let i = 0; i < n; i++) {
    const r = groundR[i], k = 1.0 + r * 0.7, glow = r > 0.9 ? 0.7 : 0;
    a[i * 3] = b[0] * k + o[0] * glow * 0.45; a[i * 3 + 1] = b[1] * k + o[1] * glow * 0.3; a[i * 3 + 2] = b[2] * k + o[2] * glow * 0.1;
  }
  g.setAttribute('aCol', new THREE.BufferAttribute(a, 3));
}
function makeGround() {
  const g = new THREE.PlaneGeometry(200, 200, 50, 50); g.rotateX(-Math.PI / 2);
  for (let i = 0; i < g.attributes.position.count; i++) groundR.push(cosRand());
  fillGround(g, PAL.basalt); return g;
}
const fieldGroup = new THREE.Group(); fieldGroup.visible = false; scene.add(fieldGroup);
const groundGeo = makeGround();
fieldGroup.add(new THREE.Mesh(groundGeo, matEnv));
for (let i = 0; i < 12; i++) {
  const h = 2 + cosRand() * 5, m = new THREE.Mesh(colorGeom(new THREE.BoxGeometry(1.4, h, 1.4), i % 3 ? '#2d332f' : '#3a322c', 'env'), matEnv);
  m.position.set(-30 + i * 6 + cosRand() * 3, h / 2, -9 - cosRand() * 8); fieldGroup.add(m);
}
const fieldDummy = new THREE.Mesh(colorGeom(new THREE.CylinderGeometry(0.5, 0.5, 1.8, 12), '#6b3f2a', 'enemy'), matEnemy);
fieldDummy.position.set(6, 0.9, -3); fieldGroup.add(fieldDummy);
const fieldDummyOut = new THREE.Mesh(fieldDummy.geometry, matOutline); fieldDummyOut.position.copy(fieldDummy.position); fieldGroup.add(fieldDummyOut);

// Dynamic world scene container (renders course, arena, etc. directly from Sim.getWorld)
const worldGroup = new THREE.Group(); scene.add(worldGroup);
const entityGroup = new THREE.Group(); scene.add(entityGroup);
let worldParts = [], cutParts = [], breakMeshes = new Map(), lanternFlames = [], hfGeo = null, entityViews = new Map();

function paintBox(geo, tag, i) {
  const n = geo.attributes.normal, a = geo.attributes.aCol;
  let topHex = tag === 'yard' ? PALNOW.ground : PALNOW.platTop;
  let sideHex = tag === 'camwall' || tag === 'wall' ? '#1b1f1c' : PALNOW.platSide;
  if (tag === 'breakable') { topHex = '#594230'; sideHex = '#423024'; }
  else if (tag === 'pillar') { topHex = '#383d3a'; sideHex = '#232825'; }
  const top = hexRGB(topHex), side = hexRGB(sideHex), crack = hexRGB(PAL.orange);
  const k = 0.92 + (i % 3) * 0.06;
  for (let v = 0; v < n.count; v++) {
    const c = n.getY(v) > 0.5 ? top : side;
    if (tag === 'breakable' && (v % 5 === 0)) a.setXYZ(v, c[0] * 0.6 + crack[0] * 0.45, c[1] * 0.6 + crack[1] * 0.45, c[2] * 0.6 + crack[2] * 0.45);
    else a.setXYZ(v, c[0] * k, c[1] * k, c[2] * k);
  }
  a.needsUpdate = true;
}

function paintHF() {
  if (!hfGeo) return;
  const n = hfGeo.attributes.normal, a = hfGeo.attributes.aCol, b = hexRGB(PALNOW.ground);
  for (let v = 0; v < n.count; v++) { const k = 0.7 + 0.5 * n.getY(v); a.setXYZ(v, b[0] * k, b[1] * k, b[2] * k); }
  a.needsUpdate = true;
}

const lavaMat = toonMaterial('env', 2, 0);
const lavaGeo = new THREE.PlaneGeometry(700, 700).rotateX(-Math.PI / 2);
const lavaMesh = new THREE.Mesh(colorGeom(lavaGeo, PAL.lava, 'env'), lavaMat); lavaMesh.position.y = -36; scene.add(lavaMesh);
function paintLava() { const c = hexRGB(PALNOW.lava), a = lavaGeo.attributes.aCol; for (let v = 0; v < a.count; v++) a.setXYZ(v, c[0], c[1], c[2]); a.needsUpdate = true; }
paintLava();

const waterMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  uniforms: Object.assign({ uTime: { value: 0 }, uCol: { value: hex3(PAL.water) } }, U),
  vertexShader: 'varying vec3 vW; varying float vD; void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz; vec4 mv=viewMatrix*wp; vD=-mv.z; gl_Position=projectionMatrix*mv; }',
  fragmentShader: `precision highp float; uniform float uTime,uFogNear,uFogFar; uniform vec3 uCol,uFogCol; varying vec3 vW; varying float vD;
  void main(){ float w=sin(vW.x*1.6+uTime*2.4)*0.5+cos(vW.z*1.9-uTime*1.8)*0.5;
   vec3 c=mix(uCol*0.85,vec3(0.75,0.92,0.94),smoothstep(0.65,0.98,w)*0.4);
   float f=clamp((vD-uFogNear)/(uFogFar-uFogNear),0.0,1.0); gl_FragColor=vec4(mix(c,uFogCol,f),0.56); }`
});
const lavaVolMat = new THREE.ShaderMaterial({
  uniforms: Object.assign({ uTime: { value: 0 }, uA: { value: hex3(PAL.lava) }, uB: { value: hex3(PAL.orange) } }, U),
  vertexShader: 'varying vec3 vW; varying float vD; void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz; vec4 mv=viewMatrix*wp; vD=-mv.z; gl_Position=projectionMatrix*mv; }',
  fragmentShader: `precision highp float; uniform float uTime,uFogNear,uFogFar; uniform vec3 uA,uB,uFogCol; varying vec3 vW; varying float vD;
  void main(){ float p=sin(vW.x*0.9+uTime*1.8)*cos(vW.z*1.1-uTime*1.4)*0.5+0.5;
   vec3 c=mix(uA,uB,smoothstep(0.25,0.85,p)); float f=clamp((vD-uFogNear)/(uFogFar-uFogNear),0.0,1.0); gl_FragColor=vec4(mix(c,uFogCol,f),1.0); }`
});
const bubbleMat = new THREE.MeshBasicMaterial({ color: 0xbfe8ec, transparent: true, opacity: 0.72, depthWrite: false });
const steamTileMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c, transparent: true, opacity: 0.25, depthWrite: false });
const portalCoreMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false });

function clearGroup(g) { while (g.children.length) g.remove(g.children[0]); }

// Merges an array of indexed/non-indexed BufferGeometries with position, normal, and aCol into a single static mesh (1 draw call per zone)
function mergeGeos(geos) {
  let vTot = 0, iTot = 0;
  for (let g = 0; g < geos.length; g++) {
    vTot += geos[g].attributes.position.count;
    iTot += geos[g].index ? geos[g].index.count : geos[g].attributes.position.count;
  }
  const pos = new Float32Array(vTot * 3), nrm = new Float32Array(vTot * 3), col = new Float32Array(vTot * 3);
  const idx = new Uint32Array(iTot);
  let vOff = 0, iOff = 0;
  for (let g = 0; g < geos.length; g++) {
    const geo = geos[g], p = geo.attributes.position, n = geo.attributes.normal, c = geo.attributes.aCol;
    const vc = p.count;
    pos.set(p.array, vOff * 3); nrm.set(n.array, vOff * 3); col.set(c.array, vOff * 3);
    if (geo.index) {
      const ia = geo.index.array;
      for (let k = 0; k < ia.length; k++) idx[iOff++] = ia[k] + vOff;
    } else {
      for (let k = 0; k < vc; k++) idx[iOff++] = k + vOff;
    }
    vOff += vc;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

let zoneGroups = new Map(), bubbleMeshes = [], steamTileMeshes = [], portalCoreMesh = null;
function getZoneGroup(z) {
  let g = zoneGroups.get(z);
  if (!g) { g = new THREE.Group(); worldGroup.add(g); zoneGroups.set(z, g); }
  return g;
}

function rebuildWorldScene(worldName) {
  clearGroup(worldGroup);
  clearGroup(entityGroup);
  worldParts = []; cutParts = []; breakMeshes = new Map(); lanternFlames = []; hfGeo = null; entityViews = new Map(); zoneGroups = new Map();
  bubbleMeshes = []; steamTileMeshes = []; portalCoreMesh = null;
  fieldGroup.visible = worldName === 'field';
  worldGroup.visible = worldName !== 'field';
  lavaMesh.visible = worldName !== 'field';
  lavaMesh.position.y = worldName === 'temple' ? -36 : -19;
  if (worldName === 'field') return;

  const w = Sim.getWorld(worldName);
  const staticByZone = new Map();
  const pushStatic = (z, geo) => {
    let arr = staticByZone.get(z); if (!arr) { arr = []; staticByZone.set(z, arr); }
    arr.push(geo);
  };
  w.boxes.forEach((b, i) => {
    const geo = colorGeom(new THREE.BoxGeometry(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0), '#808080', 'env');
    paintBox(geo, b.tag, i);
    const cut = Sim.isCut(b);
    const brk = b.tag === 'breakable';
    const seal = b.tag === 'seal';
    if (cut || brk || seal) {
      const m = new THREE.Mesh(geo, cut ? cutMaterial() : matEnv);
      m.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
      m.visible = !b.broken;
      getZoneGroup(b.zone || 0).add(m);
      worldParts.push({ geo, tag: b.tag, i });
      if (cut) cutParts.push({ m, b, fade: 1 });
      if (brk || seal) {
        breakMeshes.set(b.id, m);
        if (brk) {
          const crack = new THREE.Mesh(colorGeom(new THREE.BoxGeometry(b.x1 - b.x0 + 0.08, 0.14, (b.z1 - b.z0) * 0.72), PAL.orange, 'env'), lavaMat);
          crack.rotation.x = 0.42; m.add(crack);
          const crack2 = new THREE.Mesh(colorGeom(new THREE.BoxGeometry(b.x1 - b.x0 + 0.08, 0.12, (b.z1 - b.z0) * 0.55), PAL.orange, 'env'), lavaMat);
          crack2.rotation.x = -0.55; m.add(crack2);
        } else if (seal) {
          const glow = new THREE.Mesh(colorGeom(new THREE.BoxGeometry(b.x1 - b.x0 + 0.08, b.y1 - b.y0, 0.35), PAL.orange, 'env'), lavaMat);
          m.add(glow);
        }
      }
    } else {
      geo.translate((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
      pushStatic(b.zone || 0, geo);
    }
  });

  // Render volumes: teal water planes, scrolling shallow/deep lava, and basalt spike clusters
  (w.volumes || []).forEach((v) => {
    const z = v.zone || 0, vw = v.x1 - v.x0, vh = v.y1 - v.y0, vd = v.z1 - v.z0;
    const cx = (v.x0 + v.x1) * 0.5, cy = (v.y0 + v.y1) * 0.5, cz = (v.z0 + v.z1) * 0.5;
    if (v.kind === 'water') {
      const surf = new THREE.Mesh(new THREE.PlaneGeometry(vw, vd).rotateX(-Math.PI / 2), waterMat);
      surf.position.set(cx, v.y1, cz);
      getZoneGroup(z).add(surf);
      const body = new THREE.Mesh(new THREE.BoxGeometry(vw, vh, vd), waterMat);
      body.position.set(cx, cy, cz);
      getZoneGroup(z).add(body);
    } else if (v.kind === 'lava_shallow' || v.kind === 'lava_deep') {
      const lm = new THREE.Mesh(new THREE.PlaneGeometry(vw, vd).rotateX(-Math.PI / 2), lavaVolMat);
      lm.position.set(cx, v.y1, cz);
      getZoneGroup(z).add(lm);
    } else if (v.kind === 'spike') {
      const cols = Math.max(2, Math.round(vw / 0.85)), rows = Math.max(2, Math.round(vd / 0.85));
      for (let ix = 0; ix < cols; ix++) for (let iz = 0; iz < rows; iz++) {
        const sg = colorGeom(new THREE.ConeGeometry(0.24, vh + 0.15, 5), '#3a3430', 'env');
        sg.translate(v.x0 + (ix + 0.5) * (vw / cols), v.y0 + (vh + 0.15) * 0.5, v.z0 + (iz + 0.5) * (vd / rows));
        pushStatic(z, sg);
      }
    }
  });

  staticByZone.forEach((geos, z) => {
    const merged = mergeGeos(geos);
    getZoneGroup(z).add(new THREE.Mesh(merged, matEnv));
    geos.forEach(g => g.dispose());
  });

  // Air bubble pickups (pale translucent white-teal, never cyan #00f5d4)
  (w.bubbles || []).forEach((bb, idx) => {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(bb.r * 0.62, 1), bubbleMat);
    m.position.set(bb.x, bb.y, bb.z);
    getZoneGroup(bb.zone || 0).add(m);
    bubbleMeshes.push({ m, bb, idx });
  });

  // Mech Hall glowing floor tiles (Zone 6 Steam Vent markers, merged into 1 draw call)
  if (worldName === 'temple') {
    const tileGeos = [];
    for (let tx = 564; tx <= 592; tx += 7) {
      for (let tz = -8; tz <= 8; tz += 8) {
        const tg = colorGeom(new THREE.PlaneGeometry(3.2, 3.2).rotateX(-Math.PI / 2), PAL.orange, 'env');
        tg.translate(tx, -19.94, tz);
        tileGeos.push(tg);
      }
    }
    const mergedTiles = mergeGeos(tileGeos);
    tileGeos.forEach(g => g.dispose());
    const tm = new THREE.Mesh(mergedTiles, steamTileMat);
    getZoneGroup(6).add(tm);
    steamTileMeshes.push(tm);
  }

  // Zone 7 Portal Ring Gate
  if (w.portal) {
    const pg = new THREE.Group();
    pg.position.set(w.portal.x, w.portal.y + 3.2, w.portal.z);
    const ring = new THREE.Mesh(colorGeom(new THREE.TorusGeometry(2.7, 0.38, 8, 24), '#3a3f3c', 'env'), matEnv);
    ring.rotation.y = Math.PI / 2;
    pg.add(ring);
    portalCoreMesh = new THREE.Mesh(new THREE.CircleGeometry(2.35, 20), portalCoreMat);
    portalCoreMesh.rotation.y = Math.PI / 2;
    pg.add(portalCoreMesh);
    getZoneGroup(7).add(pg);
  }

  if (w.hf) {
    const hf = w.hf, W1 = hf.nx + 1, pos = new Float32Array(W1 * (hf.nz + 1) * 3), idx = [];
    for (let j = 0; j <= hf.nz; j++) for (let i = 0; i <= hf.nx; i++) {
      const k = (j * W1 + i) * 3; pos[k] = hf.x0 + i * hf.cell; pos[k + 1] = hf.h[j * W1 + i]; pos[k + 2] = hf.z0 + j * hf.cell;
    }
    for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) { const a = j * W1 + i; idx.push(a, a + W1, a + 1, a + 1, a + W1, a + W1 + 1); }
    hfGeo = new THREE.BufferGeometry(); hfGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); hfGeo.setIndex(idx); hfGeo.computeVertexNormals();
    hfGeo.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    getZoneGroup(w.hf.zone || 0).add(new THREE.Mesh(hfGeo, matEnv));
    paintHF();
  }

  w.cps.forEach((c, idx) => {
    const g = new THREE.Group(); g.position.set(c.x, c.y, c.lantern ? c.z : c.z - 2.6);
    const post = new THREE.Mesh(colorGeom(new THREE.CylinderGeometry(0.08, 0.1, 1.6, 6), '#2a2d2b', 'env'), matEnv); post.position.y = 0.8; g.add(post);
    const lamp = new THREE.Mesh(colorGeom(new THREE.IcosahedronGeometry(0.22, 1), '#5c4b3b', 'env'), matEnv); lamp.position.y = 1.75; g.add(lamp);
    const flame = new THREE.Mesh(colorGeom(new THREE.ConeGeometry(0.2, 0.48, 6), PAL.orange, 'env'), lavaMat); flame.position.y = 2.05;
    flame.visible = !c.lantern;
    g.add(flame);
    getZoneGroup(c.zone || 0).add(g);
    lanternFlames.push({ idx, flame, lantern: !!c.lantern });
  });

  syncEntityViews(0);
}

const _flashWhite = hex3('#ffffff');
const _flashOrange = hex3('#ff9f1c');
const _flashBlue = hex3('#3b8fe0');

// Pooled boss hazard visuals (zero per-frame allocations)
const bossFxGroup = new THREE.Group(); scene.add(bossFxGroup);
const rockPool = [];
const rockMat = toonMaterial('env', 3, 0.08);
const rockGeo = colorGeom(new THREE.DodecahedronGeometry(0.65, 0), '#4a4038', 'env');
const rockShadMat = new THREE.MeshBasicMaterial({ color: 0x0b0d0c, transparent: true, opacity: 0.55, depthWrite: false });
const rockShadGeo = new THREE.CircleGeometry(0.95, 12).rotateX(-Math.PI / 2);
for (let i = 0; i < 6; i++) {
  const rk = new THREE.Mesh(rockGeo, rockMat); rk.visible = false; bossFxGroup.add(rk);
  const sh = new THREE.Mesh(rockShadGeo, rockShadMat); sh.visible = false; bossFxGroup.add(sh);
  rockPool.push({ rk, sh });
}
const teleRingMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c, transparent: true, opacity: 0.52, side: THREE.DoubleSide, depthWrite: false });
const teleRingMesh = new THREE.Mesh(new THREE.RingGeometry(0.82, 1.0, 24).rotateX(-Math.PI / 2), teleRingMat);
teleRingMesh.visible = false; bossFxGroup.add(teleRingMesh);
const coreBeamMat = new THREE.MeshBasicMaterial({ color: 0xffc864, transparent: true, opacity: 0.85, depthWrite: false });
const coreBeamMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 1, 10).rotateX(Math.PI / 2), coreBeamMat);
coreBeamMesh.visible = false; bossFxGroup.add(coreBeamMesh);

function syncEntityViews(alpha) {
  const tSec = now() * 0.001, hasZones = !!sim.w.zones;
  // Zone streaming/culling: only current zone and direct neighbours are visible/rendered
  zoneGroups.forEach((g, z) => {
    g.visible = !hasZones || Math.abs(z - sim.zone) <= 1;
  });
  let activeRing = null;
  for (let i = 0; i < sim.entities.length; i++) {
    const e = sim.entities[i];
    let v = entityViews.get(e.id);
    if (!v) {
      const mdlId = 'mdl_' + e.kind;
      v = Models.makeModel(mdlId, { makeEnemyMat, matOutline, matBossOutline, hexRGB, PAL, ROLE_FLAGS });
      entityGroup.add(v.root);
      entityViews.set(e.id, v);
    }
    const inZoneWindow = !hasZones || Math.abs((e.zone || 0) - sim.zone) <= 1;
    v.root.visible = e.alive && inZoneWindow;
    if (!v.root.visible) continue;
    v.root.position.set(lerp(e.px, e.x, alpha), lerp(e.py, e.y, alpha), lerp(e.pz, e.z, alpha));
    v.root.rotation.y = e.pyaw + Sim.wrapPi(e.yaw - e.pyaw) * alpha;
    if (e.flash > 0) {
      v.mat.uniforms.uFlashCol.value.copy(_flashWhite);
      v.mat.uniforms.uFlash.value = Math.min(1, e.flash / 4);
    } else if (e.teleFlash > 0) {
      v.mat.uniforms.uFlashCol.value.copy(e.teleCol === '#3b8fe0' ? _flashBlue : _flashOrange);
      v.mat.uniforms.uFlash.value = e.teleFlash * 0.55;
    } else {
      v.mat.uniforms.uFlash.value = 0;
    }
    if (e.ringTele) activeRing = e.ringTele;
    Models.animateEntity(v, e, tSec);
  }
  // Boss hazard pools: falling rocks + floor shadows, telegraph ring, core beam
  for (let i = 0; i < rockPool.length; i++) {
    const rp = rockPool[i], rk = sim.fallingRocks[i];
    if (rk) {
      rp.rk.visible = true; rp.rk.position.set(rk.x, rk.y + 0.5, rk.z);
      const sc = rk.landed ? Math.max(0.15, rk.debrisT / 45) : 1;
      rp.rk.scale.setScalar(sc);
      rp.sh.visible = !rk.landed; rp.sh.position.set(rk.x, rk.groundY + 0.04, rk.z);
    } else {
      rp.rk.visible = false; rp.sh.visible = false;
    }
  }
  if (activeRing) {
    teleRingMesh.visible = true;
    teleRingMesh.position.set(activeRing.x, activeRing.y, activeRing.z);
    teleRingMesh.scale.setScalar(activeRing.r);
    teleRingMat.opacity = 0.4 + Math.sin(tSec * 18) * 0.2;
  } else teleRingMesh.visible = false;
  if (sim.coreBeam) {
    const cb = sim.coreBeam;
    coreBeamMesh.visible = true;
    coreBeamMesh.position.set(cb.ox + Math.sin(cb.yaw) * cb.len * 0.5, cb.oy, cb.oz + Math.cos(cb.yaw) * cb.len * 0.5);
    coreBeamMesh.rotation.y = cb.yaw;
    coreBeamMesh.scale.set(1 + Math.sin(tSec * 30) * 0.15, 1 + Math.sin(tSec * 30) * 0.15, cb.len);
  } else coreBeamMesh.visible = false;

  breakMeshes.forEach((m, boxId) => {
    const b = sim.w.boxes[boxId];
    if (b) m.visible = !b.broken;
  });
  for (let i = 0; i < lanternFlames.length; i++) {
    const lf = lanternFlames[i];
    if (lf.lantern) {
      const lit = !!sim.lanternLit[lf.idx];
      lf.flame.visible = lit;
      if (lit) lf.flame.scale.setScalar(0.9 + Math.sin(tSec * 12 + lf.idx) * 0.14);
    }
  }
  for (let i = 0; i < bubbleMeshes.length; i++) {
    const b = bubbleMeshes[i];
    const ready = (sim.bubbleCd[b.idx] || 0) === 0;
    b.m.visible = ready;
    if (ready) {
      b.m.position.y = b.bb.y + Math.sin(tSec * 2.8 + b.idx * 1.7) * 0.18;
      b.m.scale.setScalar(0.92 + Math.sin(tSec * 4.2 + b.idx) * 0.08);
    }
  }
  steamTileMat.opacity = sim.steamActive ? (0.55 + Math.sin(tSec * 14) * 0.25) : 0.18;
  if (portalCoreMesh) {
    portalCoreMesh.rotation.z = tSec * 1.4;
    portalCoreMat.opacity = sim.portalOpen ? (0.72 + Math.sin(tSec * 5) * 0.15) : 0.25;
  }
}

function segHitsBox(px, py, pz, qx, qy, qz, b, pad) {
  let t0 = 0, t1 = 1; const o = [px, py, pz], d = [qx - px, qy - py, qz - pz], lo = [b.x0 - pad, b.y0 - pad, b.z0 - pad], hi = [b.x1 + pad, b.y1 + pad, b.z1 + pad];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) { if (o[a] < lo[a] || o[a] > hi[a]) return false; continue; }
    let a1 = (lo[a] - o[a]) / d[a], a2 = (hi[a] - o[a]) / d[a]; if (a1 > a2) { const x = a1; a1 = a2; a2 = x; }
    if (a1 > t0) t0 = a1; if (a2 < t1) t1 = a2; if (t0 > t1) return false;
  }
  return true;
}
function updateCutaways(dt) {
  if (!cutParts.length) return;
  const k = Math.min(1, dt / 1000 * 8), cp = camera.position, sp = storm.position;
  for (const c of cutParts) {
    const want = segHitsBox(cp.x, cp.y, cp.z, sp.x, sp.y + 1.2, sp.z, c.b, 0.6) ? CUT_ALPHA : 1;
    c.fade += (want - c.fade) * k;
    c.m.material.uniforms.uFade.value = c.fade; c.m.material.depthWrite = c.fade > 0.99;
  }
}

// M0 stress group (~98k tris, 120 draw calls)
const stress = new THREE.Group(); stress.visible = false; scene.add(stress);
for (let i = 0; i < 100; i++) {
  const m = new THREE.Mesh(colorGeom(new THREE.IcosahedronGeometry(0.6, 6), i % 4 === 0 ? '#5a3a24' : '#3a403c', 'env'), matEnv);
  m.position.set(-8 + (i % 10) * 1.8, 0.7 + (Math.floor(i / 10) % 3) * 0.15, -4 - Math.floor(i / 10) * 1.8); m.frustumCulled = false; stress.add(m);
}
for (let i = 0; i < 8; i++) {
  const m = new THREE.Mesh(colorGeom(new THREE.BoxGeometry(0.8, 1.2 + i * 0.2, 0.8), '#3a322c', 'env'), matEnv);
  m.position.set(-10 + i * 3, 0.6 + i * 0.1, -22); m.frustumCulled = false; stress.add(m);
}

// Storm rig via makeModel('mdl_storm')
const RIG = Models.makeModel('mdl_storm', { matChar, matOutline, hexRGB, PAL, ROLE_FLAGS });
const storm = RIG.root; scene.add(storm);
const POSE = Object.assign({}, Models.POSE0);
const ANIM = { clip: 'idle_loop', t: 0, ph: 0 };
const CLIP_LEN = { jump: 0.22, land: 0.18, double_jump: 0.36, wall_kick: 0.2, cast_needle: 0.12 };

function pickClip(s) {
  const since = (ev) => (s.step - ev) / 60;
  if (s.boulderCharging) return 'cast_boulder';
  if (s.needleCast > 0) return 'cast_needle';
  if (s.atkKind) return s.atkKind;
  if (s.wallRun > 0) return 'wall_run_loop';
  if (s.dash > 0) return s.grounded ? 'dash' : 'air_dash';
  if (s.inWater) return 'swim_loop';
  if (!s.grounded) {
    if (since(s.evKick) < 0.2) return 'wall_kick';
    if (since(s.evDJump) < 0.36) return 'double_jump';
    if (since(s.evJump) < 0.22 && s.vy > 0) return 'jump';
    return 'fall_loop';
  }
  if (since(s.evLand) < 0.18) return 'land';
  return Math.hypot(s.vx, s.vz) > 0.6 ? 'run_loop' : 'idle_loop';
}

function animateStorm(dt) {
  const s = sim, speed = Math.hypot(s.vx, s.vz), name = pickClip(s);
  if (name !== ANIM.clip) { ANIM.clip = name; ANIM.t = 0; }
  else if (s.hitstop === 0) ANIM.t += dt;
  if (s.hitstop === 0) ANIM.ph += dt * (5 + speed * 1.1);

  const wx = -s.wnx * Math.cos(s.yaw) + s.wnz * Math.sin(s.yaw);
  let p = Math.min(1, ANIM.t / (CLIP_LEN[name] || 1));
  if (s.atkKind && Sim.ATK[s.atkKind]) {
    const def = Sim.ATK[s.atkKind];
    p = clamp(s.atkFrame / (def.startup + def.active + def.recovery), 0, 1);
  }
  const ctx = { ph: ANIM.ph, speed, p, wallSide: wx > 0 ? 1 : -1 };
  const fn = Models.CLIPS[name] || Models.CLIPS.idle_loop;
  const tgt = Object.assign({}, Models.POSE0, fn(ANIM.t, ctx));
  const k = (name === 'double_jump' || s.atkKind) ? 1 : 1 - Math.exp(-dt * 22);
  for (const key in Models.POSE0) POSE[key] += (tgt[key] - POSE[key]) * (key === 'flip' ? 1 : k);
  RIG.hips.position.y = 0.92 + POSE.bob;
  RIG.body.rotation.set(POSE.lean + POSE.flip, POSE.twist, POSE.roll);
  RIG.head.rotation.x = POSE.head;
  RIG.armL.rotation.set(POSE.armL, 0, POSE.armLz); RIG.armR.rotation.set(POSE.armR, 0, POSE.armRz);
  RIG.legL.rotation.x = POSE.legL; RIG.legR.rotation.x = POSE.legR;
  const sp = Math.min(1, speed / 7), rise = clamp(-s.vy * 0.04, 0, 0.6), now1 = performance.now() * 0.001;
  RIG.tail.rotation.x = -0.9 + 0.95 * sp + rise;
  for (let i = 0; i < RIG.segs.length; i++) RIG.segs[i].rotation.set(Math.sin(now1 * 9 - i * 1.1) * 0.12 * (0.3 + sp) - 0.1, Math.sin(now1 * 6 - i) * 0.08 * sp, 0);
  // Invulnerability flicker
  storm.visible = s.invuln === 0 || ((s.invuln >> 1) & 1) === 0;
}

const shadowMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: {}, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'precision highp float; varying vec2 vUv; void main(){ float d=length(vUv-0.5)*2.0; gl_FragColor=vec4(0.0,0.0,0.0,0.45*(1.0-smoothstep(0.5,1.0,d))); }' });
const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4).rotateX(-Math.PI / 2), shadowMat); blob.position.y = 0.02; blob.renderOrder = 1; scene.add(blob);

// VFX & Audio instances
const vfx = VFX.create({ scene, hexRGB, hex3, PAL, cosRand, matChar });
const audio = AudioEng.create({
  clamp, cosRand, chkAudio: CHK.audio,
  onInterrupt: (st) => { if (started && (st === 'interrupted' || st === 'suspended') && !P.has('audio') && !P.has('vis')) { P.add('audio'); updatePause(); } }
});

/* ---------- ladder, loop and metrics ---------- */
const M = { ring: new Float32Array(30), ri: 0, rn: 0, avg: 16.7, sd: 0, max: 0, simMs: 0, renderMs: 0, fps: 60, calls: 0, tris: 0, maxSeen: 0 };
let lastT = 0, acc = 0, skipToggle = false, lastChange = 0, upCount = 0, floorUntil = 0, retryStamp = 0, stepsThisFrame = 0;
const ladderLog = [];
function setLadder(i) {
  ladderStep = i; renderer.setPixelRatio(LADDER[i]); lastChange = now(); upCount = 0;
  vfx.setAmbientScale(PART_SCALE[i]);
  ladderLog.push([now(), i, floorMode ? 'floor' : '']);
  if (CHK.soak && CHK.soak.t0 && now() - CHK.soak.t0 > 60000) CHK.soak.changes++;
}
function enterFloor(ms) { floorMode = true; floorUntil = now() + ms; if (ladderStep !== 3) setLadder(3); else lastChange = now(); ladderLog.push([now(), 3, 'enter floor']); }
function pushInterval(dt) {
  M.ring[M.ri] = dt; M.ri = (M.ri + 1) % 30; if (M.rn < 30) M.rn++;
  let s = 0, q = 0; for (let i = 0; i < M.rn; i++) s += M.ring[i]; M.avg = s / M.rn;
  for (let i = 0; i < M.rn; i++) q += (M.ring[i] - M.avg) * (M.ring[i] - M.avg); M.sd = Math.sqrt(q / M.rn);
  M.fps = 1000 / M.avg; if (dt > M.max) M.max = dt; if (dt > M.maxSeen) M.maxSeen = dt;
}
function ladderUpdate() {
  const t = now();
  if (M.rn < 30 || rep.bot || rep.play) return;
  if (lpm) { if (M.avg < 24) { lpm = false; floorMode = false; } return; }
  if (t - lastChange < 4000) { upCount = 0; return; }
  if (floorMode) { if (t >= floorUntil) { floorMode = false; retryStamp = t; lastChange = t; M.rn = 0; ladderLog.push([t, 3, 'retry']); } return; }
  if (M.avg > TUNE.downMs) {
    if (ladderStep === 0 && M.avg > 30 && M.avg < 37 && M.sd < 3 && (M.simMs + M.renderMs) < 10) { lpm = true; floorMode = true; ladderLog.push([t, 0, 'low power mode']); return; }
    if (ladderStep < 3) setLadder(ladderStep + 1);
    else { enterFloor(retryStamp && t - retryStamp < 5000 ? 30000 : 10000); }
    upCount = 0;
  } else if (M.avg < TUNE.upMs) { if (++upCount >= 180 && ladderStep > 0) setLadder(ladderStep - 1); } else upCount = 0;
}

const rep = { kind: 'user', world: 'field', pilot: false, rec: false, play: false, bot: false, arenaStress: false, data: [], i: 0, recHash: '', botStart: 0, botN: 0, botExpect: '', maxInt: 0, maxAt: 0, fr: 0, status: '' };
function stepOnce() {
  let snap;
  if (rep.play) snap = rep.data[rep.i++];
  else if (rep.bot) snap = Sim.scripted(sim.step, SN, sim);
  else if (rep.pilot) snap = Sim.pilot(sim, SN);
  else if (rep.arenaStress) {
    // Automated combat loop for 60 s M2 arena stress test with full particle load
    const p = sim.step % 90;
    SN.sx = Math.cos(sim.step * 0.04) * 0.5; SN.sy = Math.sin(sim.step * 0.04) * 0.5;
    SN.bits = (p === 2 ? Sim.B.LCK : 0) | (p === 10 || p === 22 || p === 36 ? Sim.B.ATK : 0) | (p === 55 ? Sim.B.DSH : 0) | (p >= 64 && p < 68 ? Sim.B.EAR : 0);
    SN.dx = SN.dy = 0; snap = SN;
  } else snap = sample();

  if (rep.rec) rep.data.push({ sx: snap.sx, sy: snap.sy, bits: snap.bits, dx: snap.dx, dy: snap.dy });
  Sim.step(sim, snap);
  for (let i = 0; i < sim.events.length; i++) {
    const ev = sim.events[i];
    vfx.handleEvent(ev);
    audio.handleEvent(ev);
    if (ev.type === 'death') triggerDeathFade();
    if (ev.type === 'lantern' && ev.bed) audio.crossfadeBed(ev.bed);
    if (ev.type === 'portal_clear' && !rep.play && !rep.bot) showEndScreen();
  }
  if (sim.needles < TOUCH.prevN) TOUCH.prevN = sim.needles; if (sim.boulders < TOUCH.prevB) TOUCH.prevB = sim.boulders;
  if (!rep.play && !rep.bot && !rep.pilot && TOUCH.result === 'running') { TOUCH.taps += sim.needles - TOUCH.prevN; TOUCH.holds += sim.boulders - TOUCH.prevB; }
  TOUCH.prevN = sim.needles; TOUCH.prevB = sim.boulders;
  if (rep.pilot && sim.finishStep) Sim.reset(sim, 'course');
  if (rep.play && rep.i >= rep.data.length) finishReplay();
  else if (rep.bot && sim.step >= rep.botN) finishBot();
}

function showEndScreen() {
  const sec = Math.floor(sim.step / 60), m = Math.floor(sec / 60), s = String(sec % 60).padStart(2, '0');
  const killed = sim.entities.filter(e => !e.alive).length;
  $('#endStats').textContent = `Time ${m}:${s} · Deaths ${sim.deaths} · Enemies defeated ${killed}/${sim.entities.length}`;
  $('#end').style.display = 'flex';
}

function triggerDeathFade() {
  const f = $('#fade');
  f.style.opacity = '1';
  clearTimeout(triggerDeathFade.t);
  triggerDeathFade.t = setTimeout(() => { f.style.opacity = '0'; }, 320);
}

function stopReplayModes() { rep.rec = rep.play = rep.bot = rep.pilot = rep.arenaStress = false; }
function setWorld(name) {
  Sim.reset(sim, name);
  vfx.clearDecals();
  $('#end').style.display = 'none';
  skyMat.uniforms.uTop.value.copy(hex3(PALNOW.skyTop));
  skyMat.uniforms.uHor.value.copy(hex3(PALNOW.horizon));
  U.uFogCol.value.copy(hex3(PALNOW.fog));
  rebuildWorldScene(name);
  camera.position.set(sim.cx, sim.cy, sim.cz);
}
function startRec() { stopReplayModes(); setWorld(sim.world); rep.kind = 'user'; rep.world = sim.world; rep.data = []; rep.rec = true; rep.status = 'recording'; }
function stopRec() { if (!rep.rec) return; rep.rec = false; rep.recHash = Sim.hash(sim); rep.status = 'recorded ' + rep.data.length + ' steps'; }
function startReplay() { if (!rep.data.length || rep.rec) { rep.status = 'nothing recorded'; return; } stopReplayModes(); setWorld(rep.world); rep.i = 0; rep.maxInt = 0; rep.maxAt = 0; rep.fr = 0; rep.play = true; rep.status = 'replaying'; }

function finishReplay() {
  rep.play = false; const h = Sim.hash(sim);
  if (rep.kind === 'course') {
    const ok = h === rep.recHash && !sim.nan && sim.respawns === 0 && sim.finishStep > 0 && rep.maxInt <= 50 && sim.camClip === 0;
    M1.cbot = { pass: ok, same: h === rep.recHash, nan: sim.nan, falls: sim.respawns, finish: sim.finishStep, gaps: sim.gapDone.filter(Boolean).length, gapsAll: sim.gapDone.length, maxInt: Math.round(rep.maxInt), maxAt: rep.maxAt, steps: rep.data.length, camMin: sim.camMin, camClip: sim.camClip, armMin: sim.armMin, armRate: sim.armRate };
    rep.status = 'course replay ' + (ok ? 'PASS' : 'FAIL'); finished('Course replay finished: ' + (ok ? 'PASS' : 'FAIL') + '.'); return;
  }
  if (rep.kind === 'combat') {
    const pre = M2.pre;
    const same = h === pre.hash;
    const ok = pre.pass && same && !sim.nan;
    M2.combat = Object.assign({}, pre, { same, browserPass: ok, maxInt: Math.round(rep.maxInt), maxAt: rep.maxAt });
    rep.status = 'combat replay ' + (ok ? 'PASS' : 'FAIL');
    finished('M2 Combat replay finished: ' + (ok ? 'PASS' : 'FAIL') + '.'); return;
  }
  if (rep.kind === 'colonnade') {
    const pre = M3.pre;
    const same = h === pre.hash;
    const ok = pre.pass && same && !sim.nan;
    M3.encounter = Object.assign({}, pre, { same, browserPass: ok, maxInt: Math.round(rep.maxInt), maxAt: rep.maxAt, calls: M.calls, tris: M.tris });
    rep.status = 'colonnade replay ' + (ok ? 'PASS' : 'FAIL');
    finished('M3 Colonnade encounter finished: ' + (ok ? 'PASS' : 'FAIL') + '.'); return;
  }
  if (rep.kind === 'temple') {
    const pre = M4.pre;
    const same = h === pre.hash;
    const ok = pre.pass && same && !sim.nan;
    M4.temple = Object.assign({}, pre, { same, browserPass: ok, maxInt: Math.round(rep.maxInt), maxAt: rep.maxAt, calls: M.calls, tris: M.tris });
    rep.status = 'temple replay ' + (ok ? 'PASS' : 'FAIL');
    finished('M4 Ruined Temple playthrough finished: ' + (ok ? 'PASS' : 'FAIL') + '.'); return;
  }
  if (rep.kind === 'boss') {
    const pre = M5.pre;
    const same = h === pre.hash;
    const ok = pre.pass && same && !sim.nan;
    M5.boss = Object.assign({}, pre, { same, browserPass: ok, maxInt: Math.round(rep.maxInt), maxAt: rep.maxAt, calls: M.calls, tris: M.tris });
    rep.status = 'boss replay ' + (ok ? 'PASS' : 'FAIL');
    finished('M5 Bosses & Portal replay finished: ' + (ok ? 'PASS' : 'FAIL') + '.'); return;
  }
  const ok = h === rep.recHash && !sim.nan && sim.respawns === 0 && rep.maxInt <= 50;
  CHK.replay = { kind: 'recorded', pass: ok, same: h === rep.recHash, nan: sim.nan, kill: sim.respawns, maxInt: Math.round(rep.maxInt), maxAt: rep.maxAt, steps: rep.data.length };
  rep.status = 'replay ' + (ok ? 'PASS' : 'FAIL');
}
function startBot() { stopReplayModes(); setWorld('field'); rep.kind = 'user'; rep.bot = true; rep.botStart = 0; rep.botN = 1800; rep.maxInt = 0; rep.maxAt = 0; rep.fr = 0; rep.botExpect = Sim.runScripted(rep.botN).hash; rep.status = 'bot running'; }
function finishBot() {
  rep.bot = false; const h = Sim.hash(sim), ok = h === rep.botExpect && !sim.nan && sim.respawns === 0 && rep.maxInt <= 50;
  CHK.replay = { kind: 'scripted bot', pass: ok, same: h === rep.botExpect, nan: sim.nan, kill: sim.respawns, maxInt: Math.round(rep.maxInt), maxAt: rep.maxAt, steps: rep.botN };
  rep.status = 'bot ' + (ok ? 'PASS' : 'FAIL');
}
function courseRec() {
  if (!M1.pre) { const r = Sim.runPilot(7000); M1.pre = { rec: r.rec, hash: r.hash, steps: r.rec.length, ok: !!r.s.finishStep }; }
  return M1.pre;
}
function startCourseReplay() {
  stopReplayModes(); const pre = courseRec();
  setWorld('course');
  rep.kind = 'course'; rep.data = pre.rec; rep.recHash = pre.hash; rep.i = 0; rep.maxInt = 0; rep.maxAt = 0; rep.fr = 0; rep.play = true; rep.status = 'course replay running'; closeOverlay();
}
function startCombatReplay() {
  stopReplayModes();
  M2.pre = Sim.runCombatTest();
  setWorld('arena');
  rep.kind = 'combat'; rep.data = M2.pre.rec; rep.recHash = M2.pre.hash; rep.i = 0; rep.maxInt = 0; rep.maxAt = 0; rep.fr = 0; rep.play = true; rep.status = 'combat replay running'; closeOverlay();
}
function startColonnadeReplay() {
  stopReplayModes();
  M3.pre = Sim.runColonnadeTest();
  setWorld('colonnade');
  rep.kind = 'colonnade'; rep.data = M3.pre.rec; rep.recHash = M3.pre.hash; rep.i = 0; rep.maxInt = 0; rep.maxAt = 0; rep.fr = 0; rep.play = true; rep.status = 'colonnade replay running'; closeOverlay();
}
function startTempleReplay() {
  stopReplayModes();
  M4.pre = Sim.runTempleBot();
  setWorld('temple_m4');
  rep.kind = 'temple'; rep.data = M4.pre.rec; rep.recHash = M4.pre.hash; rep.i = 0; rep.maxInt = 0; rep.maxAt = 0; rep.fr = 0; rep.play = true; rep.status = 'temple replay running'; closeOverlay();
}
function startBossReplay() {
  stopReplayModes();
  M5.pre = Sim.runBossAndPortalTest();
  setWorld('temple');
  sim.x = sim.px = 500; sim.y = sim.py = -20; sim.z = sim.pz = 0; sim.cp = 4; sim.lanternLit[3] = true; sim.zone = 4; Sim.snapCam(sim);
  rep.kind = 'boss'; rep.data = M5.pre.rec; rep.recHash = M5.pre.hash; rep.i = 0; rep.maxInt = 0; rep.maxAt = 0; rep.fr = 0; rep.play = true; rep.status = 'boss replay running'; closeOverlay();
}
function startArenaPerf() {
  stopReplayModes(); setWorld('arena'); floorMode = false; lpm = false; if (ladderStep !== 0) setLadder(0);
  rep.arenaStress = true; M2.perf = { t0: now(), done: false, sum: 0, n: 0, worst: 0, floorFrames: 0, fps: 0, pass: false }; M.rn = 0; closeOverlay();
}
function restartCourse() { stopReplayModes(); setWorld('course'); M1.lastClip = 0; closeOverlay(); }
function restartArena() { stopReplayModes(); setWorld('arena'); closeOverlay(); }
function restartColonnade() { stopReplayModes(); setWorld('colonnade'); closeOverlay(); }
function restartTemple() { stopReplayModes(); setWorld('temple'); closeOverlay(); }
function measureReach() {
  toast('Measuring the jump arc. This takes a few seconds.');
  setTimeout(() => { const t0 = now(); M1.reach = Sim.measure(); M1.reach.ms = Math.round(now() - t0); renderOverlay(true); toast('Measured in ' + M1.reach.ms + ' ms: ' + (M1.reach.pass ? 'PASS' : 'FAIL') + '.'); }, 60);
}
function startCoursePerf() {
  stopReplayModes(); setWorld('course'); floorMode = false; lpm = false; if (ladderStep !== 0) setLadder(0);
  rep.pilot = true; M1.perf = { t0: now(), done: false, sum: 0, n: 0, worst: 0, floorFrames: 0, fps: 0, pass: false }; M.rn = 0; closeOverlay();
}

// HUD state cache (DOM writes only when changed)
const HUD_CACHE = { hpPct: -1, breathVis: false, breathSec: -1, breathOff: -1, breathLow: false, vigOp: -1, uw: false, lastBeat: 0, bossVis: false, bossName: '', bossPct: -1 };
const _projV = new THREE.Vector3();
const _zoneRim = new THREE.Vector3();
const _zoneFog = new THREE.Vector3();
const _portalTop = hex3('#24a8b0');
const _portalHor = hex3('#ff9f1c');
const _portalFog = hex3('#208b91');

function updateHud() {
  const pct = Math.round((sim.hp / sim.maxHp) * 200) / 200; // 0.5% steps
  if (pct !== HUD_CACHE.hpPct) {
    HUD_CACHE.hpPct = pct;
    $('#hp i').style.transform = `scaleX(${clamp(pct, 0, 1)})`;
  }
  // Boss HP bar
  let activeBoss = null;
  for (let i = 0; i < sim.entities.length; i++) {
    const e = sim.entities[i];
    if (!e.alive) continue;
    if ((e.kind === 'rival' && sim.rivalStarted) || (e.kind === 'mech' && sim.mechStarted)) { activeBoss = e; break; }
  }
  const bossVis = !!activeBoss;
  if (bossVis !== HUD_CACHE.bossVis) { HUD_CACHE.bossVis = bossVis; $('#bossHp').style.display = bossVis ? 'block' : 'none'; }
  if (activeBoss) {
    const bn = activeBoss.kind === 'rival'
      ? `RIVAL FIGHTER · ${activeBoss.stance.toUpperCase()}`
      : `MECH ZOMBIE${activeBoss.phase === 2 ? ' · PHASE 2' : ''}`;
    if (bn !== HUD_CACHE.bossName) { HUD_CACHE.bossName = bn; $('#bossName').textContent = bn; }
    const bp = Math.round((activeBoss.hp / activeBoss.maxHp) * 200) / 200;
    if (bp !== HUD_CACHE.bossPct) { HUD_CACHE.bossPct = bp; $('#bossHp .bar i').style.transform = `scaleX(${clamp(bp, 0, 1)})`; }
  }
  // Breath ring + low-breath dark teal vignette (last 5 s) + underwater audio filter
  const showBreath = sim.submerged || sim.breath < Sim.T.breathMax - 0.05;
  if (showBreath !== HUD_CACHE.breathVis) {
    HUD_CACHE.breathVis = showBreath;
    $('#breath').style.display = showBreath ? 'flex' : 'none';
  }
  if (showBreath) {
    const sec = Math.ceil(sim.breath);
    if (sec !== HUD_CACHE.breathSec) { HUD_CACHE.breathSec = sec; $('#breathNum').textContent = String(sec); }
    const off = Math.round(119.38 * (1 - clamp(sim.breath / Sim.T.breathMax, 0, 1)) * 2) / 2;
    if (off !== HUD_CACHE.breathOff) { HUD_CACHE.breathOff = off; $('#breath circle.fg').setAttribute('stroke-dashoffset', String(off)); }
    const low = sim.breath <= 5;
    if (low !== HUD_CACHE.breathLow) { HUD_CACHE.breathLow = low; $('#breath').classList.toggle('low', low); }
  }
  const vig = (sim.submerged && sim.breath <= 5) ? Math.round((1 - sim.breath / 5) * 20) / 100 : 0;
  if (vig !== HUD_CACHE.vigOp) { HUD_CACHE.vigOp = vig; $('#vig').style.opacity = String(vig); }
  if (sim.submerged !== HUD_CACHE.uw) { HUD_CACHE.uw = sim.submerged; audio.setUnderwater(sim.submerged); }
  if (sim.submerged && sim.breath <= 5 && now() - HUD_CACHE.lastBeat > 750) { HUD_CACHE.lastBeat = now(); audio.playHeartbeat(); }

  const lm = $('#lock');
  let targetPos = null;
  if (sim.lock) {
    if (sim.world === 'field') targetPos = fieldDummy.position;
    else {
      const lt = Sim.getEntity(sim, sim.lockId);
      if (lt && lt.alive) { _projV.set(lt.x, lt.y + lt.h * 0.65, lt.z); targetPos = _projV; }
    }
  }
  if (targetPos) {
    if (targetPos !== _projV) _projV.copy(targetPos);
    _projV.project(camera);
    if (_projV.z < 1 && Math.abs(_projV.x) < 1.1 && Math.abs(_projV.y) < 1.1) {
      lm.style.display = 'block';
      lm.style.transform = `translate(${(_projV.x * 0.5 + 0.5) * W - 15}px,${(0.5 - _projV.y * 0.5) * H - 15}px)`;
    } else lm.style.display = 'none';
  } else lm.style.display = 'none';
}

function renderFrame(alpha, dt) {
  const s = sim, tSec = now() * 0.001;
  waterMat.uniforms.uTime.value = tSec;
  lavaVolMat.uniforms.uTime.value = tSec;

  // Portal reveal: blend dusk sky + fog to bright orange & teal over 5 s after Mech Zombie falls
  if (s.portalOpen) {
    const pt = clamp(s.portalTimer / 5, 0, 1);
    skyMat.uniforms.uTop.value.copy(hex3(PALNOW.skyTop)).lerp(_portalTop, pt);
    skyMat.uniforms.uHor.value.copy(hex3(PALNOW.horizon)).lerp(_portalHor, pt);
    U.uFogCol.value.lerp(_portalFog, Math.min(1, dt * 0.004));
    U.uRim.value.lerp(_portalHor, Math.min(1, dt * 0.004));
  } else if (s.w.zones && s.w.zones[s.zone]) {
    // Smooth per-zone rim & fog color transition inside the Ruined Temple
    const zd = s.w.zones[s.zone], zf = Math.min(1, dt * 0.003);
    const rc = hexRGB(zd.rim), fc = hexRGB(zd.fog);
    _zoneRim.set(rc[0], rc[1], rc[2]); _zoneFog.set(fc[0], fc[1], fc[2]);
    U.uRim.value.lerp(_zoneRim, zf);
    U.uFogCol.value.lerp(_zoneFog, zf);
  }

  storm.position.set(lerp(s.px, s.x, alpha), lerp(s.py, s.y, alpha), lerp(s.pz, s.z, alpha));
  storm.rotation.y = s.pyaw + Sim.wrapPi(s.yaw - s.pyaw) * alpha;
  animateStorm(dt / 1000);
  blob.position.x = storm.position.x; blob.position.z = storm.position.z;
  blob.visible = !s.inWater;
  const hs = clamp(1 - Math.max(0, storm.position.y - s.safeY) * 0.18, 0.35, 1); blob.scale.set(hs, 1, hs);

  camera.position.set(lerp(s.pcx, s.cx, alpha) + s.shakeX, lerp(s.pcy, s.cy, alpha) + s.shakeY, lerp(s.pcz, s.cz, alpha));
  camera.lookAt(lerp(s.ptx, s.tx, alpha) + s.shakeX * 0.4, lerp(s.pty, s.ty, alpha) + s.shakeY * 0.4, lerp(s.ptz, s.tz, alpha));
  audio.updateListener(camera);

  syncEntityViews(alpha);
  vfx.syncProjectiles(s, alpha);
  updateCutaways(dt);
  sky.position.copy(camera.position); lavaMesh.position.x = s.x; lavaMesh.position.z = s.z;
  vfx.update(dt / 1000, s.tx, s.tz, now());
  OUT_U.uPx.value = TUNE.outlinePx;
  updateHud();

  const t0 = now();
  renderer.render(scene, camera);
  M.renderMs = lerp(M.renderMs, now() - t0, 0.1);
  M.calls = renderer.info.render.calls; M.tris = renderer.info.render.triangles;
}

function frame(t) {
  requestAnimationFrame(frame);
  if (!started || P.size) { lastT = 0; return; }
  if (floorMode && !lpm) { skipToggle = !skipToggle; if (skipToggle) return; }
  if (!lastT) { lastT = t; return; }
  const dt = t - lastT; lastT = t;
  pushInterval(dt);
  if (rep.play || rep.bot) { rep.fr++; if (rep.fr > 10 && dt > rep.maxInt) { rep.maxInt = dt; rep.maxAt = rep.fr; } }
  acc += Math.min(dt, 100) / 1000;
  const s0 = now(); let n = 0;
  while (acc >= Sim.STEP && n < 4) { stepOnce(); acc -= Sim.STEP; n++; }
  if (acc >= Sim.STEP) acc = 0;
  M.simMs = lerp(M.simMs, now() - s0, 0.1); stepsThisFrame = n;
  renderFrame(acc / Sim.STEP, dt);
  drawStick();
  ladderUpdate();
  if (sim.world === 'course') {
    if (sim.camMin < M1.camMin) M1.camMin = sim.camMin;
    if (sim.camClip < M1.lastClip) M1.lastClip = 0;
    M1.camClip += sim.camClip - M1.lastClip; M1.lastClip = sim.camClip;
    if (sim.finishStep && !M1.play && !rep.play && !rep.bot && !rep.pilot) M1.play = { time: sim.finishStep / 60, falls: sim.respawns, jumps: sim.jumps, gaps: sim.gapDone.filter(Boolean).length, all: sim.gapDone.length };
  }
  updateInfo(t);
  testTick();
  if (CHK.orient.last === '') CHK.orient.last = W + 'x' + H;
}

/* ---------- viewport, pause and lifecycle ---------- */
let resizeTimer = 0;
function viewSize() {
  const w = innerWidth; let h = innerHeight;
  if (navigator.standalone === true && w > h) {
    const sh = Math.min(screen.width, screen.height), sw = Math.max(screen.width, screen.height);
    if (h < sh && sh - h <= 60 && Math.abs(w - sw) <= 60) h = sh;
  }
  return [w, h];
}
function viewDiag() {
  const de = document.documentElement, vv = window.visualViewport;
  return `inner ${innerWidth}x${innerHeight}, client ${de.clientWidth}x${de.clientHeight}, visual ${vv ? Math.round(vv.width) + 'x' + Math.round(vv.height) : 'n/a'}, screen ${screen.width}x${screen.height}, used ${W}x${H}, lowest inner height ${CHK.orient.lowestH === 9999 ? '-' : CHK.orient.lowestH}, late size fixes ${CHK.orient.lateFixes}, insets ${insets.t}/${insets.r}/${insets.b}/${insets.l}`;
}
function applyResize(boot) {
  if (boot === undefined) CHK.orient.resizesSeen++;
  const [nw, nh] = viewSize();
  document.documentElement.style.setProperty('--vh', nh + 'px');
  const portrait = nh > nw;
  if (portrait && !P.has('rot')) { P.add('rot'); CHK.orient.portraitPauses++; }
  if (!portrait && P.has('rot')) { P.delete('rot'); lastT = 0; acc = 0; dropAllPointers(); }
  if (Math.abs(nw - W) >= 2 || Math.abs(nh - H) >= 2) {
    W = nw; H = nh; CHK.orient.resizesApplied++; CHK.orient.last = W + 'x' + H;
    if (boot === 'poll') CHK.orient.lateFixes++;
    if (renderer) renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.updateProjectionMatrix();
    vfx.pMat.uniforms.uScale.value = H / (2 * Math.tan(TUNE.fov * Math.PI / 360));
    layoutControls();
  }
  updatePause();
}
function onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => applyResize(), 100); }
addEventListener('resize', onResize); addEventListener('orientationchange', onResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
setInterval(() => {
  if (innerWidth > innerHeight && innerHeight < CHK.orient.lowestH) CHK.orient.lowestH = innerHeight;
  const [w, h] = viewSize();
  if (Math.abs(w - W) >= 2 || Math.abs(h - H) >= 2) applyResize('poll');
}, 400);
function updatePause() {
  const rot = P.has('rot');
  $('#rot').style.display = rot ? 'flex' : 'none';
  $('#tap').style.display = (!rot && P.size && started) ? 'flex' : 'none';
  if (P.size) { lastT = 0; acc = 0; }
}
$('#tap').addEventListener('pointerup', async (e) => {
  e.preventDefault(); P.delete('vis'); P.delete('audio');
  try { if (audio.A.ctx) await audio.A.ctx.resume(); } catch (er) { /* ignore */ }
  lastT = 0; acc = 0; dropAllPointers(); updatePause();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { CHK.visHidden++; if (started) { P.add('vis'); try { audio.A.ctx && audio.A.ctx.suspend(); } catch (e) { /* ignore */ } updatePause(); } } });
addEventListener('pagehide', () => { if (started) { P.add('vis'); updatePause(); } });

/* ---------- copy check, palette, tints, tuning and overlay ---------- */
function runCopyCheck() {
  const strings = [
    document.title, $('#start h1').textContent, $('#subtitle').textContent,
    $('#playBtn').textContent, $('#testBtn').textContent, $('#rot').textContent, $('#tap').textContent,
    $('#end h1').textContent, $('#replayBtn').textContent
  ];
  const sentinel = new RegExp('__' + 'BUILD__|undefined|\\bNaN\\b');
  const bad = strings.filter(s => !s || sentinel.test(s));
  return { pass: bad.length === 0, checked: strings.length, bad };
}

const ov = $('#ov'), banner = $('#banner'), bannerText = $('#bt'), toastEl = $('#toast');
let ovTouch = false, ovHold = 0, ovOpen = false, ovTab = 'guide', reportText = '', lastBanner = '', bannerAt = 0;
function openOverlay(tab) { if (tab) ovTab = tab; ovOpen = true; ov.style.display = 'flex'; renderOverlay(true); }
function closeOverlay() { ovOpen = false; ov.style.display = 'none'; }
function toggleOverlay() { if (ovOpen) closeOverlay(); else openOverlay(); }
function toast(msg) { toastEl.textContent = msg; toastEl.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => { toastEl.style.display = 'none'; }, 4000); }
function f1(v) { return (Math.round(v * 100) / 100).toString(); }

const TUNERS = [
  ['gravity', () => Sim.T.gravity, (v) => { Sim.T.gravity = v; }, 1, 28],
  ['run speed', () => Sim.T.runSpeed, (v) => { Sim.T.runSpeed = v; }, 0.5, 7],
  ['jump speed', () => Sim.T.jumpV, (v) => { Sim.T.jumpV = v; }, 0.2, 11.1],
  ['double jump speed', () => Sim.T.djumpV, (v) => { Sim.T.djumpV = v; }, 0.2, 9.5],
  ['jump hold gravity', () => Sim.T.holdMul, (v) => { Sim.T.holdMul = v; }, 0.02, 0.846],
  ['air-dash speed', () => Sim.T.dashSpeed, (v) => { Sim.T.dashSpeed = v; }, 1, 20],
  ['wall-run speed', () => Sim.T.wallSpeed, (v) => { Sim.T.wallSpeed = v; }, 0.5, 6],
  ['earth hold (steps)', () => Sim.T.earthHold, (v) => { Sim.T.earthHold = Math.max(4, v); }, 1, 15],
  ['camera distance (m)', () => Sim.T.camDist, (v) => { Sim.T.camDist = v; }, 0.5, 9],
  ['camera settle (s)', () => Sim.T.camSettle, (v) => { Sim.T.camSettle = Math.max(0.05, v); }, 0.02, 0.2],
  ['outline px', () => TUNE.outlinePx, (v) => { TUNE.outlinePx = Math.max(0.5, v); }, 0.5, 3],
  ['ladder down ms', () => TUNE.downMs, (v) => { TUNE.downMs = v; }, 0.5, 18.5],
  ['ladder up ms', () => TUNE.upMs, (v) => { TUNE.upMs = v; }, 0.5, 13.5]
];
const PALLABEL = { skyTop: 'Sky top', horizon: 'Horizon glow', fog: 'Fog', ground: 'Yard and slope', rim: 'Rim light', platTop: 'Platform top', platSide: 'Platform side', lava: 'Pit glow' };
const PALAPPLY = {
  skyTop(h) { skyMat.uniforms.uTop.value.copy(hex3(h)); },
  horizon(h) { skyMat.uniforms.uHor.value.copy(hex3(h)); },
  fog(h) { U.uFogCol.value.copy(hex3(h)); },
  ground(h) { fillGround(groundGeo, h); paintHF(); worldParts.forEach(p => paintBox(p.geo, p.tag, p.i)); },
  rim(h) { U.uRim.value.copy(hex3(h)); },
  platTop() { worldParts.forEach(p => paintBox(p.geo, p.tag, p.i)); },
  platSide() { worldParts.forEach(p => paintBox(p.geo, p.tag, p.i)); },
  lava() { paintLava(); }
};
function palSave() { tryStore(() => localStorage.setItem('ns_pal', JSON.stringify(PALNOW)), 0); }
function palLoad() {
  const j = tryStore(() => localStorage.getItem('ns_pal'), null); if (!j) return;
  let o = null; try { o = JSON.parse(j); } catch (e) { return; }
  Object.keys(PALNOW).forEach(k => { if (o && /^#[0-9a-f]{6}$/i.test(o[k] || '')) { PALNOW[k] = o[k]; PALAPPLY[k](o[k]); } });
}
function tintSave() { tryStore(() => localStorage.setItem('ns_tints', JSON.stringify(TINTS)), 0); }
function tintLoad() {
  const j = tryStore(() => localStorage.getItem('ns_tints'), null); if (!j) return;
  let o = null; try { o = JSON.parse(j); } catch (e) { return; }
  ['wrap', 'scarf', 'armor'].forEach(k => { if (o && /^#[0-9a-f]{6}$/i.test(o[k] || '')) TINTS[k] = o[k]; });
  RIG.applyTints(TINTS);
}
function palText() { return Object.keys(PALNOW).map(k => PALLABEL[k] + ' ' + PALNOW[k]).join(', '); }
function palChanges() { return Object.keys(PALNOW).filter(k => PALNOW[k].toLowerCase() !== PALDEF[k].toLowerCase()).map(k => PALLABEL[k] + ' ' + PALNOW[k]); }
function tuneChanges() { return TUNERS.filter(t => Math.abs(t[1]() - t[4]) > 1e-9).map(t => t[0] + ' = ' + f1(t[1]())); }

function touchTicks() {
  const tc = TOUCH;
  return [['3 fingers at once', tc.testMax >= 3], ['slide ATK to JMP', tc.slideAJ > 0], ['tap EAR', tc.taps > 0], ['hold EAR', tc.holds > 0], ['edge swipe', tc.edgeDrags > 0]];
}

function checkRows() {
  const R = [];
  const m5b = M5.boss;
  R.push(['m5boss', 'M5 Bosses & Portal', m5b ? (m5b.browserPass ? 'PASS' : 'FAIL') : 'PENDING', m5b ? `rival killed ${m5b.rivalKilled}, rival reset ${m5b.rivalResetOk}, swap ${m5b.stanceSwapSeen}f, mech killed ${m5b.mechKilled}, phase2+2xcore ${m5b.mechPhase2Ok}, mech reset ${m5b.mechResetOk}, portal ${m5b.portalReached}, same ${m5b.same}, ${m5b.calls} draws, ${m5b.tris} tris` : '']);
  const m4t = M4.temple;
  R.push(['m4temple', 'M4 Ruined Temple bot', m4t ? (m4t.browserPass ? 'PASS' : 'FAIL') : 'PENDING', m4t ? `lanterns ${m4t.lanternsReached}/5, swim1 spare ${m4t.swim1Spare}s, swim2 spare ${m4t.swim2Spare}s, bubbles ${m4t.bubblesGot}/2, rats ${m4t.ratsTotal}, soldiers ${m4t.soldiersTotal}, same ${m4t.same}, ${m4t.calls} draws, ${m4t.tris} tris` : '']);
  const m3e = M3.encounter;
  R.push(['m3enc', 'M3 Colonnade encounter', m3e ? (m3e.browserPass ? 'PASS' : 'FAIL') : 'PENDING', m3e ? `rat tele ${m3e.ratTelegraph}f, soldier tele/rec ${m3e.soldierTelegraph}/${m3e.soldierRecover}f, invuln ${m3e.invulnObserved}f, stun ${m3e.heavyStunObserved}f, rats cleared ${m3e.ratsKilledByNeedle}/3, boulder stagger ${m3e.soldierStaggeredByBoulder}, persist ${m3e.persistAfterRespawnOk}, same ${m3e.same}, ${m3e.calls} draws, ${m3e.tris} tris` : '']);
  const mc = M2.combat;
  R.push(['m2combat', 'M2 Combat replay', mc ? (mc.browserPass ? 'PASS' : 'FAIL') : 'PENDING', mc ? `frames ${mc.framesOk}, combo dmg ${mc.d1Damage}/36, needle tap latency ${mc.needleTapLatency} steps, wall broken ${mc.wallBreakOk}, heavy stagger ${mc.heavyStaggered}, lock acq/cyc/rel ${mc.lockAcquireOk}/${mc.lockCycleOk}/${mc.lockReleaseOk}, same hash ${mc.same}, NaN ${mc.nan}` : '']);
  const mp = M2.perf;
  R.push(['m2perf', 'M2 Arena 60 fps', mp ? (mp.done ? (mp.stopped ? 'PENDING' : (mp.pass ? 'PASS' : 'FAIL')) : 'RUNNING') : 'PENDING', mp && mp.done && !mp.stopped ? `average ${f1(mp.fps)} fps, slowest ladder step ${mp.worst + 1}, floor frames ${mp.floorFrames}, ${M.calls} draws, ${M.tris} tris` : '']);
  const rc = M1.reach;
  R.push(['reach', 'M1 Jump arc', rc ? (rc.pass ? 'PASS' : 'FAIL') : 'PENDING', rc ? `tap apex ${rc.arcTap.apex} m, held ${rc.arcHold.apex} m; gaps single ${rc.single} m, double ${rc.double} m, dash ${rc.dash} m; wall margin ${rc.wallMargin}` : '']);
  const pl = M1.play;
  R.push(['play', 'M1 Course play', pl ? (pl.gaps === pl.all ? 'PASS' : 'FAIL') : 'PENDING', pl ? `finished in ${f1(pl.time)} s, falls ${pl.falls}, gaps ${pl.gaps}/${pl.all}` : '']);
  const cb = M1.cbot;
  R.push(['cbot', 'M1 Course replay', cb ? (cb.pass ? 'PASS' : 'FAIL') : 'PENDING', cb ? `${cb.steps} steps, same ${cb.same}, finish ${cb.finish ? 'yes' : 'no'}, gaps ${cb.gaps}/${cb.gapsAll}, falls ${cb.falls}, clip ${cb.camClip}, armMin ${f1(cb.armMin)} m, armRate ${f1(cb.armRate)} m/s` : '']);
  const zoomOk = !cb || (cb.armMin >= 6 && cb.armRate <= 12);
  R.push(['cam', 'M1 Camera', M1.camMin < 1e8 ? (M1.camClip === 0 && zoomOk ? 'PASS' : 'FAIL') : 'PENDING', M1.camMin < 1e8 ? `closest solid ${f1(M1.camMin)} m, clip steps ${M1.camClip}` : '']);
  const pf = M1.perf;
  R.push(['perf', 'M1 Course 60 fps', pf ? (pf.done ? (pf.stopped ? 'PENDING' : (pf.pass ? 'PASS' : 'FAIL')) : 'RUNNING') : 'PENDING', pf && pf.done && !pf.stopped ? `average ${f1(pf.fps)} fps, slowest step ${pf.worst + 1}, floor ${pf.floorFrames}` : '']);
  const sb = CHK.sandbox;
  R.push(['sandbox', 'M0 Sandbox', sb ? (sb.pass ? 'PASS' : 'FAIL') : 'PENDING', sb ? `WebGL2 ${sb.gl2}, Three.js r${sb.rev}, Pointer Events ${sb.pe}, audio ${sb.ac}, page ${(sb.size / 1e6).toFixed(2)} MB` : '']);
  const r = CHK.render;
  R.push(['render', 'M0 Rendering', r ? (r.done ? (r.stopped ? 'PENDING' : (r.pass ? 'PASS' : 'FAIL')) : 'RUNNING') : 'PENDING', r && r.done && !r.stopped ? `average ${f1(r.fps)} fps, step ${r.worst + 1}, floor ${r.floorFrames}, ${r.calls} draws, ${r.tris} tris` : '']);
  const tc = TOUCH;
  R.push(['touch', 'M0 Touch', tc.result === 'running' ? 'RUNNING' : (tc.result || 'PENDING'), `max fingers ${tc.testMax || tc.maxSim}, slide ATK->JMP ${tc.slideAJ}, taps ${tc.taps}, holds ${tc.holds}, edge swipes ${tc.edgeDrags}`]);
  const au = CHK.audio, audAudit = AudioEng.creditsAudit(), done = au.state === 'running' && au.decodeOk && au.fx > 0 && au.hit > 0 && au.music > 0 && au.amb > 0 && au.uw > 0;
  R.push(['audio', 'M0 Audio', done ? 'PASS' : 'PENDING', `context ${au.state || 'off'}, decode ${au.decodeOk}, embedded ${audAudit.embedded}, placeholders ${audAudit.placeholders}`]);
  const so = CHK.soak;
  R.push(['soak', 'M0 Soak', so ? (so.done ? (so.stopped ? 'PENDING' : (so.pass ? 'PASS' : 'FAIL')) : 'RUNNING') : 'PENDING', so ? `changes ${so.changes}, reload ${so.reload}` : '']);
  const o = CHK.orient;
  R.push(['orient', 'M0 Orientation', o.portraitPauses > 0 && o.resizesApplied > 0 ? 'SEEN' : 'PENDING', `upright pauses ${o.portraitPauses}, resizes ${o.resizesApplied}, size ${o.last}`]);
  const rp = CHK.replay;
  R.push(['replay', 'M0 Replay', rp ? (rp.pass ? 'PASS' : 'FAIL') : 'PENDING', rp ? `${rp.kind}, ${rp.steps} steps, same ${rp.same}, NaN ${rp.nan}, falls ${rp.kill}` : rep.status]);
  return R;
}

function buildReport() {
  const cc = runCopyCheck(), aud = AudioEng.creditsAudit();
  const lines = [
    'Ninja Saga ' + BUILD + ' report',
    `Three.js r${THREE.REVISION}, page ${(FILE_SIZE / 1e6).toFixed(2)} MB, screen ${W}x${H}, ladder step ${ladderStep + 1}${floorMode ? ' (30 fps floor)' : ''}, cyan flags ${ROLE_FLAGS.length}, copy check ${cc.pass ? 'PASS' : 'FAIL'}, audio placeholders ${aud.placeholders}`
  ];
  checkRows().forEach(l => lines.push(l[1] + ': ' + l[2] + (l[3] ? ' | ' + l[3] : '')));
  lines.push('View: ' + viewDiag());
  lines.push('Storm tints: wrap ' + TINTS.wrap + ', scarf ' + TINTS.scarf + ', armor ' + TINTS.armor);
  const pc = palChanges(), tc = tuneChanges();
  lines.push('Palette changes: ' + (pc.length ? pc.join(', ') : 'none'));
  lines.push('Tuning changes: ' + (tc.length ? tc.join(', ') : 'none'));
  return lines.join('\n');
}
function doCopy() {
  reportText = buildReport();
  const finish = (good) => {
    if (good) toast('Report copied.');
    else { toast('Copy blocked. Select All and Copy from the box below.'); openOverlay('guide'); const ta = ov.querySelector('textarea'); if (ta) { ta.focus(); ta.select(); } }
  };
  try { navigator.clipboard.writeText(reportText).then(() => finish(true), () => finish(false)); } catch (e) { finish(false); }
}

function ticked(n) { return (n > 0 ? '&#10003; ' : ''); }
function renderOverlay(force) {
  if (!ovOpen) return;
  ov.classList.toggle('narrow', ovTab !== 'guide');
  const tabs = ['guide', 'stats', 'palette', 'tune'].map(t => `<button data-tab="${t}" class="${t === ovTab ? 'sel' : ''}">${t}</button>`).join('') +
    '<button data-act="copy" class="go">Copy report</button><button data-act="close">&times;</button>';
  let body = '';
  const R = checkRows(), S = {}; R.forEach(r => { S[r[0]] = r; });
  const badge = (k) => `<b class="${S[k][2]}">${S[k][2]}</b>`;
  const detail = (k) => S[k][3] ? `<small>${S[k][3]}</small>` : '';
  if (ovTab === 'guide') {
    const au = CHK.audio; reportText = buildReport();
    body = `<div class="scroll">
<p class="intro"><b>Worlds &amp; Warps.</b> Play the full Ruined Temple or jump straight to any milestone testbed or boss arena.</p>
<div class="row wrap"><button data-act="temple">Ruined Temple (Full)</button><button data-act="warprival">Warp: Rival</button><button data-act="warpmech">Warp: Mech Zombie</button><button data-act="warpswim">Warp: Crypts Swim</button></div>
<div class="row wrap"><button data-act="colonnade">M3 Colonnade</button><button data-act="arena">M2 Dummy Arena</button><button data-act="cplay">M1 Test Course</button><button data-act="field">M0 Field</button></div>
<div class="step">${badge('m5boss')} <b>M5-1 &middot; Bosses &amp; Portal replay</b><p>Defeats Rival Fighter (220 HP, Water/Fire stances, 40f swap, bridge seals) and Mech Zombie (600 HP, 90f invulnerable Phase 2 roar, 2x back core, Steam Vent, Chain Combo, Core Beam), verifies boss reset on death, and enters the Portal.</p>
<div class="row wrap"><button data-act="m5boss">Run M5 replay</button></div>${detail('m5boss')}</div>
<div class="step">${badge('m4temple')} <b>M4-1 &middot; Ruined Temple playthrough</b><p>Traverses all 8 zones from Gate Approach to Mech Hall entrance, lights all 5 proximity lanterns, verifies 40 m and 72 m swims with 2 air bubbles, hazards, and zone streaming budgets.</p>
<div class="row wrap"><button data-act="m4temple">Run M4 replay</button></div>${detail('m4temple')}</div>
<div class="step">${badge('m3enc')} <b>M3-1 &middot; Colonnade encounter replay</b><p>Fights 2 Zombie Foot-Soldiers and 3 Plague Rats end to end. Checks exact telegraph frames (18f rat crouch, 30f soldier raise, 24f recover), Earth Needle rat clear, Earth Boulder soldier stagger, and defeated persistence after respawn.</p>
<div class="row wrap"><button data-act="m3enc">Run M3 replay</button></div>${detail('m3enc')}</div>
<div class="step">${badge('m2combat')} <b>M2-1 &middot; Combat feel replay</b><p>Verifies exact frame data for all 5 attacks, lock-on acquire/cycle/release, Earth Needle tap latency, Earth Boulder wall break and heavy stagger.</p>
<div class="row wrap"><button data-act="m2combat">Run M2 replay</button></div>${detail('m2combat')}</div>
<div class="step">${badge('m2perf')} <b>M2-2 &middot; Arena 60 fps</b><div class="row wrap"><button data-act="m2perf">Start 60 s test</button></div>${detail('m2perf')}</div>
<div class="step">${badge('reach')} <b>M1-1 &middot; Jump arc</b><div class="row wrap"><button data-act="reach">Measure</button></div>${detail('reach')}</div>
<div class="step">${badge('cbot')} <b>M1-3 &middot; Course replay</b><div class="row wrap"><button data-act="creplay">Run course replay</button></div>${detail('cbot')}</div>
<div class="step">${badge('cam')} <b>M1-4 &middot; Camera</b>${detail('cam')}</div>
<div class="step">${badge('perf')} <b>M1-5 &middot; Course 60 fps</b><div class="row wrap"><button data-act="cperf">Start 60 s test</button></div>${detail('perf')}</div>
<div class="step">${badge('sandbox')} <b>M0 &middot; Sandbox &amp; Regression</b><div class="row wrap"><button data-act="render">Render 60 s</button><button data-act="touch">Touch 60 s</button><button data-act="bot">Field bot</button><button data-act="soak">15 min soak</button></div>${detail('sandbox')}${detail('replay')}</div>
<div class="step">${badge('audio')} <b>M0 &middot; Audio</b><div class="row wrap"><button data-act="fx">${ticked(au.fx)}Effect</button><button data-act="hit">${ticked(au.hit)}Hit layers</button><button data-act="music">${ticked(au.music)}Music</button><button data-act="amb">${ticked(au.amb)}Ambience</button><button data-act="uw">${ticked(au.uw)}Underwater</button></div>${detail('audio')}</div>
<textarea readonly rows="7">${reportText.replace(/</g, '&lt;')}</textarea></div>`;
  } else if (ovTab === 'stats') {
    let ow = []; owners.forEach(o => ow.push(o.kind + (o.kind === 'btn' ? ':' + BTN[o.btn].id : '')));
    const pc = vfx.counts();
    const zName = sim.w.zones && sim.w.zones[sim.zone] ? sim.w.zones[sim.zone].name : '-';
    body = `<pre>build ${BUILD}  Three r${THREE.REVISION}
fps ${f1(M.fps)}  interval ${f1(M.avg)} ms  max ${f1(M.max)}
sim ${f1(M.simMs)} ms  render cpu ${f1(M.renderMs)} ms
draws ${M.calls}  tris ${M.tris}
ladder ${ladderStep + 1} (x${LADDER[ladderStep]})${floorMode ? '  FLOOR' : ''}
world ${sim.world}  zone ${sim.zone}:${zName}  hp ${sim.hp}/${sim.maxHp}  breath ${f1(sim.breath)}s
clip ${ANIM.clip}  atk ${sim.atkKind || '-'}#${sim.atkFrame}  hitstop ${sim.hitstop}
lock ${sim.lock ? '#' + sim.lockId : 'off'}  needles ${sim.needles}  boulders ${sim.boulders}
particles emb:${pc.embers} spk:${pc.sparks} ear:${pc.earth} dsh:${pc.dash} dis:${pc.dissolve} bos:${pc.boss} dec:${pc.decals}
voices ${audio.A.voices}  cyan flags ${ROLE_FLAGS.length}  pointers ${ow.join(', ') || '-'}</pre>`;
    M.max = 0;
  } else if (ovTab === 'palette') {
    const tintRows = ['wrap', 'scarf', 'armor'].map(k =>
      `<div class="row"><span>Storm ${k}</span>` +
      Models.TINT_PRESETS[k].map(hex => `<button data-tint="${k}" data-hex="${hex}" style="background:${hex};width:28px;height:28px;padding:0;border:2px solid ${TINTS[k].toLowerCase() === hex ? '#00f5d4' : '#4a5a54'}"></button>`).join('') +
      '</div>'
    ).join('');
    body = '<div class="scroll"><p class="intro"><b>Storm Customization</b></p>' + tintRows +
      '<p class="intro"><b>World Palette</b></p>' +
      Object.keys(PALNOW).map(k => `<div class="row"><span>${PALLABEL[k]}</span><input type="color" data-pal="${k}" value="${PALNOW[k]}"><code id="pv-${k}">${PALNOW[k]}</code><button data-reset="${k}">reset</button></div>`).join('') +
      '<div class="row wrap"><button data-act="palcopy">Copy palette</button><button data-act="palreset">Reset all</button></div></div>';
  } else {
    body = '<div class="scroll">' + TUNERS.map((t, i) => `<div class="row"><span>${t[0]}</span><b>${f1(t[1]())}</b><button data-tune="${i}" data-d="-1">-</button><button data-tune="${i}" data-d="1">+</button></div>`).join('') + '</div>';
  }
  const sc0 = ov.querySelector('.scroll'), st0 = sc0 ? sc0.scrollTop : 0;
  ov.innerHTML = `<div class="tabs">${tabs}</div>${body}`;
  const sc1 = ov.querySelector('.scroll'); if (sc1) sc1.scrollTop = st0;
}
ov.addEventListener('pointerdown', () => { ovTouch = true; });
addEventListener('pointerup', () => { ovTouch = false; ovHold = now() + 800; }, true);
addEventListener('pointercancel', () => { ovTouch = false; ovHold = now() + 800; }, true);
ov.addEventListener('click', (e) => { const b = e.target.closest('[data-act="copy"]'); if (b) { e.preventDefault(); doCopy(); } });
ov.addEventListener('input', (e) => {
  const el = e.target; if (!el.dataset || !el.dataset.pal) return;
  PALNOW[el.dataset.pal] = el.value; PALAPPLY[el.dataset.pal](el.value); palSave();
  const c = ov.querySelector('#pv-' + el.dataset.pal); if (c) c.textContent = el.value;
});
function warpTemple(x, y, zone, cp) {
  stopReplayModes(); setWorld('temple');
  sim.x = sim.px = x; sim.y = sim.py = y; sim.z = sim.pz = 0; sim.zone = zone; sim.cp = cp;
  for (let i = 0; i < cp; i++) sim.lanternLit[i] = true;
  Sim.snapCam(sim); closeOverlay();
}
ov.addEventListener('pointerup', (e) => {
  const b = e.target.closest('button'); if (!b || b.dataset.act === 'copy') return;
  e.preventDefault();
  if (b.dataset.tab) { ovTab = b.dataset.tab; renderOverlay(true); return; }
  if (b.dataset.tint) { TINTS[b.dataset.tint] = b.dataset.hex; RIG.applyTints(TINTS); tintSave(); renderOverlay(true); return; }
  if (b.dataset.tune !== undefined) { const t = TUNERS[+b.dataset.tune]; t[2](Math.round((t[1]() + t[3] * +b.dataset.d) * 1000) / 1000); renderOverlay(true); return; }
  if (b.dataset.reset) { const k = b.dataset.reset; PALNOW[k] = PALDEF[k]; PALAPPLY[k](PALDEF[k]); palSave(); renderOverlay(true); return; }
  const a = b.dataset.act;
  if (a === 'close') { closeOverlay(); return; }
  else if (a === 'temple') restartTemple();
  else if (a === 'warpswim') warpTemple(336, -24, 3, 3);
  else if (a === 'warprival') warpTemple(502, -20, 4, 4);
  else if (a === 'warpmech') warpTemple(558, -20, 6, 5);
  else if (a === 'm5boss') startBossReplay();
  else if (a === 'm4temple') startTempleReplay();
  else if (a === 'colonnade') restartColonnade();
  else if (a === 'm3enc') startColonnadeReplay();
  else if (a === 'arena') restartArena();
  else if (a === 'field') { stopReplayModes(); setWorld('field'); closeOverlay(); }
  else if (a === 'm2combat') startCombatReplay();
  else if (a === 'm2perf') startArenaPerf();
  else if (a === 'render') startRenderTest();
  else if (a === 'aa') { makeRenderer(!aaOn); camera.aspect = W / H; camera.updateProjectionMatrix(); M.rn = 0; }
  else if (a === 'touch') startTouchTest();
  else if (a === 'fx') audio.playFx(); else if (a === 'hit') audio.playHit(18, true); else if (a === 'music') audio.toggleMusic(); else if (a === 'amb') audio.toggleAmb(); else if (a === 'uw') audio.toggleUW();
  else if (a === 'soak') startSoak();
  else if (a === 'lose') loseContext();
  else if (a === 'rec') { if (rep.rec) stopRec(); else startRec(); }
  else if (a === 'play') { startReplay(); if (rep.play) closeOverlay(); }
  else if (a === 'bot') { startBot(); closeOverlay(); }
  else if (a === 'reach') measureReach();
  else if (a === 'cplay') restartCourse();
  else if (a === 'creplay') startCourseReplay();
  else if (a === 'cperf') startCoursePerf();
  else if (a === 'palcopy') { const t = palText(); try { navigator.clipboard.writeText('Palette: ' + t).then(() => toast('Palette copied.'), () => toast(t)); } catch (er) { toast(t); } }
  else if (a === 'palreset') { Object.keys(PALDEF).forEach(k => { PALNOW[k] = PALDEF[k]; PALAPPLY[k](PALDEF[k]); }); palSave(); }
  renderOverlay(true);
});
setInterval(() => { if (ovOpen && ovTab !== 'palette' && !ovTouch && now() > ovHold && !(document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT'))) renderOverlay(); }, 500);

function bannerHtml() {
  const t = now(), r = CHK.render, so = CHK.soak;
  if (M2.perf && !M2.perf.done) return `<b>M2 Arena 60 fps</b> ${Math.max(0, 60 - Math.round((t - M2.perf.t0) / 1000))} s left. ${f1(M.fps)} fps, step ${ladderStep + 1}`;
  if (M1.perf && !M1.perf.done) return `<b>Course 60 fps</b> ${Math.max(0, 60 - Math.round((t - M1.perf.t0) / 1000))} s left. ${f1(M.fps)} fps, step ${ladderStep + 1}`;
  if (r && !r.done) return `<b>Render test</b> ${Math.max(0, 60 - Math.round((t - r.t0) / 1000))} s left. ${f1(M.fps)} fps, step ${ladderStep + 1}`;
  if (TOUCH.result === 'running') return `<b>Touch test</b> ${Math.max(0, Math.round((TOUCH.testEnd - t) / 1000))} s left. ` + touchTicks().map(x => (x[1] ? '&#10003; ' : '&#9675; ') + x[0]).join(' &nbsp; ');
  if (so && !so.done) { const left = Math.max(0, Math.round((900000 - (t - so.t0)) / 1000)); return `<b>Soak</b> ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left.`; }
  if (rep.rec) return `<b>Recording</b> ${rep.data.length} steps`;
  if (rep.play || rep.bot) return `<b>${rep.bot ? 'Bot run' : 'Replay'}</b> in progress`;
  return '';
}
function updateBanner() {
  const t = now(); if (t - bannerAt < 250) return; bannerAt = t;
  const h = bannerHtml();
  if (h !== lastBanner) { lastBanner = h; bannerText.innerHTML = h; banner.style.display = h ? 'flex' : 'none'; }
}
banner.addEventListener('pointerup', (e) => {
  const b = e.target.closest('button'); if (!b) return; e.preventDefault();
  if (b.dataset.act === 'stop') stopTests();
});
function stopTests() {
  if (CHK.render && !CHK.render.done) { CHK.render.done = true; CHK.render.stopped = true; }
  if (CHK.soak && !CHK.soak.done) { CHK.soak.done = true; CHK.soak.stopped = true; tryStore(() => sessionStorage.removeItem('ns_soak'), 0); }
  if (M1.perf && !M1.perf.done) { M1.perf.done = true; M1.perf.stopped = true; }
  if (M2.perf && !M2.perf.done) { M2.perf.done = true; M2.perf.stopped = true; }
  if (TOUCH.result === 'running') TOUCH.result = null;
  stopReplayModes(); rep.status = 'stopped'; stress.visible = false; lastBanner = ''; bannerAt = 0; updateBanner(); openOverlay('guide');
}
function finished(msg) { stress.visible = false; openOverlay('guide'); toast(msg); }

function startRenderTest() {
  floorMode = false; lpm = false; if (ladderStep !== 0) setLadder(0);
  setWorld('field'); stress.visible = true; M.rn = 0; closeOverlay();
  CHK.render = { t0: now(), done: false, sum: 0, n: 0, worst: 0, floorFrames: 0, calls: 0, tris: 0, fps: 0, pass: false, aa: aaOn };
}
function startTouchTest() {
  Object.assign(TOUCH, { result: 'running', testT0: now(), testEnd: now() + 60000, violations: 0, testMax: 0, slideAJ: 0, edgeDrags: 0, edgeDowns: 0, minX0: 1e9, edgeCancels: 0, cancels: 0, taps: 0, holds: 0, prevN: sim.needles, prevB: sim.boulders });
  closeOverlay();
}
function startSoak() {
  setWorld('field'); stress.visible = true; M.rn = 0; closeOverlay();
  const prior = tryStore(() => sessionStorage.getItem('ns_soak'), null);
  CHK.soak = { t0: now(), done: false, changes: 0, pass: false, reload: prior ? 'YES (reloaded)' : 'no' };
  tryStore(() => sessionStorage.setItem('ns_soak', String(Date.now())), 0);
}
function loseContext() {
  const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_lose_context');
  if (!ext) { toast('Graphics reset blocked.'); return; }
  ext.loseContext(); setTimeout(() => ext.restoreContext(), 1000);
}

let infoAt = 0, infoLast = '';
function updateInfo(t) {
  if (t - infoAt < 250) return; infoAt = t;
  const el = $('#info'); let h = '';
  if (started && sim.world === 'course') {
    const tm = (sim.finishStep || sim.step) / 60, g = sim.gapDone.filter(Boolean).length;
    h = `x ${Math.max(0, Math.round(sim.x))} m &middot; gaps ${g}/${sim.gapDone.length} &middot; falls ${sim.respawns} &middot; ${Math.floor(tm / 60)}:${String(Math.floor(tm % 60)).padStart(2, '0')}`;
  } else if (started && sim.world === 'arena') {
    h = `Arena &middot; hits ${sim.hitsLanded} &middot; walls broken ${sim.wallsBroken} &middot; lock ${sim.lock ? '#' + sim.lockId : 'off'} &middot; ${ANIM.clip}`;
  } else if (started && sim.world === 'colonnade') {
    const alive = sim.entities.filter(e => e.alive).length;
    h = `Colonnade &middot; enemies ${alive}/${sim.entities.length} &middot; hp ${sim.hp} &middot; lantern ${sim.lanternLit[0] ? 'lit' : 'unlit'}`;
  } else if (started && (sim.world === 'temple' || sim.world === 'temple_m4')) {
    const zName = sim.w.zones && sim.w.zones[sim.zone] ? sim.w.zones[sim.zone].name : 'Temple';
    const lit = sim.lanternLit.filter(Boolean).length;
    h = `${zName} &middot; lanterns ${lit}/${sim.w.cps.length} &middot; hp ${sim.hp}`;
  }
  if (h !== infoLast) { infoLast = h; el.innerHTML = h; el.style.display = h ? 'block' : 'none'; }
}

function testTick() {
  const t = now(), r = CHK.render, pf = M1.perf, mp = M2.perf;
  if (mp && !mp.done) {
    mp.sum += M.avg; mp.n++; mp.worst = Math.max(mp.worst, ladderStep); if (floorMode) mp.floorFrames++;
    if (t - mp.t0 >= 60000) {
      mp.done = true; mp.fps = 1000 / (mp.sum / mp.n); rep.arenaStress = false;
      mp.pass = mp.fps >= 58 && mp.worst <= 1 && mp.floorFrames === 0;
      finished('M2 Arena 60 fps finished: ' + (mp.pass ? 'PASS' : 'FAIL') + ', ' + f1(mp.fps) + ' fps.');
    }
  }
  if (pf && !pf.done) {
    pf.sum += M.avg; pf.n++; pf.worst = Math.max(pf.worst, ladderStep); if (floorMode) pf.floorFrames++;
    if (t - pf.t0 >= 60000) {
      pf.done = true; pf.fps = 1000 / (pf.sum / pf.n); rep.pilot = false;
      pf.pass = pf.fps >= 58 && pf.worst <= 1 && pf.floorFrames === 0;
      finished('Course performance finished: ' + (pf.pass ? 'PASS' : 'FAIL') + ', ' + f1(pf.fps) + ' fps.');
    }
  }
  if (r && !r.done) {
    r.sum += M.avg; r.n++; r.worst = Math.max(r.worst, ladderStep); if (floorMode) r.floorFrames++;
    if (t - r.t0 >= 60000) {
      r.done = true; r.fps = 1000 / (r.sum / r.n); r.calls = M.calls; r.tris = M.tris;
      r.pass = r.fps >= 58 && r.worst <= 2 && r.floorFrames === 0;
      CHK.renderRuns[r.aa ? 'on' : 'off'] = { fps: r.fps, worst: r.worst, floorFrames: r.floorFrames, pass: r.pass };
      finished('Render test finished: ' + (r.pass ? 'PASS' : 'FAIL') + ', ' + f1(r.fps) + ' fps.');
    }
  }
  const so = CHK.soak;
  if (so && !so.done && t - so.t0 >= 900000) {
    so.done = true; so.pass = so.changes <= 2 && so.reload === 'no' && CHK.ctxRestored >= CHK.ctxLost;
    tryStore(() => sessionStorage.removeItem('ns_soak'), 0); finished('Soak finished: ' + (so.pass ? 'PASS' : 'FAIL') + '.');
  }
  if (TOUCH.result === 'running' && t >= TOUCH.testEnd) {
    const ok = touchTicks().every(x => x[1]);
    TOUCH.result = (TOUCH.violations === 0 && TOUCH.edgeCancels === 0 && ok) ? 'PASS' : 'FAIL';
    finished('Touch test finished: ' + TOUCH.result + '.');
  }
  updateBanner();
}

/* ---------- boot ---------- */
function sandboxReport() {
  const store = !!tryStore(() => { localStorage.setItem('ns_t', '1'); localStorage.removeItem('ns_t'); return true; }, false);
  const gl2 = webgl2Ok(), pe = 'PointerEvent' in window, ac = !!(window.AudioContext || window.webkitAudioContext);
  CHK.sandbox = { gl2, pe, ac, store, rev: THREE.REVISION, size: FILE_SIZE, pass: gl2 && pe && ac && FILE_SIZE < 12e6 };
}
function boot() {
  buildControls();
  sandboxReport();
  $('#ver').textContent = `${BUILD} · Three.js r${THREE.REVISION} · ${(FILE_SIZE / 1e6).toFixed(2)} MB`;
  if (!CHK.sandbox.gl2) { $('#startMsg').textContent = 'This page needs WebGL2 (Safari 15 or later).'; return; }
  makeRenderer(true);
  camera.aspect = W / H; camera.updateProjectionMatrix();
  vfx.pMat.uniforms.uScale.value = H / (2 * Math.tan(TUNE.fov * Math.PI / 360));
  vfx.setAmbientScale(PART_SCALE[ladderStep]);
  layoutControls(); applyResize(true);
  { const [vw, vh] = viewSize(); if (Math.abs(vw - W) >= 2 || Math.abs(vh - H) >= 2) applyResize('poll'); }
  const go = async (e, test) => {
    if (started) return; e.preventDefault();
    started = true;
    $('#start').style.display = 'none';
    try { await audio.init(); } catch (er) { CHK.audio.decodeOk = false; }
    lastT = 0; acc = 0;
    if (test) openOverlay('guide');
  };
  [['#playBtn', false], ['#testBtn', true]].forEach(([id, t]) => {
    const el = $(id); let fired = 0;
    const h = (e) => { if (now() - fired < 400) return; fired = now(); go(e, t); };
    el.addEventListener('touchend', h); el.addEventListener('click', h);
  });
  $('#replayBtn').addEventListener('click', () => { $('#end').style.display = 'none'; restartTemple(); });
  $('#endTestBtn').addEventListener('click', () => { $('#end').style.display = 'none'; openOverlay('guide'); });
  $('#tb').addEventListener('pointerup', (e) => { e.preventDefault(); if (started) toggleOverlay(); });
  $('#pb').addEventListener('pointerup', (e) => { e.preventDefault(); if (!started) return; if (ovOpen && ovTab === 'palette') closeOverlay(); else openOverlay('palette'); });
  palLoad(); tintLoad(); setWorld(DEFAULT_WORLD);
  requestAnimationFrame(frame);
}

window.__NS = {
  Sim, Models, VFX, AudioEng, M1, M2, M3, M4, M5, TINTS, vfx, audio,
  setWorld, startCourseReplay, startCoursePerf, startCombatReplay, startArenaPerf, startColonnadeReplay, startTempleReplay, startBossReplay, restartTemple, warpTemple,
  measureReach, courseRec, runCopyCheck, ANIM, openOverlay, closeOverlay, doCopy, buildReport,
  sim, CHK, TOUCH, M, owners, get started() { return started; }, P, startRenderTest, startBot, rep, ROLE_FLAGS, BTN, btnPos
};
boot();
})();
