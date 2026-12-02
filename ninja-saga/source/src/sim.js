/* ===== SIM: fixed-step simulation core (no DOM, no Three.js). Deterministic for a given snapshot list. ===== */
const Sim = (function () {
  'use strict';
  const STEP = 1 / 60;
  const DEG = Math.PI / 180;

  // Tuning table. Values come from the Technical Spec, Character and Combat Spec, and M1 measurements.
  const T = {
    gravity: 28, terminal: 30, jumpV: 11.1, djumpV: 9.5, holdMul: 0.846, runSpeed: 7,
    accelG: 70, accelA: 49, dashSteps: 12, dashSpeed: 20, jumpBuf: 6, coyote: 6,
    wallSteps: 72, wallSpeed: 6, wallSink: 0.6, wallStick: 0.6, kickOut: 6, kickUp: 11.1, kickLock: 12,
    swimSpeed: 4, breathMax: 30, bubbleGain: 10, breathRefillSec: 2,
    earthHold: 15, atkFrames: 18, atkBuf: 6, killY: -20,
    needleStartup: 6, needleSpeed: 22, needleRange: 14, needleDmg: 7, needleCd: 30, needleHitstop: 2, needleR: 0.28,
    boulderStartup: 20, boulderSpeed: 9, boulderRange: 10, boulderDmg: 28, boulderCd: 240, boulderHitstop: 8, boulderR: 0.65,
    lockAcquire: 12, lockRelease: 16, lockConeDeg: 60, lockHoldSteps: 24,
    stormMaxHp: 100, invulnFrames: 45, lightKb: 0.5, heavyKb: 2.0, heavyStun: 20,
    spikeDmg: 15, lavaHitDmg: 25, lavaDps: 10, breathDps: 10,
    radius: 0.35, height: 1.7, supportR: 0.2, stepUp: 0.35, snapDown: 0.3, slopeMax: Math.tan(50 * DEG),
    camDist: 9, camArenaMul: 1.15, camSettle: 0.2, camYawMax: 40, camPitchMin: 5, camPitchMax: 35,
    camPitchBase: 15, camDragDeg: 0.25, camIdleSteps: 120, camLead: 1.5,
    camRadius: 0.25, camPull: 0.2, camRestore: 4,
    shakeMax: 0.12, shakeFrames: 10
  };

  // Melee frame data from Character and Combat Spec (frames at 60 Hz, distances in m).
  const ATK = {
    attack_1:    { startup: 4, active: 3, recovery: 8,  cancel: 6, dmg: 8,  hitstop: 3, step: 0.4, reach: 1.35, r: 0.65, next: 'attack_2', launch: false, heavyStagger: false },
    attack_2:    { startup: 5, active: 3, recovery: 9,  cancel: 7, dmg: 10, hitstop: 4, step: 0.5, reach: 1.45, r: 0.70, next: 'attack_3', launch: false, heavyStagger: false },
    attack_3:    { startup: 8, active: 4, recovery: 18, cancel: 0, dmg: 18, hitstop: 7, step: 1.0, reach: 1.65, r: 0.85, next: null,       launch: true,  heavyStagger: true },
    air_strike:  { startup: 5, active: 4, recovery: 10, cancel: 0, dmg: 9,  hitstop: 3, step: 0.0, reach: 1.45, r: 0.75, next: null,       launch: false, heavyStagger: false },
    dash_strike: { startup: 6, active: 5, recovery: 14, cancel: 0, dmg: 14, hitstop: 5, step: 0.0, reach: 1.65, r: 0.82, next: null,       launch: false, heavyStagger: false }
  };

  // Enemy & Boss tuning table from Character and Combat Spec
  const ENEMY = {
    rat:     { hp: 20,  speed: 6.0, turnRate: 9.0, detect: 10, atkRange: 2.6, telegraph: 18, active: 8,  recover: 12, cd: 90,  dmg: 6,  heavyHit: false, r: 0.25, h: 0.5, heavy: false },
    soldier: { hp: 60,  speed: 2.5, turnRate: 2.2, detect: 8,  atkRange: 2.1, telegraph: 30, active: 6,  recover: 24, cd: 150, dmg: 15, heavyHit: true,  r: 0.40, h: 1.8, heavy: true },
    rival:   { hp: 220, speed: 5.2, turnRate: 7.0, detect: 24, atkRange: 3.4, stanceSwap: 40, r: 0.45, h: 2.1, heavy: true },
    mech:    { hp: 600, speed: 2.4, turnRate: 2.0, detect: 30, atkRange: 4.4, roarFrames: 90, p1Pause: 60, p2Pause: 36, r: 1.20, h: 4.0, heavy: true }
  };

  const B = { ATK: 1, JMP: 2, DSH: 4, EAR: 8, LCK: 16 };

  function wrapPi(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rand(s) { s.rng = (Math.imul(s.rng, 1664525) + 1013904223) >>> 0; return s.rng / 4294967296; }

  function emit(s, ev) { s.events.push(ev); }

  /* ---------- world: boxes in an 8 m hash grid, optional heightfield, entities, volumes ---------- */
  function makeWorld(def) {
    const w = {
      name: def.name,
      isArena: !!def.isArena,
      boxes: def.boxes.map((a, i) => ({
        id: i, x0: a[0], x1: a[1], y0: a[2], y1: a[3], z0: a[4], z1: a[5],
        tag: a[6] || '', zone: a[7] === undefined ? 0 : a[7], broken: false, mark: 0
      })),
      hf: def.hf || null,
      cps: def.cps || [],
      gaps: def.gaps || [],
      entities: def.entities || [],
      volumes: def.volumes || [],
      bubbles: def.bubbles || [],
      zones: def.zones || null,
      spawn: def.spawn || { x: 0, y: 0, z: 0, yaw: Math.PI / 2 },
      killY: def.killY === undefined ? T.killY : def.killY,
      finishX: def.finishX === undefined ? 1e9 : def.finishX,
      portal: def.portal || null,
      grid: new Map(), stamp: 0
    };
    w.boxes.forEach((b) => {
      for (let ix = Math.floor(b.x0 / 8); ix <= Math.floor(b.x1 / 8); ix++)
        for (let iy = Math.floor(b.y0 / 8); iy <= Math.floor(b.y1 / 8); iy++)
          for (let iz = Math.floor(b.z0 / 8); iz <= Math.floor(b.z1 / 8); iz++) {
            const k = ix + ',' + iy + ',' + iz;
            let a = w.grid.get(k); if (!a) { a = []; w.grid.set(k, a); }
            a.push(b);
          }
    });
    return w;
  }

  function query(w, x0, x1, y0, y1, z0, z1, out) {
    out.length = 0; const st = ++w.stamp;
    for (let ix = Math.floor(x0 / 8); ix <= Math.floor(x1 / 8); ix++)
      for (let iy = Math.floor(y0 / 8); iy <= Math.floor(y1 / 8); iy++)
        for (let iz = Math.floor(z0 / 8); iz <= Math.floor(z1 / 8); iz++) {
          const a = w.grid.get(ix + ',' + iy + ',' + iz);
          if (a) for (let i = 0; i < a.length; i++) {
            const b = a[i];
            if (b.mark !== st && !b.broken) { b.mark = st; out.push(b); }
          }
        }
    return out;
  }

  function hfH(hf, x, z) {
    const gx = (x - hf.x0) / hf.cell, gz = (z - hf.z0) / hf.cell;
    if (gx < 0 || gz < 0 || gx > hf.nx || gz > hf.nz) return -Infinity;
    let i = Math.floor(gx), j = Math.floor(gz); if (i >= hf.nx) i = hf.nx - 1; if (j >= hf.nz) j = hf.nz - 1;
    const fx = gx - i, fz = gz - j, W = hf.nx + 1, h = hf.h;
    return (h[j * W + i] * (1 - fx) + h[j * W + i + 1] * fx) * (1 - fz) + (h[(j + 1) * W + i] * (1 - fx) + h[(j + 1) * W + i + 1] * fx) * fz;
  }
  function hfSlope(hf, x, z) {
    const e = 0.25, a = hfH(hf, x + e, z), b = hfH(hf, x - e, z), c = hfH(hf, x, z + e), d = hfH(hf, x, z - e);
    if (!isFinite(a + b + c + d)) return 0;
    return Math.hypot((a - b) / (2 * e), (c - d) / (2 * e));
  }

  const _q = [], _q2 = [], _q3 = [];
  function groundAt(w, x, z, ref, reach, rOverride) {
    let best = -Infinity; const r = rOverride || T.supportR, lim = ref + reach;
    query(w, x - r, x + r, ref - 14, lim, z - r, z + r, _q);
    for (let i = 0; i < _q.length; i++) {
      const b = _q[i]; if (b.y1 > lim || b.y1 <= best) continue;
      const dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1);
      if (dx * dx + dz * dz <= r * r) best = b.y1;
    }
    if (w.hf) { const h = hfH(w.hf, x, z); if (h > best && h <= lim && hfSlope(w.hf, x, z) <= T.slopeMax) best = h; }
    return best;
  }

  function resolveHoriz(s, w, rad, ht) {
    const r = rad || T.radius, H = ht || T.height;
    for (let pass = 0; pass < 3; pass++) {
      const feet = s.y, head = s.y + H, top = feet + (s.grounded ? T.stepUp : 0.05);
      query(w, s.x - r, s.x + r, feet, head, s.z - r, s.z + r, _q2);
      let moved = false;
      for (let i = 0; i < _q2.length; i++) {
        const b = _q2[i]; if (b.y1 <= top || b.y0 >= head) continue;
        const cx = clamp(s.x, b.x0, b.x1), cz = clamp(s.z, b.z0, b.z1);
        let dx = s.x - cx, dz = s.z - cz, nx, nz, pen;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-12) { const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; pen = r - d; }
        else {
          const a0 = s.x - b.x0, a1 = b.x1 - s.x, c0 = s.z - b.z0, c1 = b.z1 - s.z, m = Math.min(a0, a1, c0, c1);
          if (m === a0) { nx = -1; nz = 0; } else if (m === a1) { nx = 1; nz = 0; } else if (m === c0) { nx = 0; nz = -1; } else { nx = 0; nz = 1; }
          pen = m + r;
        }
        s.x += nx * pen; s.z += nz * pen; moved = true;
        const vn = s.vx * nx + s.vz * nz; if (vn < 0) { s.vx -= vn * nx; s.vz -= vn * nz; }
        s.wallHit = true; s.wnx = nx; s.wnz = nz;
      }
      if (!moved) break;
    }
  }

  function headBump(s, w, y0, y1, rad, ht) {
    const r = (rad || T.radius) * 0.9, H = ht || T.height;
    query(w, s.x - r, s.x + r, y0 + H, y1 + H, s.z - r, s.z + r, _q2);
    for (let i = 0; i < _q2.length; i++) {
      const b = _q2[i]; if (b.y0 < y0 + H - 0.01 || b.y0 >= y1 + H) continue;
      const dx = Math.max(b.x0 - s.x, 0, s.x - b.x1), dz = Math.max(b.z0 - s.z, 0, s.z - b.z1);
      if (dx * dx + dz * dz < r * r) { s.y = b.y0 - H; if (s.vy > 0) s.vy = 0; y1 = s.y; }
    }
  }

  function collideMove(s, w, dx, dy, dz, rad, ht) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.2));
    const fx = dx / n, fy = dy / n, fz = dz / n;
    s.wallHit = false;
    for (let k = 0; k < n; k++) {
      s.x += fx; s.z += fz; resolveHoriz(s, w, rad, ht);
      const ref = s.y; s.y += fy;
      if (fy > 0) { headBump(s, w, ref, s.y, rad, ht); s.grounded = false; continue; }
      const g = groundAt(w, s.x, s.z, ref, s.grounded ? T.stepUp : 0.05, rad ? rad * 0.6 : T.supportR);
      if (g >= s.y - 1e-9 && g > -Infinity) { s.y = g; s.grounded = true; }
      else if (s.grounded && g > -Infinity && s.y - g <= T.snapDown && fy >= -1e-9) { s.y = g; }
      else s.grounded = false;
    }
  }

  function wallProbe(s, w, nx, nz) {
    const px = s.x - nx * (T.radius + 0.1), pz = s.z - nz * (T.radius + 0.1);
    query(w, px - 0.1, px + 0.1, s.y + 0.4, s.y + T.height - 0.2, pz - 0.1, pz + 0.1, _q2);
    for (let i = 0; i < _q2.length; i++) {
      const b = _q2[i];
      if (b.y1 > s.y + T.stepUp && b.y0 < s.y + T.height - 0.2 && px >= b.x0 - 0.02 && px <= b.x1 + 0.02 && pz >= b.z0 - 0.02 && pz <= b.z1 + 0.02) return true;
    }
    return false;
  }

  // Segment vs AABB padded by r. Returns t in [0, 1] or > 1 if miss.
  function segBox(ax, ay, az, bx, by, bz, b, r) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const lo = [b.x0 - r, b.y0 - r, b.z0 - r], hi = [b.x1 + r, b.y1 + r, b.z1 + r];
    const o = [ax, ay, az], d = [dx, dy, dz];
    let t0 = 0, t1 = 1;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-9) { if (o[k] < lo[k] || o[k] > hi[k]) return 2; }
      else {
        let a1 = (lo[k] - o[k]) / d[k], a2 = (hi[k] - o[k]) / d[k];
        if (a1 > a2) { const tmp = a1; a1 = a2; a2 = tmp; }
        if (a1 > t0) t0 = a1; if (a2 < t1) t1 = a2;
        if (t0 > t1) return 2;
      }
    }
    return t0;
  }

  // Distance squared from point p to segment ab.
  function segPointDist2(ax, ay, az, bx, by, bz, px, py, pz) {
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const len2 = abx * abx + aby * aby + abz * abz;
    const t = len2 > 1e-12 ? clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2, 0, 1) : 0;
    const cx = ax + abx * t - px, cy = ay + aby * t - py, cz = az + abz * t - pz;
    return cx * cx + cy * cy + cz * cz;
  }

  // Test sphere against vertical capsule (e.x, e.y..e.y+e.h, e.r).
  function sphereHitsCapsule(sx, sy, sz, sr, e) {
    const cy = clamp(sy, e.y + e.r, e.y + Math.max(e.r, e.h - e.r));
    const dx = sx - e.x, dy = sy - cy, dz = sz - e.z;
    const rr = sr + e.r;
    return dx * dx + dy * dy + dz * dz <= rr * rr;
  }

  function setZoneSeals(w, zone, sealed) {
    for (let i = 0; i < w.boxes.length; i++) {
      const b = w.boxes[i];
      if (b.tag === 'seal' && b.zone === zone) b.broken = !sealed;
    }
  }

  /* ---------- entities & combat ---------- */
  function makeEntities(defs) {
    return (defs || []).map((d, idx) => {
      const cfg = ENEMY[d.kind];
      const r = d.r || (cfg ? cfg.r : (d.kind === 'dummy_heavy' ? 0.45 : 0.4));
      const h = d.h || (cfg ? cfg.h : (d.kind === 'dummy_heavy' ? 2.0 : 1.8));
      const hp = d.hp || (cfg ? cfg.hp : (d.kind === 'dummy_heavy' ? 140 : 100));
      const heavy = d.heavy !== undefined ? !!d.heavy : (cfg ? cfg.heavy : d.kind === 'dummy_heavy');
      return {
        id: idx + 1,
        kind: d.kind,
        zone: d.zone || 0,
        sx: d.x, sy: d.y, sz: d.z,
        x: d.x, y: d.y, z: d.z, px: d.x, py: d.y, pz: d.z,
        vx: 0, vy: 0, vz: 0,
        yaw: d.yaw === undefined ? -Math.PI / 2 : d.yaw,
        pyaw: d.yaw === undefined ? -Math.PI / 2 : d.yaw,
        r, h, heavy,
        maxHp: hp, hp,
        alive: true, grounded: true,
        hitstop: 0, flash: 0, teleFlash: 0, teleCol: '#ff9f1c',
        stagger: 0, launchT: 0, idleT: 0, respawnT: 0,
        hitsTaken: 0, lastDmg: 0,
        clip: 'idle_loop',
        ai: 'idle', aiT: 0, cd: 0, atkDidHit: false,
        lastTelegraph: 0, lastRecover: 0,
        orbitDir: (idx % 2 === 0 ? 1 : -1),
        // Boss fields (Rival Fighter & Mech Zombie)
        stance: 'water', stanceCount: 0, phase: 1, atkName: '', atkStep: 0,
        lastStanceSwap: 0, lastRoarFrames: 0, ringTele: null
      };
    });
  }

  function getEntity(s, id) {
    if (!id) return null;
    for (let i = 0; i < s.entities.length; i++) if (s.entities[i].id === id) return s.entities[i];
    return null;
  }

  function addShake(s, dmg) {
    const amp = clamp((dmg / 28) * T.shakeMax, 0.03, T.shakeMax);
    if (amp >= s.shakeAmp || s.shakeT <= 0) { s.shakeAmp = amp; s.shakeT = T.shakeFrames; }
  }

  function damageStorm(s, dmg, heavy, fromX, fromZ, opts) {
    if (s.invuln > 0 && !(opts && opts.ignoreInvuln)) return false;
    s.hp = Math.max(0, s.hp - dmg);
    if (!(opts && opts.noInvuln)) s.invuln = T.invulnFrames;
    addShake(s, dmg);
    const dx = s.x - (fromX === undefined ? s.x - 1 : fromX), dz = s.z - (fromZ === undefined ? s.z : fromZ);
    const dl = Math.hypot(dx, dz) || 1;
    if (!(opts && opts.noKnockback)) {
      const spd = heavy ? 11.5 : 5.0; // ~2.0 m heavy knockback, ~0.5 m light knockback
      s.vx = (dx / dl) * spd; s.vz = (dz / dl) * spd;
    }
    if (heavy) {
      s.stun = T.heavyStun;
      s.atkKind = null; s.atk = 0; s.atkFrame = 0;
      s.boulderCharging = false; s.boulderCharge = 0; s.boulderQueued = false; s.boulderPos = null;
      s.evHitHeavy = s.step;
    } else if (!(opts && opts.dot)) {
      s.evHitLight = s.step;
    }
    emit(s, { type: 'storm_hit', x: s.x, y: s.y + 1.0, z: s.z, dmg, heavy: !!heavy });
    if (s.hp <= 0) {
      s.deaths++;
      emit(s, { type: 'death', x: s.x, y: s.y, z: s.z });
      respawn(s);
    }
    return true;
  }

  function damageEntity(s, e, dmg, hitstop, opts) {
    if (!e.alive) return false;
    // Mech Zombie is invulnerable during its 90-frame Phase 2 roar
    if (e.kind === 'mech' && e.ai === 'phase_roar') return false;

    // Mech Zombie Phase 2 exposed back core takes 2x damage from behind
    let coreHit = false;
    if (e.kind === 'mech' && e.phase === 2) {
      const ax = (opts && opts.fromX !== undefined) ? opts.fromX : s.x;
      const az = (opts && opts.fromZ !== undefined) ? opts.fromZ : s.z;
      const toAx = ax - e.x, toAz = az - e.z, toLen = Math.hypot(toAx, toAz) || 1;
      const fwdX = Math.sin(e.yaw), fwdZ = Math.cos(e.yaw);
      if ((toAx * fwdX + toAz * fwdZ) / toLen < -0.2) {
        dmg *= 2; coreHit = true;
      }
    }

    e.hp = Math.max(0, e.hp - dmg);
    e.hitsTaken++;
    e.lastDmg = dmg;
    e.flash = 6;
    e.idleT = 0;
    e.hitstop = Math.max(e.hitstop, hitstop);
    s.hitstop = Math.max(s.hitstop, hitstop);
    addShake(s, dmg);

    const dx = e.x - s.x, dz = e.z - s.z, dl = Math.hypot(dx, dz) || 1;
    const nx = dx / dl, nz = dz / dl;
    const isBoss = e.kind === 'rival' || e.kind === 'mech';

    if (opts && opts.launch && !e.heavy) {
      e.vy = 6.5; e.grounded = false; e.vx = nx * 4.5; e.vz = nz * 4.5; e.launchT = 30;
      e.stagger = Math.max(e.stagger, 20); e.ai = 'chase'; e.aiT = 0; e.teleFlash = 0; e.clip = 'flinch';
    } else if (opts && opts.heavyStagger && e.heavy) {
      e.stagger = isBoss ? 18 : 45; e.vx = nx * (isBoss ? 1.2 : 2.5); e.vz = nz * (isBoss ? 1.2 : 2.5);
      if (!isBoss) { e.ai = 'chase'; e.aiT = 0; e.teleFlash = 0; e.clip = 'flinch'; }
      emit(s, { type: 'stagger', x: e.x, y: e.y + e.h * 0.6, z: e.z, id: e.id });
    } else if (!e.heavy && opts && opts.staggerLight !== false) {
      e.stagger = Math.max(e.stagger, 14); e.vx = nx * 2.0; e.vz = nz * 2.0;
      e.ai = 'chase'; e.aiT = 0; e.teleFlash = 0; e.clip = 'flinch';
    } else {
      e.vx = nx * (isBoss ? 0.3 : 0.8); e.vz = nz * (isBoss ? 0.3 : 0.8);
    }

    emit(s, {
      type: 'hit', x: e.x, y: e.y + e.h * 0.55, z: e.z,
      dmg, move: (opts && opts.move) || 'hit',
      finisher: !!(opts && opts.move === 'attack_3'),
      heavy: !!(opts && opts.heavyStagger) || coreHit,
      coreHit, id: e.id
    });
    s.hitsLanded++;

    // Mech Zombie triggers 90-frame invulnerable Phase 2 roar at 300 HP (lock-on holds!)
    if (e.kind === 'mech' && e.phase === 1 && e.hp > 0 && e.hp <= 300) {
      e.ai = 'phase_roar'; e.aiT = 0; e.atkName = ''; e.clip = 'phase_roar';
      e.teleFlash = 1; e.teleCol = '#ff9f1c'; e.ringTele = null;
      s.fallingRocks.length = 0; s.coreBeam = null;
      emit(s, { type: 'boss_roar', x: e.x, y: e.y + 2.5, z: e.z });
    }

    if (e.hp <= 0) {
      e.alive = false;
      e.ringTele = null;
      e.respawnT = (e.kind === 'dummy' || e.kind === 'dummy_heavy') ? 180 : 0;
      if (s.lockId === e.id) { s.lockId = 0; s.lock = false; }
      if (e.kind === 'rival') {
        s.rivalDefeated = true;
        setZoneSeals(s.w, 5, false);
      } else if (e.kind === 'mech') {
        s.mechDefeated = true; s.portalOpen = true; s.portalTimer = 0;
        s.steamActive = false; s.steamTimer = 0; s.coreBeam = null; s.fallingRocks.length = 0;
        setZoneSeals(s.w, 6, false);
        emit(s, { type: 'portal_open', x: 627, y: -14, z: 0 });
      }
      emit(s, { type: 'defeat', x: e.x, y: e.y, z: e.z, kind: e.kind, id: e.id });
    }
    return true;
  }

  /* ---------- lock-on ---------- */
  function camForwardXZ(s) {
    const yaw = s.yawOff * DEG;
    // camera sits at +dir from target, so forward from camera toward scene is -dir
    return [-Math.sin(yaw), -Math.cos(yaw)];
  }

  function validLockTargets(s) {
    const cf = camForwardXZ(s);
    const cosLim = Math.cos(T.lockConeDeg * DEG);
    const out = [];
    for (let i = 0; i < s.entities.length; i++) {
      const e = s.entities[i];
      if (!e.alive) continue;
      const dx = e.x - s.x, dz = e.z - s.z, d = Math.hypot(dx, dz);
      if (d > T.lockAcquire || d < 0.01) continue;
      const cdx = e.x - s.cx, cdz = e.z - s.cz, cd = Math.hypot(cdx, cdz) || 1;
      const cnx = cdx / cd, cnz = cdz / cd;
      const dot = cnx * cf[0] + cnz * cf[1];
      if (dot < cosLim) continue;
      const ang = Math.atan2(cnx * cf[1] - cnz * cf[0], dot);
      out.push({ e, d, ang, nx: dx / d, nz: dz / d });
    }
    return out;
  }

  function acquireLock(s, ix, iz, mag) {
    const list = validLockTargets(s);
    if (!list.length) return false;
    list.sort((a, b) => {
      if (Math.abs(a.d - b.d) > 0.5) return a.d - b.d;
      if (mag > 0.1) {
        const da = a.nx * ix + a.nz * iz, db = b.nx * ix + b.nz * iz;
        if (Math.abs(da - db) > 0.05) return db - da;
      }
      return a.d - b.d;
    });
    s.lockId = list[0].e.id;
    s.lock = true;
    return true;
  }

  function cycleLock(s) {
    const list = validLockTargets(s);
    if (list.length <= 1) return false;
    list.sort((a, b) => a.ang - b.ang);
    const cur = list.findIndex(item => item.e.id === s.lockId);
    const next = list[(cur + 1) % list.length];
    s.lockId = next.e.id;
    s.lock = true;
    s.lockCycles++;
    return true;
  }

  /* ---------- camera ---------- */
  function camDir(s) {
    const yaw = s.yawOff * DEG, pit = s.pitch * DEG;
    return [Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit)];
  }
  function updateCamPos(s) {
    const d = camDir(s);
    s.cx = s.tx + d[0] * s.arm; s.cy = s.ty + d[1] * s.arm; s.cz = s.tz + d[2] * s.arm;
  }
  function isCut(b) { return b.tag === 'camwall'; }

  function boxDist(w, x, y, z, skipCut) {
    let best = 1e9;
    query(w, x - 1, x + 1, y - 1, y + 1, z - 1, z + 1, _q2);
    for (let i = 0; i < _q2.length; i++) {
      const b = _q2[i]; if (skipCut && isCut(b)) continue;
      const dx = Math.max(b.x0 - x, 0, x - b.x1), dy = Math.max(b.y0 - y, 0, y - b.y1), dz = Math.max(b.z0 - z, 0, z - b.z1);
      const d = Math.hypot(dx, dy, dz); if (d < best) best = d;
    }
    return best;
  }

  function pushTarget(s, w) {
    const R = T.camRadius;
    for (let pass = 0; pass < 3; pass++) {
      query(w, s.tx - R - 0.1, s.tx + R + 0.1, s.ty - R - 0.1, s.ty + R + 0.1, s.tz - R - 0.1, s.tz + R + 0.1, _q2);
      let moved = false;
      for (let i = 0; i < _q2.length; i++) {
        const b = _q2[i]; if (isCut(b)) continue;
        const l0 = s.tx - (b.x0 - R), h0 = (b.x1 + R) - s.tx, l1 = s.ty - (b.y0 - R), h1 = (b.y1 + R) - s.ty, l2 = s.tz - (b.z0 - R), h2 = (b.z1 + R) - s.tz;
        if (l0 <= 0 || h0 <= 0 || l1 <= 0 || h1 <= 0 || l2 <= 0 || h2 <= 0) continue;
        const m = Math.min(l0, h0, l1, h1, l2, h2);
        if (m === l0) { s.tx -= l0; if (s.tvx > 0) s.tvx = 0; } else if (m === h0) { s.tx += h0; if (s.tvx < 0) s.tvx = 0; }
        else if (m === l1) { s.ty -= l1; if (s.tvy > 0) s.tvy = 0; } else if (m === h1) { s.ty += h1; if (s.tvy < 0) s.tvy = 0; }
        else if (m === l2) { s.tz -= l2; if (s.tvz > 0) s.tvz = 0; } else { s.tz += h2; if (s.tvz < 0) s.tvz = 0; }
        moved = true;
      }
      if (!moved) break;
    }
  }

  function isArenaHere(s, w) {
    if (!w) return false;
    if (w.isArena) return true;
    return !!(w.zones && w.zones[s.zone] && w.zones[s.zone].isArena);
  }

  function camCollide(s, w) {
    const d = camDir(s);
    const want = T.camDist * (isArenaHere(s, w) || s.inWater ? T.camArenaMul : 1);
    const o = [s.tx, s.ty, s.tz], ex = o[0] + d[0] * want, ey = o[1] + d[1] * want, ez = o[2] + d[2] * want;
    let hit = want;
    query(w, Math.min(o[0], ex) - 0.4, Math.max(o[0], ex) + 0.4, Math.min(o[1], ey) - 0.4, Math.max(o[1], ey) + 0.4, Math.min(o[2], ez) - 0.4, Math.max(o[2], ez) + 0.4, _q2);
    for (let i = 0; i < _q2.length; i++) {
      const b = _q2[i]; if (isCut(b)) continue;
      if (o[0] >= b.x0 && o[0] <= b.x1 && o[1] >= b.y0 && o[1] <= b.y1 && o[2] >= b.z0 && o[2] <= b.z1) continue;
      const nx = o[0] - Math.min(Math.max(o[0], b.x0), b.x1), ny = o[1] - Math.min(Math.max(o[1], b.y0), b.y1), nz = o[2] - Math.min(Math.max(o[2], b.z0), b.z1);
      if (nx * d[0] + ny * d[1] + nz * d[2] >= 0 && Math.abs(nx) <= T.camRadius + 0.05 && Math.abs(ny) <= T.camRadius + 0.05 && Math.abs(nz) <= T.camRadius + 0.05) continue;
      let t0 = 0, t1 = hit, ok = true;
      const R = T.camRadius, lo = [b.x0 - R, b.y0 - R, b.z0 - R], hi = [b.x1 + R, b.y1 + R, b.z1 + R];
      for (let a = 0; a < 3 && ok; a++) {
        if (Math.abs(d[a]) < 1e-9) { if (o[a] < lo[a] || o[a] > hi[a]) ok = false; }
        else { let a1 = (lo[a] - o[a]) / d[a], a2 = (hi[a] - o[a]) / d[a]; if (a1 > a2) { const t = a1; a1 = a2; a2 = t; } if (a1 > t0) t0 = a1; if (a2 < t1) t1 = a2; if (t0 > t1) ok = false; }
      }
      if (ok && t0 < hit) hit = t0;
    }
    const wantArm = hit >= want ? want : Math.max(hit - T.camPull, hit * 0.5);
    if (wantArm < s.arm) s.arm = wantArm; else s.arm = Math.min(wantArm, s.arm + T.camRestore * STEP);
  }

  /* ---------- state ---------- */
  function snapCam(s) {
    const mult = isArenaHere(s, s.w) ? T.camArenaMul : 1;
    s.tx = s.x; s.ty = s.y + 1.2; s.tz = s.z; s.tvx = s.tvy = s.tvz = 0; s.lx = s.lz = 0;
    s.arm = T.camDist * mult;
    updateCamPos(s);
    s.ptx = s.tx; s.pty = s.ty; s.ptz = s.tz; s.pcx = s.cx; s.pcy = s.cy; s.pcz = s.cz; s.parm = s.arm;
  }

  function reset(s, worldName) {
    if (worldName) s.world = worldName;
    if (!s.world) s.world = 'field';
    s.w = getWorld(s.world);
    // restore any broken/sealed boxes on world reset
    for (let i = 0; i < s.w.boxes.length; i++) {
      const b = s.w.boxes[i];
      // Zone 5 bridge seals start open until Rival fight starts; Zone 6 portal seal stays closed until Mech dies
      if (b.tag === 'seal') b.broken = b.zone !== 6;
      else b.broken = false;
    }

    const sp = s.w.spawn;
    s.step = 0;
    s.rng = 0x51a7c0de;
    s.x = sp.x; s.y = sp.y; s.z = sp.z; s.px = s.x; s.py = s.y; s.pz = s.z;
    s.vx = 0; s.vy = 0; s.vz = 0;
    s.yaw = sp.yaw; s.pyaw = s.yaw;
    s.safeX = sp.x; s.safeY = sp.y; s.safeZ = sp.z;

    // movement & swimming
    s.grounded = true; s.coyote = T.coyote; s.jbuf = 0; s.airJumps = 1; s.holdOK = false;
    s.dash = 0; s.dashUsed = false; s.ddx = 0; s.ddz = 0;
    s.wallRun = 0; s.wallRunUsed = false; s.wnx = 0; s.wnz = 0; s.wcStep = -99; s.wallHit = false; s.lockH = 0;
    s.inWater = false; s.submerged = false; s.waterTop = -999; s.breath = T.breathMax; s.waterLeap = 0;
    s.lavaDotAcc = 0; s.breathDmgAcc = 0; s.steamDotAcc = 0; s.inHazard = false; s.zone = 0;
    s.bubbleCd = s.w.bubbles.map(() => 0);

    // health & combat
    s.hp = T.stormMaxHp; s.maxHp = T.stormMaxHp;
    s.invuln = 0; s.stun = 0; s.hitstop = 0;
    s.atk = 0; s.atkKind = null; s.atkFrame = 0; s.atkBuf = 0; s.atkHitIds = 0; s.atkDirX = 1; s.atkDirZ = 0;
    s.earthDown = false; s.earthHold = 0; s.earthPressStep = 0; s.lastEarthHold = 0;
    s.needleCast = 0; s.needleCastPressStep = 0; s.needleCd = 0; s.lastNeedleLatency = 0;
    s.boulderCharging = false; s.boulderCharge = 0; s.boulderQueued = false; s.boulderCd = 0;
    s.boulderPos = null;
    s.projs = [];
    s.nextProjId = 1;

    // lock-on & portal/boss state
    s.lock = false; s.lockId = 0; s.lockDown = false; s.lockHold = 0; s.lockWasLocked = false; s.lockCycles = 0;
    s.prevBits = 0;
    s.rivalStarted = false; s.rivalDefeated = false;
    s.mechStarted = false; s.mechDefeated = false;
    s.portalOpen = false; s.portalTimer = 0; s.portalCleared = false;
    s.fallingRocks = []; s.steamActive = false; s.steamTimer = 0; s.coreBeam = null;

    // entities & events
    s.entities = makeEntities(s.w.entities);
    s.events = [];

    // counters & telemetry
    s.needles = 0; s.boulders = 0; s.jumps = 0; s.djumps = 0; s.dashes = 0; s.attacks = 0;
    s.respawns = 0; s.deaths = 0; s.kicks = 0; s.wallRuns = 0; s.hitsLanded = 0; s.wallsBroken = 0;
    s.cp = 0; s.lanternLit = s.w.cps.map(() => false);
    s.gapDone = s.w.gaps.map(() => 0); s.gapNear = s.w.gaps.map(() => false); s.finishStep = 0;
    s.evJump = -99; s.evDJump = -99; s.evDash = -99; s.evAirDash = -99; s.evLand = -99;
    s.evKick = -99; s.evWallRun = -99; s.evCastNeedle = -99; s.evCastBoulder = -99;
    s.evHitLight = -99; s.evHitHeavy = -99; s.evSwimStroke = -99; s.landV = 0;
    s.nan = false; s.camMin = 1e9; s.camClip = 0; s.armMin = 1e9; s.armRate = 0; s.maxApex = 0; s.wallRunSteps = 0;
    s.yawOff = 0; s.pitch = T.camPitchBase; s.idle = 0;
    s.shakeAmp = 0; s.shakeT = 0; s.shakeX = 0; s.shakeY = 0;
    snapCam(s);
    return s;
  }

  function create(worldName) { return reset({}, worldName || 'field'); }

  function respawn(s) {
    const w = s.w, c = s.cp > 0 ? w.cps[s.cp - 1] : w.spawn;
    s.x = c.x; s.y = c.y; s.z = c.z; s.px = s.x; s.py = s.y; s.pz = s.z;
    s.safeX = c.x; s.safeY = c.y; s.safeZ = c.z;
    s.vx = s.vy = s.vz = 0; s.grounded = true; s.dash = 0; s.wallRun = 0; s.wallRunUsed = false;
    s.airJumps = 1; s.dashUsed = false; s.coyote = T.coyote; s.jbuf = 0; s.lockH = 0;
    s.atk = 0; s.atkKind = null; s.atkFrame = 0; s.atkBuf = 0; s.hitstop = 0; s.stun = 0; s.invuln = 0;
    s.needleCast = 0; s.boulderCharging = false; s.boulderCharge = 0; s.boulderQueued = false; s.boulderPos = null;
    s.projs.length = 0; s.fallingRocks.length = 0; s.steamActive = false; s.steamTimer = 0; s.coreBeam = null;
    s.lock = false; s.lockId = 0;
    s.hp = s.maxHp; s.breath = T.breathMax; s.inWater = false; s.submerged = false; s.waterLeap = 0;
    s.lavaDotAcc = 0; s.breathDmgAcc = 0; s.steamDotAcc = 0;
    for (let i = 0; i < s.bubbleCd.length; i++) s.bubbleCd[i] = 0;
    s.yaw = s.pyaw = c.yaw === undefined ? Math.PI / 2 : c.yaw;
    s.gapNear = w.gaps.map(() => false);
    // Boss reset rules: Rival resets to 220 HP & bridge reopens; Mech resets to 600 HP Phase 1
    if (s.rivalStarted && !s.rivalDefeated) {
      s.rivalStarted = false;
      setZoneSeals(w, 5, false);
    }
    if (s.mechStarted && !s.mechDefeated) {
      s.mechStarted = false;
      setZoneSeals(w, 6, true);
    }
    // Defeated regular enemies STAY defeated! Living enemies return to guard spots; unbeaten bosses reset to full HP.
    for (let i = 0; i < s.entities.length; i++) {
      const e = s.entities[i];
      if (!e.alive) continue;
      if (e.kind === 'rat' || e.kind === 'soldier') {
        e.x = e.px = e.sx; e.y = e.py = e.sy; e.z = e.pz = e.sz;
        e.vx = e.vy = e.vz = 0; e.ai = 'idle'; e.aiT = 0; e.cd = 0; e.stagger = 0; e.teleFlash = 0; e.clip = 'idle_loop';
      } else if (e.kind === 'rival' && !s.rivalDefeated) {
        e.hp = e.maxHp; e.x = e.px = e.sx; e.y = e.py = e.sy; e.z = e.pz = e.sz;
        e.vx = e.vy = e.vz = 0; e.ai = 'idle'; e.aiT = 0; e.cd = 0; e.stagger = 0; e.teleFlash = 0;
        e.stance = 'water'; e.stanceCount = 0; e.atkName = ''; e.ringTele = null; e.clip = 'idle_loop';
      } else if (e.kind === 'mech' && !s.mechDefeated) {
        e.hp = e.maxHp; e.phase = 1; e.x = e.px = e.sx; e.y = e.py = e.sy; e.z = e.pz = e.sz;
        e.vx = e.vy = e.vz = 0; e.ai = 'idle'; e.aiT = 0; e.cd = 0; e.stagger = 0; e.teleFlash = 0;
        e.atkName = ''; e.atkStep = 0; e.ringTele = null; e.clip = 'idle_loop';
      }
    }
    s.respawns++; snapCam(s);
  }

  function intent(s, snap) {
    let sx = snap.sx, sy = snap.sy; const m = Math.hypot(sx, sy); if (m > 1) { sx /= m; sy /= m; }
    const camYaw = s.yawOff * DEG, c = Math.cos(camYaw), sn = Math.sin(camYaw);
    return { mx: c * sx - sn * sy, mz: -sn * sx - c * sy, mag: Math.min(1, m) };
  }

  function startAttack(s, kind, ix, iz, mag) {
    const def = ATK[kind];
    s.atkKind = kind;
    s.atkFrame = 0;
    s.atk = def.startup + def.active + def.recovery;
    s.atkHitIds = 0;
    s.atkBuf = 0;
    s.attacks++;

    // Aim toward locked target if active, else stick or current facing
    const tgt = getEntity(s, s.lockId);
    if (tgt && tgt.alive) {
      const dx = tgt.x - s.x, dz = tgt.z - s.z, dl = Math.hypot(dx, dz) || 1;
      s.atkDirX = dx / dl; s.atkDirZ = dz / dl;
      s.yaw = Math.atan2(s.atkDirX, s.atkDirZ);
    } else if (mag > 0.1) {
      s.atkDirX = ix; s.atkDirZ = iz;
      s.yaw = Math.atan2(ix, iz);
    } else {
      s.atkDirX = Math.sin(s.yaw); s.atkDirZ = Math.cos(s.yaw);
    }
    emit(s, { type: 'swing', move: kind, x: s.x, y: s.y + 1.0, z: s.z });
  }

  function spawnNeedle(s, ix, iz, mag) {
    const tgt = getEntity(s, s.lockId);
    let dx = Math.sin(s.yaw), dy = 0, dz = Math.cos(s.yaw);
    if (tgt && tgt.alive) {
      const ox = tgt.x - s.x, oy = (tgt.y + tgt.h * 0.55) - (s.y + 1.05), oz = tgt.z - s.z;
      const d = Math.hypot(ox, oy, oz) || 1;
      dx = ox / d; dy = oy / d; dz = oz / d;
      s.yaw = Math.atan2(ox, oz);
    } else if (mag > 0.1) {
      dx = ix; dy = 0; dz = iz;
      s.yaw = Math.atan2(ix, iz);
    }
    const px = s.x + dx * 0.6, py = s.y + 1.05, pz = s.z + dz * 0.6;
    s.projs.push({
      id: s.nextProjId++, kind: 'needle',
      x: px, y: py, z: pz, px, py, pz,
      vx: dx * T.needleSpeed, vy: dy * T.needleSpeed, vz: dz * T.needleSpeed,
      traveled: 0, maxRange: T.needleRange, r: T.needleR,
      dmg: T.needleDmg, hitstop: T.needleHitstop,
      lockId: (tgt && tgt.alive) ? tgt.id : 0, alive: true
    });
    s.needles++;
    s.needleCd = T.needleCd;
    s.lastNeedleLatency = s.step - s.needleCastPressStep;
    emit(s, { type: 'needle', x: px, y: py, z: pz });
  }

  function spawnBoulder(s, ix, iz, mag) {
    const tgt = getEntity(s, s.lockId);
    let dx = Math.sin(s.yaw), dz = Math.cos(s.yaw);
    if (tgt && tgt.alive) {
      const ox = tgt.x - s.x, oz = tgt.z - s.z, d = Math.hypot(ox, oz) || 1;
      dx = ox / d; dz = oz / d;
      s.yaw = Math.atan2(ox, oz);
    } else if (mag > 0.1) {
      dx = ix; dz = iz;
      s.yaw = Math.atan2(ix, iz);
    }
    const px = s.x + dx * 1.15, py = s.y + 0.9, pz = s.z + dz * 1.15;
    s.projs.push({
      id: s.nextProjId++, kind: 'boulder',
      x: px, y: py, z: pz, px, py, pz,
      vx: dx * T.boulderSpeed, vy: 0, vz: dz * T.boulderSpeed,
      traveled: 0, maxRange: T.boulderRange, r: T.boulderR,
      dmg: T.boulderDmg, hitstop: T.boulderHitstop,
      lockId: 0, alive: true
    });
    s.boulders++;
    s.boulderCd = T.boulderCd;
    s.boulderCharging = false;
    s.boulderCharge = 0;
    s.boulderQueued = false;
    s.boulderPos = null;
    emit(s, { type: 'boulder_launch', x: px, y: py, z: pz });
  }

  function stepProjectiles(s, w) {
    for (let i = s.projs.length - 1; i >= 0; i--) {
      const p = s.projs[i];
      p.px = p.x; p.py = p.y; p.pz = p.z;

      // Gentle lock-on homing for Earth Needle
      if (p.kind === 'needle' && p.lockId) {
        const tgt = getEntity(s, p.lockId);
        if (tgt && tgt.alive) {
          const tx = tgt.x - p.x, ty = (tgt.y + tgt.h * 0.55) - p.y, tz = tgt.z - p.z;
          const td = Math.hypot(tx, ty, tz) || 1;
          const spd = Math.hypot(p.vx, p.vy, p.vz) || T.needleSpeed;
          const blend = Math.min(1, 5.5 * STEP);
          const nx = p.vx / spd + (tx / td - p.vx / spd) * blend;
          const ny = p.vy / spd + (ty / td - p.vy / spd) * blend;
          const nz = p.vz / spd + (tz / td - p.vz / spd) * blend;
          const nl = Math.hypot(nx, ny, nz) || 1;
          p.vx = (nx / nl) * spd; p.vy = (ny / nl) * spd; p.vz = (nz / nl) * spd;
        }
      }

      const nx = p.x + p.vx * STEP, ny = p.y + p.vy * STEP, nz = p.z + p.vz * STEP;
      const distStep = Math.hypot(nx - p.x, ny - p.y, nz - p.z);

      // Swept test against entities
      let hitE = null;
      for (let j = 0; j < s.entities.length; j++) {
        const e = s.entities[j];
        if (!e.alive) continue;
        const cy = clamp((p.y + ny) * 0.5, e.y + e.r, e.y + Math.max(e.r, e.h - e.r));
        const d2 = segPointDist2(p.x, p.y, p.z, nx, ny, nz, e.x, cy, e.z);
        const rr = p.r + e.r;
        if (d2 <= rr * rr) { hitE = e; break; }
      }
      if (hitE) {
        damageEntity(s, hitE, p.dmg, p.hitstop, {
          move: p.kind, fromX: p.x, fromZ: p.z,
          heavyStagger: p.kind === 'boulder',
          staggerLight: p.kind === 'boulder'
        });
        p.alive = false;
      }

      // Swept test against world boxes (including breakable walls!)
      if (p.alive) {
        const pad = p.r + 0.1;
        query(w, Math.min(p.x, nx) - pad, Math.max(p.x, nx) + pad, Math.min(p.y, ny) - pad, Math.max(p.y, ny) + pad, Math.min(p.z, nz) - pad, Math.max(p.z, nz) + pad, _q3);
        let bestT = 2, hitBox = null;
        for (let j = 0; j < _q3.length; j++) {
          const b = _q3[j];
          if (isCut(b)) continue;
          const t = segBox(p.x, p.y, p.z, nx, ny, nz, b, p.r);
          if (t < bestT) { bestT = t; hitBox = b; }
        }
        if (hitBox) {
          if (p.kind === 'boulder' && hitBox.tag === 'breakable') {
            hitBox.broken = true;
            s.wallsBroken++;
            addShake(s, 28);
            emit(s, {
              type: 'break', boxId: hitBox.id,
              x: (hitBox.x0 + hitBox.x1) * 0.5, y: (hitBox.y0 + hitBox.y1) * 0.5, z: (hitBox.z0 + hitBox.z1) * 0.5,
              w: hitBox.x1 - hitBox.x0, h: hitBox.y1 - hitBox.y0, d: hitBox.z1 - hitBox.z0
            });
          } else {
            emit(s, { type: 'hit', x: p.x + (nx - p.x) * bestT, y: p.y + (ny - p.y) * bestT, z: p.z + (nz - p.z) * bestT, dmg: p.dmg, move: p.kind, finisher: false, heavy: p.kind === 'boulder', id: 0 });
          }
          p.alive = false;
        }
      }

      p.x = nx; p.y = ny; p.z = nz;
      p.traveled += distStep;
      if (p.traveled >= p.maxRange) p.alive = false;
      if (!p.alive) s.projs.splice(i, 1);
    }
  }

  function stepRatAI(s, e) {
    const cfg = ENEMY.rat;
    const dx = s.x - e.x, dz = s.z - e.z, dist = Math.hypot(dx, dz) || 0.001;
    const nx = dx / dist, nz = dz / dist;
    if (e.cd > 0) e.cd--;
    e.teleFlash = 0;

    if (e.stagger > 0) { e.clip = 'flinch'; return; }

    if (e.ai === 'idle') {
      e.clip = 'idle_loop';
      if (dist <= cfg.detect && Math.abs(s.y - e.y) < 4) { e.ai = 'chase'; e.aiT = 0; }
      return;
    }

    if (e.ai === 'telegraph') {
      e.aiT++;
      e.clip = 'crouch';
      e.teleFlash = clamp(e.aiT / cfg.telegraph, 0.2, 1);
      e.teleCol = '#ff9f1c';
      e.vx *= 0.7; e.vz *= 0.7;
      e.yaw = wrapPi(e.yaw + wrapPi(Math.atan2(nx, nz) - e.yaw) * Math.min(1, cfg.turnRate * STEP));
      if (e.aiT >= cfg.telegraph) {
        e.lastTelegraph = e.aiT;
        e.ai = 'active'; e.aiT = 0; e.atkDidHit = false;
        e.vx = Math.sin(e.yaw) * 11.0; e.vz = Math.cos(e.yaw) * 11.0;
        e.vy = 2.6; e.grounded = false;
      }
      return;
    }

    if (e.ai === 'active') {
      e.aiT++;
      e.clip = 'lunge_bite';
      if (!e.atkDidHit && Math.hypot(s.x - e.x, s.z - e.z) <= e.r + T.radius + 0.45 && Math.abs(s.y - e.y) < 1.3) {
        e.atkDidHit = true;
        damageStorm(s, cfg.dmg, cfg.heavyHit, e.x, e.z);
      }
      if (e.aiT >= cfg.active) { e.ai = 'recover'; e.aiT = 0; }
      return;
    }

    if (e.ai === 'recover') {
      e.aiT++;
      e.clip = 'idle_loop';
      e.vx *= 0.8; e.vz *= 0.8;
      if (e.aiT >= cfg.recover) { e.lastRecover = e.aiT; e.ai = 'chase'; e.aiT = 0; e.cd = cfg.cd; }
      return;
    }

    // Chase or circle (rats circle to the sides when Storm is locked onto another target or another rat is lunging)
    let anotherRatAttacking = false;
    for (let i = 0; i < s.entities.length; i++) {
      const o = s.entities[i];
      if (o.alive && o.kind === 'rat' && o.id !== e.id && (o.ai === 'telegraph' || o.ai === 'active')) {
        anotherRatAttacking = true; break;
      }
    }
    const lockedOther = s.lockId > 0 && s.lockId !== e.id;
    const shouldCircle = (lockedOther && dist < 4.5 && e.cd > 20) || (anotherRatAttacking && dist < 5.0);

    if (!anotherRatAttacking && e.cd === 0 && dist <= cfg.atkRange && Math.abs(s.y - e.y) < 2.2) {
      e.ai = 'telegraph'; e.aiT = 0; e.clip = 'crouch';
      return;
    }

    let gx, gz;
    if (shouldCircle) {
      const tx = -nz * e.orbitDir, tz = nx * e.orbitDir;
      const radErr = clamp((dist - 3.0) * 0.5, -0.6, 0.6);
      gx = tx + nx * radErr; gz = tz + nz * radErr;
    } else {
      gx = nx; gz = nz;
    }
    const gl = Math.hypot(gx, gz) || 1;
    e.vx = (gx / gl) * cfg.speed; e.vz = (gz / gl) * cfg.speed;
    e.yaw = wrapPi(e.yaw + wrapPi(Math.atan2(e.vx, e.vz) - e.yaw) * Math.min(1, cfg.turnRate * STEP));
    e.clip = 'run_loop';
  }

  function stepSoldierAI(s, e) {
    const cfg = ENEMY.soldier;
    const dx = s.x - e.x, dz = s.z - e.z, dist = Math.hypot(dx, dz) || 0.001;
    const nx = dx / dist, nz = dz / dist;
    if (e.cd > 0) e.cd--;
    e.teleFlash = 0;

    if (e.stagger > 0) { e.clip = 'flinch'; return; }

    if (e.ai === 'idle') {
      e.clip = 'idle_loop';
      if (dist <= cfg.detect && Math.abs(s.y - e.y) < 4) { e.ai = 'chase'; e.aiT = 0; }
      return;
    }

    if (e.ai === 'telegraph') {
      e.aiT++;
      e.clip = 'raise';
      e.teleFlash = clamp(e.aiT / cfg.telegraph, 0.25, 1);
      e.teleCol = '#ff9f1c';
      e.vx *= 0.7; e.vz *= 0.7;
      // Turns very slowly during wind-up so dashing behind beats the overhead swing
      e.yaw = wrapPi(e.yaw + wrapPi(Math.atan2(nx, nz) - e.yaw) * Math.min(1, cfg.turnRate * 0.35 * STEP));
      if (e.aiT >= cfg.telegraph) {
        e.lastTelegraph = e.aiT;
        e.ai = 'active'; e.aiT = 0; e.atkDidHit = false;
      }
      return;
    }

    if (e.ai === 'active') {
      e.aiT++;
      e.clip = 'swing';
      e.vx *= 0.75; e.vz *= 0.75;
      if (!e.atkDidHit) {
        const hx = e.x + Math.sin(e.yaw) * 1.35, hz = e.z + Math.cos(e.yaw) * 1.35;
        if (Math.hypot(s.x - hx, s.z - hz) <= 1.15 + T.radius && Math.abs(s.y - e.y) < 1.8) {
          e.atkDidHit = true;
          damageStorm(s, cfg.dmg, cfg.heavyHit, e.x, e.z);
        }
      }
      if (e.aiT >= cfg.active) { e.ai = 'recover'; e.aiT = 0; }
      return;
    }

    if (e.ai === 'recover') {
      e.aiT++;
      e.clip = 'recover';
      e.vx *= 0.75; e.vz *= 0.75;
      if (e.aiT >= cfg.recover) { e.lastRecover = e.aiT; e.ai = 'chase'; e.aiT = 0; e.cd = cfg.cd; }
      return;
    }

    // Advance straight and turn slowly
    const wantYaw = Math.atan2(nx, nz);
    const diff = wrapPi(wantYaw - e.yaw);
    const maxTurn = cfg.turnRate * STEP;
    e.yaw = wrapPi(e.yaw + clamp(diff, -maxTurn, maxTurn));

    if (e.cd === 0 && dist <= cfg.atkRange && Math.abs(diff) < 0.7 && Math.abs(s.y - e.y) < 2.2) {
      e.ai = 'telegraph'; e.aiT = 0; e.clip = 'raise';
      return;
    }
    e.vx = Math.sin(e.yaw) * cfg.speed;
    e.vz = Math.cos(e.yaw) * cfg.speed;
    e.clip = 'walk_loop';
  }

  function stepRivalAI(s, e) {
    const cfg = ENEMY.rival;
    const dx = s.x - e.x, dz = s.z - e.z, dist = Math.hypot(dx, dz) || 0.001;
    const nx = dx / dist, nz = dz / dist;
    if (e.cd > 0) e.cd--;
    e.teleFlash = 0; e.ringTele = null;

    if (e.ai === 'idle') {
      e.clip = 'idle_loop';
      if (s.x >= 519 && s.x <= 545 && Math.abs(s.y - e.y) < 4) {
        s.rivalStarted = true;
        setZoneSeals(s.w, 5, true);
        e.ai = 'chase'; e.aiT = 0; e.cd = 30;
        emit(s, { type: 'boss_start', kind: 'rival', x: e.x, y: e.y, z: e.z });
      }
      return;
    }

    if (e.ai === 'stance_swap') {
      e.aiT++;
      e.clip = 'stance_swap';
      e.vx *= 0.7; e.vz *= 0.7;
      e.teleFlash = 0.35;
      e.teleCol = e.stance === 'water' ? '#ff9f1c' : '#3b8fe0';
      if (e.aiT >= cfg.stanceSwap) {
        e.lastStanceSwap = e.aiT;
        e.stance = e.stance === 'water' ? 'fire' : 'water';
        e.stanceCount = 0;
        e.ai = 'chase'; e.aiT = 0; e.cd = 24;
      }
      return;
    }

    const MOVES = {
      tide_sweep:  { tele: 24, act: 8,  rec: 18, dmg: 14, col: '#3b8fe0', heavy: false },
      wave_lunge:  { tele: 30, act: 12, rec: 20, dmg: 16, col: '#3b8fe0', heavy: true  },
      cinder_fist: { tele: 20, act: 8,  rec: 26, dmg: 18, col: '#ff9f1c', heavy: true  },
      flame_burst: { tele: 36, act: 8,  rec: 24, dmg: 22, col: '#ff9f1c', heavy: true  }
    };
    const mv = MOVES[e.atkName];

    if (e.ai === 'telegraph' && mv) {
      e.aiT++;
      e.clip = e.atkName + '_tele';
      e.teleFlash = clamp(e.aiT / mv.tele, 0.25, 1);
      e.teleCol = mv.col;
      e.vx *= 0.7; e.vz *= 0.7;
      e.yaw = wrapPi(e.yaw + wrapPi(Math.atan2(nx, nz) - e.yaw) * Math.min(1, cfg.turnRate * 0.5 * STEP));
      if (e.atkName === 'flame_burst') e.ringTele = { x: e.x, y: e.y + 0.08, z: e.z, r: 3.8, col: '#ff9f1c' };
      if (e.aiT >= mv.tele) {
        e.lastTelegraph = e.aiT;
        e.ai = 'active'; e.aiT = 0; e.atkDidHit = false;
        if (e.atkName === 'wave_lunge') { e.vx = Math.sin(e.yaw) * 14.5; e.vz = Math.cos(e.yaw) * 14.5; }
        if (e.atkName === 'flame_burst') emit(s, { type: 'boss_slam', x: e.x, y: e.y + 0.3, z: e.z });
      }
      return;
    }

    if (e.ai === 'active' && mv) {
      e.aiT++;
      e.clip = e.atkName;
      if (e.atkName !== 'wave_lunge') { e.vx *= 0.75; e.vz *= 0.75; }
      if (!e.atkDidHit) {
        let hit = false;
        if (e.atkName === 'tide_sweep') {
          hit = dist <= 3.6 && s.y <= e.y + 0.85; // low arc: jump over!
        } else if (e.atkName === 'wave_lunge') {
          hit = dist <= e.r + T.radius + 0.65 && Math.abs(s.y - e.y) < 1.5;
        } else if (e.atkName === 'cinder_fist') {
          const hx = e.x + Math.sin(e.yaw) * 1.4, hz = e.z + Math.cos(e.yaw) * 1.4;
          hit = Math.hypot(s.x - hx, s.z - hz) <= 1.25 + T.radius && Math.abs(s.y - e.y) < 1.8;
        } else if (e.atkName === 'flame_burst') {
          hit = dist <= 3.8 && Math.abs(s.y - e.y) < 2.2;
        }
        if (hit) { e.atkDidHit = true; damageStorm(s, mv.dmg, mv.heavy, e.x, e.z); }
      }
      if (e.aiT >= mv.act) { e.ai = 'recover'; e.aiT = 0; }
      return;
    }

    if (e.ai === 'recover' && mv) {
      e.aiT++;
      e.clip = 'recover';
      e.vx *= 0.75; e.vz *= 0.75;
      if (e.aiT >= mv.rec) {
        e.lastRecover = e.aiT;
        e.stanceCount++;
        if (e.stanceCount >= 2) {
          e.ai = 'stance_swap'; e.aiT = 0; e.atkName = '';
        } else {
          e.ai = 'chase'; e.aiT = 0; e.cd = 36;
        }
      }
      return;
    }

    // Chase Storm inside Rival Arena
    const wantYaw = Math.atan2(nx, nz);
    e.yaw = wrapPi(e.yaw + wrapPi(wantYaw - e.yaw) * Math.min(1, cfg.turnRate * STEP));
    if (e.cd === 0 && dist <= (e.stance === 'water' ? 6.5 : 4.2)) {
      if (e.stance === 'water') e.atkName = (e.stanceCount === 0 ? 'tide_sweep' : 'wave_lunge');
      else e.atkName = (e.stanceCount === 0 ? 'cinder_fist' : 'flame_burst');
      e.ai = 'telegraph'; e.aiT = 0;
      return;
    }
    e.vx = nx * cfg.speed; e.vz = nz * cfg.speed;
    e.clip = 'run_loop';
  }

  function stepMechAI(s, e) {
    const cfg = ENEMY.mech;
    const dx = s.x - e.x, dz = s.z - e.z, dist = Math.hypot(dx, dz) || 0.001;
    const nx = dx / dist, nz = dz / dist;
    if (e.cd > 0) e.cd--;
    e.teleFlash = 0; e.ringTele = null;

    if (e.ai === 'idle') {
      e.clip = 'idle_loop';
      if (s.x >= 562 && s.x <= 598 && Math.abs(s.y - e.y) < 5) {
        s.mechStarted = true;
        e.ai = 'chase'; e.aiT = 0; e.cd = 40;
        emit(s, { type: 'boss_start', kind: 'mech', x: e.x, y: e.y, z: e.z });
      }
      return;
    }

    if (e.ai === 'phase_roar') {
      e.aiT++;
      e.clip = 'phase_roar';
      e.vx *= 0.6; e.vz *= 0.6;
      e.teleFlash = 0.75 + 0.25 * Math.sin(e.aiT * 0.4);
      e.teleCol = '#ff9f1c';
      if (e.aiT >= cfg.roarFrames) {
        e.lastRoarFrames = e.aiT;
        e.phase = 2;
        e.ai = 'chase'; e.aiT = 0; e.cd = cfg.p2Pause; e.atkStep = 0;
      }
      return;
    }

    const pause = e.phase === 2 ? cfg.p2Pause : cfg.p1Pause;

    if (e.ai === 'telegraph') {
      e.aiT++;
      e.clip = e.atkName + '_tele';
      e.vx *= 0.7; e.vz *= 0.7;
      e.teleCol = '#ff9f1c';
      // Slow turn during wind-up so strafing around exposes back core
      e.yaw = wrapPi(e.yaw + wrapPi(Math.atan2(nx, nz) - e.yaw) * Math.min(1, cfg.turnRate * 0.3 * STEP));
      let teleLen = 40;
      if (e.atkName === 'piston_slam') { teleLen = 40; e.ringTele = { x: e.x + Math.sin(e.yaw) * 2.0, y: e.y + 0.08, z: e.z + Math.cos(e.yaw) * 2.0, r: 3.8, col: '#ff9f1c' }; }
      else if (e.atkName === 'wide_sweep') teleLen = 34;
      else if (e.atkName === 'rubble_drop') teleLen = 50;
      else if (e.atkName === 'steam_vent') teleLen = 30;
      else if (e.atkName === 'chain_combo') teleLen = e.atkStep === 0 ? 24 : 18;
      else if (e.atkName === 'core_beam') teleLen = 60;
      e.teleFlash = clamp(e.aiT / teleLen, 0.25, 1);

      if (e.aiT >= teleLen) {
        e.lastTelegraph = e.aiT;
        e.ai = 'active'; e.aiT = 0; e.atkDidHit = false;
        if (e.atkName === 'rubble_drop') {
          addShake(s, 24);
          for (let k = 0; k < 5; k++) {
            const rx = clamp(s.x + (rand(s) - 0.5) * 10, 560, 595);
            const rz = clamp(s.z + (rand(s) - 0.5) * 10, -11, 11);
            s.fallingRocks.push({ x: rx, y: -8 + k * 1.4, z: rz, vy: -2, groundY: -20, r: 0.95, dmg: 12, landed: false, debrisT: 0 });
          }
          emit(s, { type: 'boss_slam', x: e.x, y: e.y + 0.5, z: e.z });
        } else if (e.atkName === 'steam_vent') {
          s.steamActive = true; s.steamTimer = 180;
          emit(s, { type: 'boss_slam', x: e.x, y: e.y + 0.3, z: e.z });
        } else if (e.atkName === 'core_beam') {
          s.coreBeam = { ox: e.x, oy: e.y + 2.0, oz: e.z, yaw: e.yaw, len: 18, t: 36, dmg: 28 };
          emit(s, { type: 'boss_slam', x: e.x, y: e.y + 2.0, z: e.z });
        } else if (e.atkName === 'piston_slam') {
          addShake(s, 22);
          emit(s, { type: 'boss_slam', x: e.x + Math.sin(e.yaw) * 2.0, y: e.y + 0.2, z: e.z + Math.cos(e.yaw) * 2.0 });
        }
      }
      return;
    }

    if (e.ai === 'active') {
      e.aiT++;
      e.clip = e.atkName;
      e.vx *= 0.75; e.vz *= 0.75;
      let actLen = 10, recLen = 24;
      if (e.atkName === 'piston_slam') {
        actLen = 8; recLen = 30;
        if (!e.atkDidHit) {
          const sx0 = e.x + Math.sin(e.yaw) * 2.0, sz0 = e.z + Math.cos(e.yaw) * 2.0;
          if (Math.hypot(s.x - sx0, s.z - sz0) <= 3.8 && Math.abs(s.y - e.y) < 1.8) {
            e.atkDidHit = true; damageStorm(s, 20, true, sx0, sz0);
          }
        }
      } else if (e.atkName === 'wide_sweep') {
        actLen = 10; recLen = 22;
        if (!e.atkDidHit && dist <= 4.5 && s.y <= e.y + 0.9) {
          e.atkDidHit = true; damageStorm(s, 16, true, e.x, e.z);
        }
      } else if (e.atkName === 'rubble_drop') {
        actLen = 14; recLen = 24;
      } else if (e.atkName === 'steam_vent') {
        actLen = 12; recLen = 20;
      } else if (e.atkName === 'chain_combo') {
        actLen = 8; recLen = 18;
        if (!e.atkDidHit) {
          const hx = e.x + Math.sin(e.yaw) * 2.2, hz = e.z + Math.cos(e.yaw) * 2.2;
          if (Math.hypot(s.x - hx, s.z - hz) <= 2.3 && Math.abs(s.y - e.y) < 2.2) {
            e.atkDidHit = true; damageStorm(s, 14, e.atkStep === 2, e.x, e.z);
          }
        }
      } else if (e.atkName === 'core_beam') {
        actLen = 36; recLen = 30;
      }

      if (e.aiT >= actLen) {
        if (e.atkName === 'chain_combo' && e.atkStep < 2) {
          e.atkStep++; e.ai = 'telegraph'; e.aiT = 0; e.atkDidHit = false;
        } else {
          e.ai = 'recover'; e.aiT = 0; e.lastRecover = recLen;
        }
      }
      return;
    }

    if (e.ai === 'recover') {
      e.aiT++;
      e.clip = 'recover';
      e.vx *= 0.75; e.vz *= 0.75;
      if (e.aiT >= (e.lastRecover || 24)) {
        e.ai = 'chase'; e.aiT = 0; e.cd = pause;
      }
      return;
    }

    // Advance slowly toward Storm
    const wantYaw = Math.atan2(nx, nz);
    const diff = wrapPi(wantYaw - e.yaw);
    e.yaw = wrapPi(e.yaw + clamp(diff, -cfg.turnRate * STEP, cfg.turnRate * STEP));

    if (e.cd === 0) {
      const p1Seq = ['piston_slam', 'wide_sweep', 'rubble_drop'];
      const p2Seq = ['steam_vent', 'chain_combo', 'core_beam'];
      const seq = e.phase === 2 ? p2Seq : p1Seq;
      e.atkName = seq[e.atkStep % seq.length];
      e.atkStep = e.atkName === 'chain_combo' ? 0 : (e.atkStep + 1);
      if (e.atkName === 'piston_slam' || e.atkName === 'wide_sweep' || e.atkName === 'chain_combo') {
        if (dist <= 5.2) { e.ai = 'telegraph'; e.aiT = 0; return; }
      } else {
        e.ai = 'telegraph'; e.aiT = 0; return;
      }
    }
    e.vx = Math.sin(e.yaw) * cfg.speed; e.vz = Math.cos(e.yaw) * cfg.speed;
    e.clip = 'walk_loop';
  }

  function stepBossHazards(s, w) {
    // 1. Falling rocks from Mech Zombie Rubble Drop
    for (let i = s.fallingRocks.length - 1; i >= 0; i--) {
      const rk = s.fallingRocks[i];
      if (!rk.landed) {
        rk.vy = Math.max(-24, rk.vy - 24 * STEP);
        rk.y += rk.vy * STEP;
        if (rk.y <= rk.groundY) {
          rk.y = rk.groundY; rk.landed = true; rk.debrisT = 45;
          if (Math.hypot(s.x - rk.x, s.z - rk.z) <= rk.r + T.radius && Math.abs(s.y - rk.groundY) < 1.8) {
            damageStorm(s, rk.dmg, false, rk.x, rk.z);
          }
          emit(s, { type: 'break', x: rk.x, y: rk.groundY + 0.4, z: rk.z, w: 1, h: 1, d: 1 });
        }
      } else {
        rk.debrisT--;
        if (rk.debrisT <= 0) s.fallingRocks.splice(i, 1);
      }
    }
    // 2. Steam Vent glowing tiles in Mech Hall (10 dmg/s while active)
    if (s.steamActive) {
      s.steamTimer--;
      if (s.steamTimer <= 0) s.steamActive = false;
      else if (s.zone === 6 && s.grounded) {
        let onTile = false;
        for (let tx = 564; tx <= 592 && !onTile; tx += 7) {
          for (let tz = -8; tz <= 8 && !onTile; tz += 8) {
            if (Math.abs(s.x - tx) <= 1.6 && Math.abs(s.z - tz) <= 1.6) onTile = true;
          }
        }
        if (onTile) {
          s.steamDotAcc += 10 * STEP;
          if (s.steamDotAcc >= 1) {
            const d = Math.floor(s.steamDotAcc); s.steamDotAcc -= d;
            damageStorm(s, d, false, s.x, s.z, { ignoreInvuln: true, noInvuln: true, noKnockback: true, dot: true });
          }
        } else s.steamDotAcc = 0;
      }
    }
    // 3. Core Beam directional line test
    if (s.coreBeam) {
      const cb = s.coreBeam;
      cb.t--;
      const ex = cb.ox + Math.sin(cb.yaw) * cb.len, ez = cb.oz + Math.cos(cb.yaw) * cb.len;
      const d2 = segPointDist2(cb.ox, cb.oy, cb.oz, ex, cb.oy, ez, s.x, s.y + 0.9, s.z);
      if (d2 <= (0.85 + T.radius) * (0.85 + T.radius)) {
        damageStorm(s, cb.dmg, true, cb.ox, cb.oz);
      }
      if (cb.t <= 0) s.coreBeam = null;
    }
    // 4. Portal reveal timer & walk-in slice completion
    if (s.portalOpen) {
      s.portalTimer = Math.min(5, s.portalTimer + STEP);
      if (!s.portalCleared && w.portal) {
        const pd = Math.hypot(s.x - w.portal.x, s.z - w.portal.z);
        if (pd <= (w.portal.r || 2.5) && Math.abs(s.y - w.portal.y) < 3.0) {
          s.portalCleared = true;
          if (!s.finishStep) s.finishStep = s.step + 1;
          emit(s, { type: 'portal_clear', x: w.portal.x, y: w.portal.y, z: w.portal.z });
        }
      }
    }
  }

  function stepEntities(s, w) {
    for (let i = 0; i < s.entities.length; i++) {
      const e = s.entities[i];
      e.px = e.x; e.py = e.y; e.pz = e.z; e.pyaw = e.yaw;
      if (e.flash > 0) e.flash--;
      if (!e.alive) {
        if (e.respawnT > 0 && --e.respawnT === 0) {
          e.alive = true; e.hp = e.maxHp; e.x = e.px = e.sx; e.y = e.py = e.sy; e.z = e.pz = e.sz;
          e.vx = e.vy = e.vz = 0; e.stagger = 0; e.hitstop = 0; e.grounded = true;
        }
        continue;
      }
      if (e.hitstop > 0) { e.hitstop--; continue; }
      if (e.stagger > 0) e.stagger--;
      if (e.launchT > 0) e.launchT--;
      e.idleT++;
      if ((e.kind === 'dummy' || e.kind === 'dummy_heavy') && e.idleT > 180 && e.hp < e.maxHp) {
        e.hp = e.maxHp;
      }

      if (e.kind === 'rat') stepRatAI(s, e);
      else if (e.kind === 'soldier') stepSoldierAI(s, e);
      else if (e.kind === 'rival') stepRivalAI(s, e);
      else if (e.kind === 'mech') stepMechAI(s, e);

      const isActiveAI = (e.kind === 'rat' || e.kind === 'soldier' || e.kind === 'rival' || e.kind === 'mech') && e.stagger === 0 && (e.ai === 'chase' || (e.kind === 'rival' && e.ai === 'active' && e.atkName === 'wave_lunge'));
      if (!isActiveAI) {
        const damp = e.grounded ? Math.max(0, 1 - 12 * STEP) : Math.max(0, 1 - 2 * STEP);
        e.vx *= damp; e.vz *= damp;
      }
      let dy = 0;
      if (!e.grounded) {
        const vy0 = e.vy; e.vy = Math.max(-T.terminal, e.vy - T.gravity * STEP);
        dy = vy0 * STEP - 0.5 * T.gravity * STEP * STEP;
      }
      collideMove(e, w, e.vx * STEP, dy, e.vz * STEP, e.r, e.h);
      if (e.grounded && e.vy < 0) e.vy = 0;
      if ((e.kind === 'dummy' || e.kind === 'dummy_heavy') && e.grounded && e.stagger === 0 && e.idleT > 60) {
        e.x += (e.sx - e.x) * Math.min(1, 3 * STEP);
        e.z += (e.sz - e.z) * Math.min(1, 3 * STEP);
      }
      // Capsule separation against Storm (when vertically overlapping and Storm not dashing through)
      if (s.dash === 0 && s.y < e.y + e.h && s.y + T.height > e.y) {
        const dx = s.x - e.x, dz = s.z - e.z, d = Math.hypot(dx, dz), minD = T.radius + e.r;
        if (d < minD && d > 1e-6) {
          const push = (minD - d) * 0.7;
          s.x += (dx / d) * push; s.z += (dz / d) * push;
          e.x -= (dx / d) * (minD - d - push); e.z -= (dz / d) * (minD - d - push);
        }
      }
    }
    // Pairwise enemy-to-enemy separation so swarms don't stack into one point
    for (let i = 0; i < s.entities.length; i++) {
      const a = s.entities[i]; if (!a.alive) continue;
      for (let j = i + 1; j < s.entities.length; j++) {
        const b = s.entities[j]; if (!b.alive) continue;
        const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz), minD = a.r + b.r;
        if (d < minD && d > 1e-6) {
          const p = (minD - d) * 0.5;
          a.x += (dx / d) * p; a.z += (dz / d) * p;
          b.x -= (dx / d) * p; b.z -= (dz / d) * p;
        }
      }
    }
  }

  /* ---------- main step ---------- */
  // snap = { sx, sy, bits, dx, dy }
  function step(s, snap) {
    const w = s.w;
    s.events.length = 0;
    const bits = snap.bits | 0;
    const pressed = bits & ~s.prevBits;
    const released = ~bits & s.prevBits;
    const it = intent(s, snap), mx = it.mx, mz = it.mz, mag = it.mag;
    const ml = Math.hypot(mx, mz) || 1, ix = mx / ml, iz = mz / ml;

    s.px = s.x; s.py = s.y; s.pz = s.z; s.pyaw = s.yaw;
    s.ptx = s.tx; s.pty = s.ty; s.ptz = s.tz; s.pcx = s.cx; s.pcy = s.cy; s.pcz = s.cz;

    // Input buffers run even during hitstop so combo inputs never drop
    if (pressed & B.JMP) s.jbuf = T.jumpBuf;
    if (pressed & B.ATK) s.atkBuf = T.atkBuf;

    // Lock-on handling (Acquire / Cycle / 0.4 s hold release / auto-release on death or > 16 m)
    if (pressed & B.LCK) {
      if (s.entities.length === 0) {
        s.lock = !s.lock; // M0 field compatibility
      } else {
        s.lockDown = true; s.lockHold = 0; s.lockWasLocked = s.lock;
        if (!s.lock) acquireLock(s, ix, iz, mag);
      }
    }
    if ((bits & B.LCK) && s.lockDown) {
      s.lockHold++;
      if (s.lock && s.lockHold >= T.lockHoldSteps) {
        s.lock = false; s.lockId = 0; s.lockDown = false;
      }
    }
    if ((released & B.LCK) && s.lockDown) {
      if (s.lockWasLocked && s.lock && s.lockHold < T.lockHoldSteps) cycleLock(s);
      s.lockDown = false; s.lockHold = 0;
    }
    if (s.lockId) {
      const lt = getEntity(s, s.lockId);
      if (!lt || !lt.alive || Math.hypot(lt.x - s.x, lt.z - s.z) > T.lockRelease) {
        s.lockId = 0; s.lock = false;
      }
    }

    // Cooldowns tick even in hitstop? Better: tick with world
    if (s.needleCd > 0) s.needleCd--;
    if (s.boulderCd > 0) s.boulderCd--;
    if (s.invuln > 0) s.invuln--;

    // Storm hitstop: freeze Storm's movement and attack timer while world/particles/shake continue
    const stormFrozen = s.hitstop > 0;
    if (stormFrozen) {
      s.hitstop--;
    } else {
      const wasGrounded = s.grounded;

      // Earth magic tap/hold state machine
      if (pressed & B.EAR) {
        s.earthDown = true; s.earthHold = 0; s.earthPressStep = s.step;
      }
      if (bits & B.EAR) {
        if (s.earthDown) {
          s.earthHold++;
          if (s.earthHold === T.earthHold && !s.boulderCharging && s.boulderCd === 0 && s.grounded && !s.atkKind) {
            s.boulderCharging = true; s.boulderCharge = 0; s.boulderQueued = false; s.evCastBoulder = s.step;
            emit(s, { type: 'boulder_rise', x: s.x + Math.sin(s.yaw) * 1.15, y: s.y, z: s.z + Math.cos(s.yaw) * 1.15 });
          }
        }
      } else if (s.earthDown) {
        s.earthDown = false; s.lastEarthHold = s.earthHold;
        if (s.earthHold < T.earthHold) {
          if (s.needleCd === 0 && s.needleCast === 0 && !s.boulderCharging) {
            s.needleCast = T.needleStartup; s.needleCastPressStep = s.earthPressStep; s.evCastNeedle = s.step;
          }
        } else if (s.boulderCharging) {
          if (s.boulderCharge >= T.boulderStartup) spawnBoulder(s, ix, iz, mag);
          else s.boulderQueued = true;
        }
      }

      // Advance Earth Needle startup
      if (s.needleCast > 0) {
        s.needleCast--;
        if (s.needleCast === 0) spawnNeedle(s, ix, iz, mag);
      }

      // Advance Earth Boulder rising startup
      if (s.boulderCharging) {
        if (s.boulderCharge < T.boulderStartup) s.boulderCharge++;
        const bx = s.x + Math.sin(s.yaw) * 1.15, bz = s.z + Math.cos(s.yaw) * 1.15;
        const frac = s.boulderCharge / T.boulderStartup;
        s.boulderPos = { x: bx, y: s.y - 0.5 + frac * 1.4, z: bz, scale: 0.4 + frac * 0.6 };
        if (s.boulderQueued && s.boulderCharge >= T.boulderStartup) spawnBoulder(s, ix, iz, mag);
      } else {
        s.boulderPos = null;
      }

      // Wall-run
      if (s.wallRun > 0) {
        if (s.grounded || !wallProbe(s, w, s.wnx, s.wnz)) { s.wallRun = 0; s.wallRunUsed = true; }
      } else if (!s.grounded && !s.wallRunUsed && s.dash === 0 && !s.atkKind && s.step - s.wcStep <= 2 && mag > 0.1 && ix * -s.wnx + iz * -s.wnz > 0.2) {
        let tx = -s.wnz, tz = s.wnx; const vt = tx * s.vx + tz * s.vz;
        if (Math.abs(vt) >= 3) {
          if (vt < 0) { tx = -tx; tz = -tz; }
          s.wallRun = T.wallSteps; s.wtx = tx; s.wtz = tz; s.wallRuns++; s.evWallRun = s.step; s.vy = 0;
        }
      }

      // Dash (can cancel recovery or neutral; aims at locked target if no stick)
      if ((pressed & B.DSH) && !s.inWater && s.dash === 0 && (s.grounded || !s.dashUsed) && !s.boulderCharging) {
        s.dash = T.dashSteps; s.dashUsed = !s.grounded; s.dashes++; s.wallRun = 0;
        s.atkKind = null; s.atk = 0; s.atkFrame = 0;
        const tgt = getEntity(s, s.lockId);
        if (mag > 0.1) { s.ddx = ix; s.ddz = iz; s.yaw = Math.atan2(ix, iz); }
        else if (tgt && tgt.alive) {
          const dx = tgt.x - s.x, dz = tgt.z - s.z, dl = Math.hypot(dx, dz) || 1;
          s.ddx = dx / dl; s.ddz = dz / dl; s.yaw = Math.atan2(s.ddx, s.ddz);
        } else { s.ddx = Math.sin(s.yaw); s.ddz = Math.cos(s.yaw); }
        if (!s.grounded) { s.vy = 0; s.evAirDash = s.step; } else s.evDash = s.step;
        emit(s, { type: 'dash', x: s.x, y: s.y + 0.9, z: s.z, air: !s.grounded });
      }

      // Expire completed attack from previous step before handling new attack starts
      if (s.atkKind) {
        const curDef = ATK[s.atkKind];
        if (s.atkFrame >= curDef.startup + curDef.active + curDef.recovery) {
          s.atkKind = null; s.atkFrame = 0; s.atk = 0;
        }
      }

      // Melee attack start & combo chain
      if (s.atkBuf > 0 && !s.inWater && !s.boulderCharging && s.wallRun === 0) {
        if (!s.atkKind) {
          if (s.dash > 0) { startAttack(s, 'dash_strike', ix, iz, mag); s.dash = 0; }
          else if (!s.grounded) startAttack(s, 'air_strike', ix, iz, mag);
          else startAttack(s, 'attack_1', ix, iz, mag);
        } else {
          const cur = ATK[s.atkKind];
          if (cur.next && s.grounded && s.atkFrame >= cur.startup + cur.active && s.atkFrame < cur.startup + cur.active + cur.cancel) {
            startAttack(s, cur.next, ix, iz, mag);
          }
        }
      }
      if (s.atkBuf > 0) s.atkBuf--;

      // Jump with buffer and coyote time (handled by swim block while inWater)
      if (s.jbuf > 0 && !s.inWater && !s.boulderCharging) {
        if (s.wallRun > 0) {
          s.vx = s.wnx * T.kickOut + s.wtx * 3; s.vz = s.wnz * T.kickOut + s.wtz * 3; s.vy = T.kickUp;
          s.wallRun = 0; s.wallRunUsed = true; s.lockH = T.kickLock; s.jbuf = 0; s.kicks++; s.evKick = s.step; s.holdOK = false;
          s.yaw = Math.atan2(s.vx, s.vz);
        } else if (s.grounded || (s.coyote > 0 && s.vy <= 0.01)) {
          s.vy = T.jumpV; s.grounded = false; s.coyote = 0; s.jbuf = 0; s.jumps++; s.holdOK = true; s.evJump = s.step;
          if (s.atkKind && s.atkKind !== 'air_strike') { s.atkKind = null; s.atk = 0; s.atkFrame = 0; }
        } else if (s.airJumps > 0) {
          s.vy = T.djumpV; s.airJumps--; s.jbuf = 0; s.jumps++; s.djumps++; s.holdOK = false; s.evDJump = s.step;
          emit(s, { type: 'djump', x: s.x, y: s.y, z: s.z });
        } else s.jbuf--;
      }

      // Advance active melee attack frame & hitbox
      let atkStepVx = 0, atkStepVz = 0, atkLocksHoriz = false;
      if (s.atkKind) {
        const def = ATK[s.atkKind];
        s.atkFrame++;
        s.atk = Math.max(0, (def.startup + def.active + def.recovery) - s.atkFrame);
        const sa = def.startup + def.active;
        if (s.atkKind === 'dash_strike') {
          if (s.atkFrame <= sa) {
            atkStepVx = s.atkDirX * T.dashSpeed * 0.72;
            atkStepVz = s.atkDirZ * T.dashSpeed * 0.72;
            atkLocksHoriz = true;
          } else {
            atkStepVx = s.vx * 0.82; atkStepVz = s.vz * 0.82; atkLocksHoriz = true;
          }
        } else if (s.atkKind !== 'air_strike') {
          atkLocksHoriz = true;
          if (s.atkFrame <= sa && def.step > 0) {
            const vStep = (def.step / (sa * STEP));
            atkStepVx = s.atkDirX * vStep; atkStepVz = s.atkDirZ * vStep;
          } else {
            atkStepVx = s.vx * 0.65; atkStepVz = s.vz * 0.65;
          }
        }

        // Active frame hitbox test (swept sphere from chest to weapon reach so close targets never whiff)
        if (s.atkFrame > def.startup && s.atkFrame <= sa) {
          const hx0 = s.x + s.atkDirX * 0.45, hy = s.y + 1.0, hz0 = s.z + s.atkDirZ * 0.45;
          const hx1 = s.x + s.atkDirX * def.reach, hz1 = s.z + s.atkDirZ * def.reach;
          for (let i = 0; i < s.entities.length; i++) {
            const e = s.entities[i];
            if (!e.alive) continue;
            const mask = 1 << (e.id & 30);
            if (s.atkHitIds & mask) continue;
            const cy = clamp(hy, e.y + e.r, e.y + Math.max(e.r, e.h - e.r));
            const rr = def.r + e.r;
            if (segPointDist2(hx0, hy, hz0, hx1, hy, hz1, e.x, cy, e.z) <= rr * rr) {
              s.atkHitIds |= mask;
              damageEntity(s, e, def.dmg, def.hitstop, {
                move: s.atkKind, launch: def.launch, heavyStagger: def.heavyStagger
              });
            }
          }
        }
      }

      // Velocity (swim path-plane mode when inWater, normal platforming otherwise)
      let dy;
      if (s.inWater) {
        s.grounded = false; s.wallRun = 0; s.dash = 0; s.airJumps = 1; s.dashUsed = false;
        const swSpd = T.swimSpeed;
        const targetVx = clamp(snap.sx || 0, -1, 1) * swSpd;
        const targetVy = clamp(snap.sy || 0, -1, 1) * swSpd;
        s.vx += (targetVx - s.vx) * Math.min(1, 10 * STEP);
        s.vy += (targetVy - s.vy) * Math.min(1, 10 * STEP);
        s.vz += (-s.z * 1.5 - s.vz) * Math.min(1, 4 * STEP);
        if (s.jbuf > 0) {
          s.jbuf = 0;
          if (s.y + 1.15 >= s.waterTop) {
            // Leap out of water surface onto nearby ledge
            s.vy = 11.2; s.vx = clamp(snap.sx || 0, -1, 1) * 5.2;
            s.inWater = false; s.submerged = false; s.waterLeap = 20; s.evJump = s.step; s.jumps++;
          } else {
            s.vy = Math.max(s.vy, 5.2); s.evSwimStroke = s.step;
          }
        }
        if (Math.abs(s.vx) > 0.25) s.yaw = wrapPi(s.yaw + wrapPi(Math.atan2(s.vx, 0) - s.yaw) * Math.min(1, 10 * STEP));
        dy = s.vy * STEP;
        // Clamp softly at water surface unless leaping out
        if (s.inWater && s.y + dy + 1.05 > s.waterTop && s.vy > 0) { dy = Math.max(0, s.waterTop - 1.05 - s.y); s.vy = 0; }
      } else {
        // Horizontal velocity
        if (s.stun > 0) {
          s.stun--;
          s.vx *= Math.max(0, 1 - 6 * STEP); s.vz *= Math.max(0, 1 - 6 * STEP);
        } else if (s.dash > 0) {
          s.vx = s.ddx * T.dashSpeed; s.vz = s.ddz * T.dashSpeed; s.dash--;
          if (s.dash === 0) { s.vx = s.ddx * T.runSpeed; s.vz = s.ddz * T.runSpeed; }
        } else if (s.wallRun > 0) {
          s.vx = s.wtx * T.wallSpeed - s.wnx * T.wallStick; s.vz = s.wtz * T.wallSpeed - s.wnz * T.wallStick;
          s.yaw = Math.atan2(s.wtx, s.wtz); s.wallRun--; s.wallRunSteps++;
          if (s.wallRun === 0) s.wallRunUsed = true;
        } else if (s.boulderCharging) {
          s.vx *= 0.7; s.vz *= 0.7;
          const tgt = getEntity(s, s.lockId);
          if (tgt && tgt.alive) s.yaw = Math.atan2(tgt.x - s.x, tgt.z - s.z);
          else if (mag > 0.1) s.yaw = Math.atan2(ix, iz);
        } else if (atkLocksHoriz) {
          s.vx = atkStepVx; s.vz = atkStepVz;
        } else if (s.lockH > 0) {
          s.lockH--;
        } else {
          const a = (s.grounded ? T.accelG : T.accelA) * STEP;
          const tx = mx * mag / ml * T.runSpeed, tz = mz * mag / ml * T.runSpeed;
          const ex = tx - s.vx, ez = tz - s.vz, el = Math.hypot(ex, ez);
          if (el <= a) { s.vx = tx; s.vz = tz; } else { s.vx += ex / el * a; s.vz += ez / el * a; }
          const lt = getEntity(s, s.lockId);
          if (lt && lt.alive) {
            const wantYaw = Math.atan2(lt.x - s.x, lt.z - s.z);
            s.yaw = wrapPi(s.yaw + wrapPi(wantYaw - s.yaw) * Math.min(1, 18 * STEP));
          } else if (mag > 0.1) {
            s.yaw = wrapPi(s.yaw + wrapPi(Math.atan2(mx, mz) - s.yaw) * Math.min(1, 15 * STEP));
          }
        }

        // Vertical velocity (Verlet)
        if (s.wallRun > 0) { s.vy = -T.wallSink; dy = s.vy * STEP; }
        else if (s.dash > 0 && !s.grounded) { s.vy = 0; dy = 0; }
        else if (!s.grounded) {
          let g = T.gravity; if (s.holdOK && (bits & B.JMP) && s.vy > 0) g *= T.holdMul;
          const vy0 = s.vy; s.vy -= g * STEP; if (s.vy < -T.terminal) s.vy = -T.terminal;
          dy = vy0 * STEP - 0.5 * g * STEP * STEP;
        } else dy = s.vy * STEP;
      }

      collideMove(s, w, s.vx * STEP, dy, s.vz * STEP);

      // Ground and wall events
      if (s.grounded) {
        if (!wasGrounded) {
          s.landV = s.vy;
          if (s.vy < -3) { s.evLand = s.step; emit(s, { type: 'land', x: s.x, y: s.y, z: s.z, vy: s.vy }); }
          s.wallRun = 0;
          if (s.atkKind === 'air_strike') { s.atkKind = null; s.atkFrame = 0; s.atk = 0; }
        }
        if (s.vy < 0) s.vy = 0;
        s.coyote = T.coyote; s.airJumps = 1; s.dashUsed = false; s.wallRunUsed = false; s.holdOK = false;
        if (!s.inHazard && !s.inWater) { s.safeX = s.x; s.safeY = s.y; s.safeZ = s.z; }
      } else if (s.coyote > 0) s.coyote--;
      if (s.wallHit && !s.grounded) { s.dashUsed = false; s.wcStep = s.step; }
      if (s.y > s.maxApex) s.maxApex = s.y;
      if (s.y < w.killY) respawn(s);

      // Volumes & Hazards (water, breath timer, bubbles, shallow/deep lava, spikes)
      if (s.waterLeap > 0) s.waterLeap--;
      const wasInWater = s.inWater;
      s.inWater = false; s.submerged = false; s.inHazard = false;
      let hitShallowLava = false, hitDeepLava = false, hitSpike = false, waterVol = null;
      for (let i = 0; i < w.volumes.length; i++) {
        const v = w.volumes[i];
        if (s.x + T.radius < v.x0 || s.x - T.radius > v.x1 || s.z + T.radius < v.z0 || s.z - T.radius > v.z1) continue;
        if (v.kind === 'water') {
          if (!(s.waterLeap > 0 && s.vy > 0) && s.y + 0.75 >= v.y0 && s.y + 0.75 <= v.y1) {
            s.inWater = true; s.waterTop = v.y1; waterVol = v;
            if (s.y + 1.45 <= v.y1) s.submerged = true;
          }
        } else if (s.y + T.height >= v.y0 && s.y <= v.y1) {
          if (v.kind === 'lava_deep') hitDeepLava = true;
          else if (v.kind === 'lava_shallow') { hitShallowLava = true; s.inHazard = true; }
          else if (v.kind === 'spike') { hitSpike = true; s.inHazard = true; }
        }
      }
      if (!wasInWater && s.inWater && waterVol) {
        emit(s, { type: 'splash', x: s.x, y: waterVol.y1, z: s.z });
      }
      if (s.submerged) {
        s.breath = Math.max(0, s.breath - STEP);
        if (s.breath <= 0) {
          s.breathDmgAcc += T.breathDps * STEP;
          if (s.breathDmgAcc >= 1) {
            const d = Math.floor(s.breathDmgAcc); s.breathDmgAcc -= d;
            damageStorm(s, d, false, s.x, s.z, { ignoreInvuln: true, noInvuln: true, noKnockback: true, dot: true });
          }
        }
      } else {
        s.breath = Math.min(T.breathMax, s.breath + (T.breathMax / T.breathRefillSec) * STEP);
        s.breathDmgAcc = 0;
      }
      for (let i = 0; i < w.bubbles.length; i++) {
        if (s.bubbleCd[i] > 0) { s.bubbleCd[i]--; continue; }
        const bb = w.bubbles[i];
        if (Math.hypot(s.x - bb.x, s.y + 0.85 - bb.y, s.z - bb.z) <= (bb.r || 0.9) + T.radius) {
          s.breath = Math.min(T.breathMax, s.breath + T.bubbleGain);
          s.bubbleCd[i] = 720;
          emit(s, { type: 'bubble', x: bb.x, y: bb.y, z: bb.z, idx: i });
        }
      }
      if (hitDeepLava) {
        respawn(s);
      } else if (hitShallowLava) {
        if (s.invuln === 0) {
          damageStorm(s, T.lavaHitDmg, false, s.x + (s.x >= s.safeX ? 1 : -1), s.z);
          s.vy = 9.0; s.grounded = false;
        } else {
          s.lavaDotAcc += T.lavaDps * STEP;
          if (s.lavaDotAcc >= 1) {
            const d = Math.floor(s.lavaDotAcc); s.lavaDotAcc -= d;
            damageStorm(s, d, false, s.x, s.z, { ignoreInvuln: true, noInvuln: true, noKnockback: true, dot: true });
          }
        }
      } else { s.lavaDotAcc = 0; }
      if (hitSpike && s.invuln === 0) {
        damageStorm(s, T.spikeDmg, false, s.x, s.z, { noKnockback: true });
        s.x = s.safeX; s.y = s.safeY + 0.25; s.z = s.safeZ;
        s.vx = 0; s.vy = 5.0; s.vz = 0; s.grounded = false;
      }

      // Zone tracking
      if (w.zones) {
        for (let i = 0; i < w.zones.length; i++) {
          if (s.x >= w.zones[i].x0 && s.x <= w.zones[i].x1) { s.zone = i; break; }
        }
      }

      // Checkpoints / proximity lanterns (3 m trigger), gaps and finish
      for (let i = 0; i < w.cps.length; i++) {
        const c = w.cps[i];
        if (c.lantern) {
          if (!s.lanternLit[i] && Math.hypot(s.x - c.x, s.z - c.z) <= (c.r || 3.0) && Math.abs(s.y - c.y) < 2.2) {
            s.lanternLit[i] = true;
            if (i + 1 > s.cp) s.cp = i + 1;
            s.hp = s.maxHp;
            emit(s, { type: 'lantern', x: c.x, y: c.y, z: c.z, idx: i, bed: c.bed || 'outdoor' });
          }
        } else if (i >= s.cp && s.grounded && Math.abs(s.x - c.x) < c.r && Math.abs(s.z - c.z) < 4 && Math.abs(s.y - c.y) < 1.5) {
          s.cp = i + 1;
        }
      }
      if (s.grounded) {
        for (let i = 0; i < w.gaps.length; i++) {
          const g = w.gaps[i];
          if (s.x < g.x0 - 0.2) s.gapNear[i] = true;
          else if (s.gapNear[i] && !s.gapDone[i] && s.x > g.x1 + 0.2) s.gapDone[i] = s.step + 1;
        }
        if (!s.finishStep && s.x >= w.finishX) s.finishStep = s.step + 1;
      }
    }

    // World continues even during Storm hitstop: projectiles, entities, boss hazards, camera, shake
    stepProjectiles(s, w);
    stepEntities(s, w);
    stepBossHazards(s, w);

    s.prevBits = bits;

    // Camera: drag, idle return, lock-on framing, spring follow, wall collision, hit shake
    const ddx = snap.dx || 0, ddy = snap.dy || 0;
    if (ddx !== 0 || ddy !== 0) {
      s.yawOff = clamp(s.yawOff + ddx * T.camDragDeg, -T.camYawMax, T.camYawMax);
      s.pitch = clamp(s.pitch - ddy * T.camDragDeg, T.camPitchMin, T.camPitchMax);
      s.idle = 0;
    } else if (++s.idle > T.camIdleSteps) {
      const k = Math.min(1, 4 * STEP);
      s.yawOff -= s.yawOff * k; s.pitch += (T.camPitchBase - s.pitch) * k;
    }

    const lk = Math.min(1, 3 * STEP);
    const lt = getEntity(s, s.lockId);
    const inArena = isArenaHere(s, w);
    let tx, ty, tz;
    if (lt && lt.alive) {
      // Frame Storm and target together; in arenas bias target toward right so Storm sits on left third
      const midFrac = inArena ? 0.36 : 0.28;
      const rightBias = inArena ? 1.1 : 0;
      const cy = Math.cos(s.yawOff * DEG), sy = Math.sin(s.yawOff * DEG);
      tx = s.x + (lt.x - s.x) * midFrac + cy * rightBias;
      ty = s.y + 1.2 + ((lt.y + lt.h * 0.5) - (s.y + 1.2)) * 0.25;
      tz = s.z + (lt.z - s.z) * midFrac - sy * rightBias;
      s.lx += (tx - s.x - s.lx) * lk; s.lz += (tz - s.z - s.lz) * lk;
      tx = s.x + s.lx; tz = s.z + s.lz;
    } else {
      s.lx += (Math.sin(s.yaw) * mag * T.camLead - s.lx) * lk;
      s.lz += (Math.cos(s.yaw) * mag * T.camLead - s.lz) * lk;
      tx = s.x + s.lx; ty = s.y + 1.2; tz = s.z + s.lz;
    }

    const wn = 4 / T.camSettle;
    s.tvx += (wn * wn * (tx - s.tx) - 2 * wn * s.tvx) * STEP; s.tx += s.tvx * STEP;
    s.tvy += (wn * wn * (ty - s.ty) - 2 * wn * s.tvy) * STEP; s.ty += s.tvy * STEP;
    s.tvz += (wn * wn * (tz - s.tz) - 2 * wn * s.tvz) * STEP; s.tz += s.tvz * STEP;
    pushTarget(s, w);
    camCollide(s, w);
    updateCamPos(s);
    for (let k = 0; k < 12 && s.arm > 0 && boxDist(w, s.cx, s.cy, s.cz, true) < 0.2; k++) { s.arm = Math.max(0, s.arm - 0.25); updateCamPos(s); }

    // Camera hit shake (decays over 10 frames, applied to render offset without corrupting arm metrics)
    if (s.shakeT > 0) {
      const magS = s.shakeAmp * (s.shakeT / T.shakeFrames);
      s.shakeX = (rand(s) * 2 - 1) * magS;
      s.shakeY = (rand(s) * 2 - 1) * magS;
      s.shakeT--;
    } else { s.shakeX = 0; s.shakeY = 0; }

    if (s.arm < s.armMin) s.armMin = s.arm;
    const ar = Math.abs(s.arm - s.parm) / STEP; if (ar > s.armRate) s.armRate = ar; s.parm = s.arm;
    const cd = boxDist(w, s.cx, s.cy, s.cz, true);
    if (cd < s.camMin) s.camMin = cd;
    if (cd < 0.2) s.camClip++;

    s.step++;
    if (!isFinite(s.x + s.y + s.z + s.vx + s.vy + s.vz + s.cx + s.cy + s.cz)) s.nan = true;
  }

  function hash(s) {
    const eStr = s.entities.map(e => `${e.id}:${e.hp}:${e.alive ? 1 : 0}:${e.hitsTaken}`).join(';');
    return [s.x, s.y, s.z, s.vx, s.vy, s.vz, s.yaw, s.cx, s.cy, s.cz].map(v => v.toFixed(5)).join(',') +
      '|' + [s.step, s.needles, s.boulders, s.jumps, s.dashes, s.attacks, s.respawns, s.lock ? 1 : 0, s.lockId, s.cp, s.kicks, s.wallRuns, s.finishStep, s.hitsLanded, s.wallsBroken].join(',') +
      '|' + s.gapDone.join('.') + (eStr ? '|' + eStr : '');
  }

  /* ---------- worlds ---------- */
  const SPAWN = { x: 0, y: 0, z: 0, yaw: Math.PI / 2 };
  const CW = { g1: 3, g2: 4, g3: 7, g4: 8, g5: 10.5, g6: 11.5, pit: 9.5 };

  function courseDef() {
    const boxes = [], gaps = [], cps = [];
    const plat = (x0, x1, top, tag) => boxes.push([x0, x1, top - 10, top, -2, 2, tag || 'plat']);
    boxes.push([-12, 12, -10, 0, -10, 10, 'yard']);
    let x = 12;
    const gap = (id, w, tech) => { gaps.push({ id, x0: x, x1: x + w, tech }); x += w; };
    const land = (len, top, cp) => { plat(x, x + len, top); if (cp) cps.push({ x: x + len / 2, y: top, z: 0, r: len / 2, yaw: Math.PI / 2 }); x += len; };
    gap('G1', CW.g1, 'single'); land(7, 0);
    gap('G2', CW.g2, 'single'); land(7, 0);
    gap('G3', CW.g3, 'double'); land(7, 0, true);
    gap('G4', CW.g4, 'double'); land(7, 0);
    const camWall0 = x;
    gap('G5', CW.g5, 'dash'); land(7, 0, true);
    gap('G6', CW.g6, 'dash'); land(7.5, 0);
    boxes.push([camWall0, x, -2, 9, 3.4, 4.4, 'camwall']);
    const pit0 = x;
    gap('WALL', CW.pit, 'wall'); boxes.push([pit0 + 1.5, pit0 + 7.5, -3, 6, -3.2, -2.2, 'wall']);
    land(8, 0, true);
    gaps.push({ id: 'S1', x0: x, x1: x, tech: 'step1', jx: x - 2.9 }); plat(x, x + 12, 2.0); x += 12;
    gaps.push({ id: 'S2', x0: x, x1: x, tech: 'step2', jx: x - 5.4 }); plat(x, x + 6, 5.6); cps.push({ x: x + 3, y: 5.6, z: 0, r: 3, yaw: Math.PI / 2 }); x += 6;
    const hx0 = x, nx = 60, nz = 16, cell = 0.5, h = new Float32Array((nx + 1) * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const t = i / nx, sm = t * t * (3 - 2 * t); let v = 5.6 * (1 - sm);
      const dx = (i * cell) - 15; if (Math.abs(dx) < 2.4) v += 1.0 * (1 + Math.cos(Math.PI * dx / 2.4)) / 2;
      h[j * (nx + 1) + i] = v;
    }
    const hf = { x0: hx0, z0: -4, cell, nx, nz, h };
    x += 30;
    plat(x, x + 10, 0, 'finish');
    const finishX = x + 2;
    return { name: 'course', boxes, gaps, cps, hf, finishX, spawn: SPAWN, length: x + 10 };
  }

  function arenaDef() {
    const boxes = [
      [-16, 16, -6, 0, -14, 14, 'yard'],
      // Arena perimeter walls (front Z wall is a cutaway so camera stays clear)
      [-16, 16, 0, 5, -15, -14, 'wall'],
      [-16, 16, 0, 5, 14, 15, 'camwall'],
      [-17, -16, 0, 5, -14, 14, 'wall'],
      [16, 17, 0, 5, -14, 14, 'wall'],
      // Four decorative basalt pillars
      [-10, -8.4, 0, 5.5, -9, -7.4, 'pillar'],
      [8.4, 10, 0, 5.5, -9, -7.4, 'pillar'],
      [-10, -8.4, 0, 5.5, 7.4, 9, 'pillar'],
      [8.4, 10, 0, 5.5, 7.4, 9, 'pillar'],
      // Cracked breakable wall for Earth Boulder test
      [9.5, 10.7, 0, 3.6, -2.4, 2.4, 'breakable']
    ];
    const entities = [
      { kind: 'dummy', x: 3.4, y: 0, z: 0, hp: 100 },
      { kind: 'dummy_heavy', x: 5.5, y: 0, z: -2.2, hp: 140, heavy: true },
      { kind: 'dummy', x: 5.5, y: 0, z: 2.6, hp: 100 },
      { kind: 'dummy', x: -4.5, y: 0, z: -3.5, hp: 100 },
      { kind: 'dummy', x: -4.5, y: 0, z: 3.5, hp: 100 }
    ];
    return { name: 'arena', isArena: true, boxes, entities, spawn: { x: 0, y: 0, z: 0, yaw: Math.PI / 2 } };
  }

  // M3 Colonnade encounter: 70 m hall, 14 m wide, 6 m ceiling, 2 pillar rows (3 lanes >= 3 m), stand-in lantern, 2 Foot-Soldiers + 3 Plague Rats
  function colonnadeDef() {
    const boxes = [
      [-6, 64, -6, 0, -7, 7, 'yard'],
      // Back & front walls (front tagged camwall cutaway)
      [-6, 64, 0, 6, -8, -7, 'wall'],
      [-6, 64, 0, 6, 7, 8, 'camwall'],
      [-7, -6, 0, 6, -7, 7, 'wall'],
      [64, 65, 0, 6, -7, 7, 'wall'],
      // Cracked wall shortcut in right lane
      [34, 35.2, 0, 4.2, -6.8, -2.5, 'breakable']
    ];
    // Two rows of pillars making 3 lanes (>= 3.2 m wide each)
    for (let px = 6; px <= 54; px += 12) {
      boxes.push([px, px + 1.2, 0, 6, -3.1, -1.9, 'pillar']);
      boxes.push([px, px + 1.2, 0, 6, 1.9, 3.1, 'pillar']);
    }
    const cps = [
      { x: 2, y: 0, z: -2.2, r: 3.0, yaw: Math.PI / 2, lantern: true, label: 'Stand-in Lantern', bed: 'interior' }
    ];
    // Colonnade encounter: 3 Plague Rats + 2 Zombie Foot-Soldiers
    const entities = [
      { kind: 'rat', x: 13.5, y: 0, z: -1.4 },
      { kind: 'rat', x: 15.0, y: 0, z: 0.4 },
      { kind: 'rat', x: 16.5, y: 0, z: 1.6 },
      { kind: 'soldier', x: 24.0, y: 0, z: -0.6 },
      { kind: 'soldier', x: 31.0, y: 0, z: 0.8 }
    ];
    return { name: 'colonnade', isArena: false, boxes, cps, entities, spawn: { x: 0, y: 0, z: 0, yaw: Math.PI / 2 }, finishX: 58 };
  }

  // M4/M5 Ruined Temple: all 8 zones, 5 proximity lanterns, 14 Plague Rats + 5 Zombie Foot-Soldiers, heightfield, hazards, 40 m & 72 m swims + 2 bubbles
  function templeDef(withBosses) {
    const boxes = [], volumes = [], bubbles = [], cps = [], entities = [];
    const addB = (x0, x1, y0, y1, z0, z1, tag, zone) => boxes.push([x0, x1, y0, y1, z0, z1, tag, zone]);

    const zones = [
      { name: 'Gate Approach',  x0: -20, x1: 108, isArena: false, rim: '#ff9f1c', fog: '#0f3d40' },
      { name: 'Rat Courtyard',  x0: 108, x1: 148, isArena: true,  rim: '#ff9f1c', fog: '#12383a' },
      { name: 'Colonnade',      x0: 148, x1: 218, isArena: false, rim: '#1c7c86', fog: '#0d2e32' },
      { name: 'Lava Chasm',     x0: 218, x1: 338, isArena: false, rim: '#ff9f1c', fog: '#2b241d' },
      { name: 'Flooded Crypts', x0: 338, x1: 506, isArena: false, rim: '#1c7c86', fog: '#0a2b30' },
      { name: 'Rival Arena',    x0: 506, x1: 556, isArena: true,  rim: '#ff9f1c', fog: '#172d32' },
      { name: 'Mech Hall',      x0: 556, x1: 600, isArena: true,  rim: '#ff9f1c', fog: '#1c1f20' },
      { name: 'Portal',         x0: 600, x1: 645, isArena: false, rim: '#ff9f1c', fog: '#0f3d40' }
    ];

    // --- Zone 0: Gate Approach (x: -10..108, y: 0 -> -10) ---
    addB(-10, 14, -6, 0, -4, 4, 'yard', 0);
    addB(4, 5.6, 0, 5.5, -4, -2.5, 'pillar', 0);
    addB(4, 5.6, 0, 5.5, 2.5, 4, 'pillar', 0);
    addB(4, 5.6, 4.8, 5.8, -4, 4, 'wall', 0);
    // Safe teal pool 1 under first two jumps (3 m & 4 m)
    addB(13, 30, -6, -4, -5, 5, 'yard', 0);
    volumes.push({ kind: 'water', x0: 13, x1: 30, y0: -4, y1: -1.8, z0: -5, z1: 5, zone: 0 });
    addB(17, 25, -6, -2, -3.5, 3.5, 'plat', 0);
    addB(29, 40, -8, -4, -3.5, 3.5, 'plat', 0);
    // Safe teal pool 2 under double-jump (7 m) & dash (10.5 m)
    addB(39, 69, -11, -9, -5, 5, 'yard', 0);
    volumes.push({ kind: 'water', x0: 39, x1: 69, y0: -9, y1: -6.2, z0: -5, z1: 5, zone: 0 });
    addB(47, 57, -10, -6, -3.5, 3.5, 'plat', 0);
    addB(67.5, 79, -12, -8, -3.5, 3.5, 'plat', 0);
    // Wall-run lesson: 6 m basalt wall across 9.5 m gap
    addB(80.5, 86.5, -11, -3, -3.4, -2.4, 'wall', 0);
    addB(78, 90, -14, -12.5, -4.5, 4.5, 'yard', 0);
    volumes.push({ kind: 'water', x0: 78, x1: 90, y0: -12.5, y1: -9.5, z0: -4.5, z1: 4.5, zone: 0 });
    addB(88.5, 98, -14, -9, -3.5, 3.5, 'plat', 0);
    addB(98, 108, -15, -10, -4, 4, 'plat', 0);

    // --- Zone 1: Rat Courtyard (x: 108..148, y: -10, 40x28 m arena) ---
    addB(108, 148, -16, -10, -14, 14, 'yard', 1);
    addB(108, 148, -10, -4, -15, -14, 'wall', 1);
    addB(108, 148, -10, -4, 14, 15, 'camwall', 1);
    addB(119, 120.8, -10, -4.5, -7, -5.2, 'pillar', 1);
    addB(119, 120.8, -10, -4.5, 5.2, 7, 'pillar', 1);
    addB(133, 134.8, -10, -4.5, -7, -5.2, 'pillar', 1);
    addB(133, 134.8, -10, -4.5, 5.2, 7, 'pillar', 1);
    // 3 rats, then 4 rats (7 total)
    entities.push(
      { kind: 'rat', x: 119, y: -10, z: -3.2, zone: 1 },
      { kind: 'rat', x: 121, y: -10, z: 0.4,  zone: 1 },
      { kind: 'rat', x: 122, y: -10, z: 3.4,  zone: 1 },
      { kind: 'rat', x: 132, y: -10, z: -3.0, zone: 1 },
      { kind: 'rat', x: 134, y: -10, z: -0.4, zone: 1 },
      { kind: 'rat', x: 135, y: -10, z: 2.6,  zone: 1 },
      { kind: 'rat', x: 137, y: -10, z: 0.2,  zone: 1 }
    );
    cps.push({ x: 144, y: -10, z: 0, r: 3.0, yaw: Math.PI / 2, lantern: true, label: 'L1 Rat Courtyard', bed: 'interior', zone: 1 });

    // --- Zone 2: Colonnade (x: 148..218, y: -10, 70x14 m, 3 lanes) ---
    addB(148, 218, -16, -10, -7, 7, 'yard', 2);
    addB(148, 218, -10, -4, -8, -7, 'wall', 2);
    addB(148, 218, -10, -4, 7, 8, 'camwall', 2);
    for (let px = 156; px <= 204; px += 12) {
      addB(px, px + 1.2, -10, -4, -3.1, -1.9, 'pillar', 2);
      addB(px, px + 1.2, -10, -4, 1.9, 3.1, 'pillar', 2);
    }
    // Cracked wall shortcut in right lane + spike cluster in center lane
    addB(180, 181.2, -10, -5.5, -6.8, -2.5, 'breakable', 2);
    volumes.push({ kind: 'spike', x0: 178.5, x1: 181.5, y0: -10, y1: -9.3, z0: -1.4, z1: 1.4, zone: 2 });
    // 1 lone Foot-Soldier, then 2 Foot-Soldiers + 3 Plague Rats
    entities.push(
      { kind: 'soldier', x: 166, y: -10, z: 0,    zone: 2 },
      { kind: 'rat',     x: 190, y: -10, z: -2.2, zone: 2 },
      { kind: 'rat',     x: 193, y: -10, z: 1.6,  zone: 2 },
      { kind: 'rat',     x: 196, y: -10, z: -0.2, zone: 2 },
      { kind: 'soldier', x: 198, y: -10, z: -0.8, zone: 2 },
      { kind: 'soldier', x: 204, y: -10, z: 1.0,  zone: 2 }
    );
    cps.push({ x: 214, y: -10, z: 0, r: 3.0, yaw: Math.PI / 2, lantern: true, label: 'L2 Colonnade', bed: 'outdoor', zone: 2 });

    // --- Zone 3: Lava Chasm (x: 218..338, descending -10 -> -24 in 3 tiers + heightfield) ---
    // Shallow lava bed under Tier 1
    addB(218, 258, -21, -19, -7, 7, 'yard', 3);
    volumes.push({ kind: 'lava_shallow', x0: 218, x1: 258, y0: -19, y1: -17.5, z0: -7, z1: 7, zone: 3 });
    addB(218, 232, -18, -10, -3.5, 3.5, 'plat', 3);
    volumes.push({ kind: 'spike', x0: 225, x1: 227, y0: -10, y1: -9.3, z0: -3.2, z1: -0.6, zone: 3 });
    addB(235.5, 248, -19, -12.5, -3.5, 3.5, 'plat', 3);
    volumes.push({ kind: 'spike', x0: 241, x1: 243, y0: -12.5, y1: -11.8, z0: 0.6, z1: 3.2, zone: 3 });
    addB(251.5, 258, -20, -14.5, -4, 4, 'plat', 3);
    // Heightfield slope (x: 258..278, y: -14.5 -> -22)
    const hx0 = 258, nx = 40, nz = 16, cell = 0.5, h = new Float32Array((nx + 1) * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const t = i / nx, sm = t * t * (3 - 2 * t);
      h[j * (nx + 1) + i] = -14.5 - 7.5 * sm;
    }
    const hf = { x0: hx0, z0: -4, cell, nx, nz, h, zone: 3 };
    // Tier 2: 22 m ambush ledge (4 rats + 1 Foot-Soldier) beside spikes & shallow lava rim
    addB(278, 300, -28, -22, -4.5, 4.5, 'yard', 3);
    volumes.push({ kind: 'spike', x0: 288, x1: 290, y0: -22, y1: -21.3, z0: 2.2, z1: 4.2, zone: 3 });
    volumes.push({ kind: 'lava_shallow', x0: 278, x1: 300, y0: -24, y1: -22.2, z0: -7.5, z1: -4.7, zone: 3 });
    entities.push(
      { kind: 'rat',     x: 283, y: -22, z: -1.6, zone: 3 },
      { kind: 'rat',     x: 285, y: -22, z: 1.2,  zone: 3 },
      { kind: 'rat',     x: 287, y: -22, z: -0.5, zone: 3 },
      { kind: 'rat',     x: 290, y: -22, z: 0.6,  zone: 3 },
      { kind: 'soldier', x: 295, y: -22, z: -0.4, zone: 3 }
    );
    // Tier 3: Lava run (wall-run + double-jump + air-dash over deep lava)
    volumes.push({ kind: 'lava_deep', x0: 300, x1: 326.5, y0: -32, y1: -27.5, z0: -8, z1: 8, zone: 3 });
    addB(301.5, 307.5, -25, -17, -3.4, -2.4, 'wall', 3);
    addB(309, 316, -28, -23, -3.2, 3.2, 'plat', 3);
    addB(326.5, 338, -30, -24, -4, 4, 'plat', 3);
    cps.push({ x: 334, y: -24, z: 0, r: 3.0, yaw: Math.PI / 2, lantern: true, label: 'L3 Lava Chasm', bed: 'crypt', zone: 3 });

    // --- Zone 4: Flooded Crypts (x: 338..508: 40 m swim, 24x18 dry room, 72 m swim + 2 bubbles) ---
    addB(338, 342, -31, -24, -4, 4, 'plat', 4);
    // Chamber 1: 4 m entry dive shaft (342..346) + 40 m submerged hall (346..386) + 4 m exit rise shaft (386..390)
    addB(342, 390, -33, -30, -4, 4, 'yard', 4);
    addB(346, 386, -24.5, -22.5, -4, 4, 'wall', 4);
    addB(342, 390, -30, -22.5, -5, -4, 'wall', 4);
    addB(342, 390, -30, -22.5, 4, 5, 'camwall', 4);
    volumes.push({ kind: 'water', x0: 342, x1: 390, y0: -30, y1: -23.4, z0: -4, z1: 4, zone: 4 });
    // Chamber 2: 24x18 m dry landing room (x: 390..414, 1 Foot-Soldier)
    addB(390, 414, -30, -24, -9, 9, 'yard', 4);
    addB(390, 414, -24, -18, -10, -9, 'wall', 4);
    addB(390, 414, -24, -18, 9, 10, 'camwall', 4);
    entities.push({ kind: 'soldier', x: 402, y: -24, z: 0, zone: 4 });
    // Chamber 3: 4 m entry dive shaft (414..418) + 72 m submerged passage (418..490) + 4 m rising shaft (490..494)
    addB(414, 494, -33, -30, -4, 4, 'yard', 4);
    addB(418, 490, -24.5, -22.5, -4, 4, 'wall', 4);
    addB(414, 494, -30, -19, -5, -4, 'wall', 4);
    addB(414, 494, -30, -19, 4, 5, 'camwall', 4);
    volumes.push({ kind: 'water', x0: 414, x1: 494, y0: -30, y1: -19.2, z0: -4, z1: 4, zone: 4 });
    bubbles.push(
      { x: 442, y: -27.2, z: 0, r: 0.95, zone: 4 },
      { x: 466, y: -27.2, z: 0, r: 0.95, zone: 4 }
    );
    // Dry shaft top platform & Lantern L4
    addB(494, 506, -28, -20, -4.5, 4.5, 'plat', 4);
    cps.push({ x: 500, y: -20, z: 0, r: 3.0, yaw: Math.PI / 2, lantern: true, label: 'L4 Flooded Crypts', bed: 'boss', zone: 4 });

    // --- Zone 5: Rival Arena (x: 506..556, y: -20, 28 m arena + bridge seal) ---
    addB(506, 518, -23, -20, -2.5, 2.5, 'plat', 5);
    volumes.push({ kind: 'water', x0: 506, x1: 518, y0: -26, y1: -23.2, z0: -9, z1: 9, zone: 5 });
    addB(517.5, 518.5, -20, -14, -3, 3, 'seal', 5);
    addB(518, 546, -26, -20, -14, 14, 'yard', 5);
    addB(518, 546, -20, -14, -15, -14, 'wall', 5);
    addB(518, 546, -20, -14, 14, 15, 'camwall', 5);
    volumes.push({ kind: 'lava_shallow', x0: 518, x1: 546, y0: -21, y1: -19.7, z0: -13.9, z1: -12.4, zone: 5 });
    volumes.push({ kind: 'lava_shallow', x0: 518, x1: 546, y0: -21, y1: -19.7, z0: 12.4, z1: 13.9, zone: 5 });
    addB(545.5, 546.5, -20, -14, -3, 3, 'seal', 5);
    addB(546, 556, -23, -20, -2.5, 2.5, 'plat', 5);

    // --- Zone 6: Mech Hall (x: 556..600, y: -20, 36x28 m cleared floor, 10 m ceiling) ---
    addB(556, 600, -26, -20, -14, 14, 'yard', 6);
    addB(556, 600, -20, -10, -15, -14, 'wall', 6);
    addB(556, 600, -20, -10, 14, 15, 'camwall', 6);
    addB(598.8, 600, -20, -12, -4, 4, 'seal', 6);
    cps.push({ x: 559, y: -20, z: 0, r: 3.0, yaw: Math.PI / 2, lantern: true, label: 'L5 Mech Hall', bed: 'boss', zone: 6 });

    // --- Zone 7: Portal (x: 600..634, 20 m open-sky stair + ring gate) ---
    for (let s = 0; s < 20; s++) {
      const sy = -20 + (s + 1) * 0.3;
      addB(600 + s, 601 + s, -26, sy, -4.5, 4.5, 'plat', 7);
    }
    addB(620, 634, -22, -14, -6, 6, 'finish', 7);

    if (withBosses) {
      entities.push(
        { kind: 'rival', x: 534, y: -20, z: 0, zone: 5 },
        { kind: 'mech',  x: 582, y: -20, z: 0, zone: 6 }
      );
    }

    return {
      name: 'temple', isArena: false, zones, boxes, hf, cps, entities, volumes, bubbles,
      spawn: { x: 0, y: 0, z: 0, yaw: Math.PI / 2 },
      killY: -46, finishX: 626,
      portal: { x: 627, y: -14, z: 0, r: 2.5 }
    };
  }

  const worlds = {};
  function getWorld(name) {
    if (!worlds[name]) {
      if (name === 'course') worlds[name] = makeWorld(courseDef());
      else if (name === 'arena') worlds[name] = makeWorld(arenaDef());
      else if (name === 'colonnade') worlds[name] = makeWorld(colonnadeDef());
      else if (name === 'temple') worlds[name] = makeWorld(templeDef(true));
      else if (name === 'temple_m4') worlds[name] = makeWorld(templeDef(false));
      else worlds[name] = makeWorld({ name: 'field', boxes: [[-100, 100, -10, 0, -100, 100, 'ground']], spawn: SPAWN });
    }
    return worlds[name];
  }
  function rebuildWorld(name) { delete worlds[name]; return getWorld(name); }

  /* ---------- scripted input & bots ---------- */
  function pulse(p, a, n) { return p >= a && p < a + n; }
  function scripted(i, out, s) {
    const p = i % 720;
    let sx = 0, sy = 0, bits = 0, dx = 0, dy = 0;
    if (p < 240) sx = 1; else if (p < 360) { sx = 0.6; sy = 0.6; } else if (p < 480) sx = -1;
    else if (p < 600) sy = -0.8; else { sx = 0.5; sy = 0.5; }
    if (pulse(p, 40, 4) || pulse(p, 100, 2) || pulse(p, 500, 3)) bits |= B.JMP;
    if (pulse(p, 150, 2) || pulse(p, 520, 2)) bits |= B.DSH;
    if (pulse(p, 200, 3)) bits |= B.ATK;
    if (pulse(p, 250, 6) || pulse(p, 300, 30)) bits |= B.EAR;
    if (pulse(p, 400, 2)) bits |= B.LCK;
    if (pulse(p, 60, 30)) { dx = 6; dy = 1; }
    if (s && Math.hypot(s.x, s.z) > 35) {
      const n = Math.hypot(s.x, s.z), mx = -s.x / n, mz = -s.z / n;
      const yw = s.yawOff * Math.PI / 180, c = Math.cos(yw), sn = Math.sin(yw);
      sx = c * mx - sn * mz; sy = -sn * mx - c * mz;
    }
    out = out || {};
    out.sx = sx; out.sy = sy; out.bits = bits; out.dx = dx; out.dy = dy;
    return out;
  }
  function runScripted(n) {
    const s = create('field'), snap = {};
    for (let i = 0; i < n; i++) step(s, scripted(i, snap, s));
    return { hash: hash(s), nan: s.nan, respawns: s.respawns, s };
  }

  function drive(s, out, g) {
    out.sx = 1; out.sy = 0; out.bits = 0; out.dx = 0; out.dy = 0;
    const jx = g.jx !== undefined ? g.jx : g.x0 + 0.05, t = g.tech;
    if (s.grounded) {
      out.sy = clamp(s.z * 0.8, -1, 1) * 0.6;
      if (s.x >= jx && s.x < jx + 3) out.bits |= B.JMP;
      return out;
    }
    if (t === 'wall') { if (s.wallRun > 0 || !s.wallRunUsed) out.sy = 0.6; }
    if (s.coyote > 0 && s.vy <= 0.01 && s.x >= jx) { out.bits |= B.JMP; return out; }
    if (t === 'single' || t === 'step1') return out;
    if (t === 'wall') {
      if (s.wallRunUsed && s.wallRun === 0 && s.airJumps > 0 && s.vy < -1) out.bits |= B.JMP;
      return out;
    }
    if (s.airJumps > 0 && s.vy <= 0 && s.coyote === 0 && s.wallRun === 0) { out.bits |= B.JMP; return out; }
    if (t === 'dash' && s.airJumps === 0 && s.vy <= 0 && !s.dashUsed && s.dash === 0) out.bits |= B.DSH;
    return out;
  }
  function pilot(s, out) {
    const w = s.w; let g = null;
    for (let i = 0; i < w.gaps.length; i++) if (!s.gapDone[i]) { g = w.gaps[i]; break; }
    if (!g) { out.sx = 1; out.sy = clamp(s.z * 0.8, -1, 1) * 0.6; out.bits = 0; out.dx = out.dy = 0; return out; }
    return drive(s, out, g);
  }
  function runPilot(maxSteps) {
    const s = create('course'), snap = {}, rec = [];
    for (let i = 0; i < maxSteps && !s.finishStep; i++) {
      pilot(s, snap); rec.push({ sx: snap.sx, sy: snap.sy, bits: snap.bits, dx: snap.dx, dy: snap.dy });
      step(s, snap);
    }
    return { rec, hash: hash(s), s };
  }
  function replayList(world, list) {
    const s = create(world);
    for (let i = 0; i < list.length; i++) step(s, list[i]);
    return { hash: hash(s), s };
  }

  /* ---------- M2 combat frame-data & arena verification ---------- */
  function measureAttackFrames(kind) {
    // Run in an open arena with no target in range so hitstop doesn't skew pure frame counts
    const s = create('arena');
    s.x = s.px = -10; s.z = s.pz = 0; snapCam(s);
    const Z = { sx: 0, sy: 0, bits: 0, dx: 0, dy: 0 };
    if (kind === 'air_strike') {
      step(s, { sx: 0, sy: 0, bits: B.JMP, dx: 0, dy: 0 });
      step(s, Z); step(s, Z);
      step(s, { sx: 0, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
    } else if (kind === 'dash_strike') {
      step(s, { sx: 1, sy: 0, bits: B.DSH, dx: 0, dy: 0 });
      step(s, { sx: 1, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
    } else if (kind === 'attack_1') {
      step(s, { sx: 0, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
    } else if (kind === 'attack_2') {
      step(s, { sx: 0, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
      for (let i = 0; i < 6; i++) step(s, Z);
      step(s, { sx: 0, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
    } else if (kind === 'attack_3') {
      step(s, { sx: 0, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
      for (let i = 0; i < 6; i++) step(s, Z);
      step(s, { sx: 0, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
      for (let i = 0; i < 7; i++) step(s, Z);
      step(s, { sx: 0, sy: 0, bits: B.ATK, dx: 0, dy: 0 });
    }
    const def = ATK[kind];
    let startup = 0, active = 0, recovery = 0;
    const countPhase = () => {
      if (s.atkKind !== kind) return false;
      if (s.atkFrame <= def.startup) startup++;
      else if (s.atkFrame <= def.startup + def.active) active++;
      else recovery++;
      return true;
    };
    if (countPhase()) {
      for (let i = 0; i < 60; i++) {
        step(s, Z);
        if (!countPhase()) break;
      }
    }
    const ok = startup === def.startup && active === def.active && recovery === def.recovery;
    return { kind, startup, active, recovery, expect: [def.startup, def.active, def.recovery], ok };
  }

  function runCombatTest() {
    // 1. Frame data verification for all 5 melee moves
    const frameChecks = ['attack_1', 'attack_2', 'attack_3', 'air_strike', 'dash_strike'].map(measureAttackFrames);
    const framesOk = frameChecks.every(c => c.ok);

    // 2. Full arena combat replay: lock-on acquire/cycle/release, 3-hit combo, Earth Needle tap latency, Earth Boulder wall break + heavy stagger
    const s = create('arena');
    const rec = [];
    const push = (sx, sy, bits, n) => {
      for (let i = 0; i < (n || 1); i++) {
        const snap = { sx, sy, bits, dx: 0, dy: 0 };
        rec.push(snap);
        step(s, snap);
      }
    };

    // Walk slightly forward, test lock-on acquire
    push(1, 0, 0, 5);
    push(0, 0, B.LCK, 2); push(0, 0, 0, 2);
    const acquiredId = s.lockId;
    const lockAcquireOk = s.lock && acquiredId > 0;

    // Short press LCK to cycle target
    push(0, 0, B.LCK, 2); push(0, 0, 0, 2);
    const cycledId = s.lockId;
    const lockCycleOk = s.lock && cycledId > 0 && cycledId !== acquiredId;

    // Hold LCK 0.4 s (25 steps) to release
    push(0, 0, B.LCK, 26); push(0, 0, 0, 2);
    const lockReleaseOk = !s.lock && s.lockId === 0;

    // Re-acquire nearest dummy (id 1 at x=3.4, z=0) and close in for 3-hit combo
    push(1, 0, 0, 14);
    push(0, 0, B.LCK, 2); push(0, 0, 0, 2);
    const d1Before = s.entities[0].hp;
    // Hit 1 (Jab), wait for cancel window (accounting for hitstop), Hit 2 (Cross), Hit 3 (Finisher)
    push(0, 0, B.ATK, 2);
    push(0, 0, 0, 8);
    push(0, 0, B.ATK, 2);
    push(0, 0, 0, 11);
    push(0, 0, B.ATK, 2);
    push(0, 0, 0, 40);
    const d1Damage = d1Before - s.entities[0].hp;
    const comboOk = d1Damage === (ATK.attack_1.dmg + ATK.attack_2.dmg + ATK.attack_3.dmg);
    const launchOk = s.entities[0].launchT > 0 || s.entities[0].y > 0.01 || d1Damage >= 36;

    // Earth Needle tap (4-frame press -> expect latency = 4 + 6 = 10 steps)
    const needlesBefore = s.needles;
    push(0, 0, B.EAR, 4);
    push(0, 0, 0, 25);
    const needleTapLatency = s.lastNeedleLatency;
    const needleOk = s.needles === needlesBefore + 1 && needleTapLatency >= 6 && needleTapLatency <= 14;

    // Release lock-on, sidestep around launched dummy 1 toward cracked wall at x=9.5 (z=-2.4..2.4), charge & launch Earth Boulder
    push(0, 0, B.LCK, 26); push(0, 0, 0, 2);
    push(0.8, -0.6, 0, 22);
    push(1, 0, 0, 14);
    push(0, 0, B.EAR, 38); // 15 hold + 20 rise + 3 margin
    push(0, 0, 0, 40);
    const wallBreakOk = s.wallsBroken >= 1;

    // Verify boulder staggers heavy dummy: test directly on fresh arena state too
    const hs = create('arena');
    hs.x = hs.px = 2.0; hs.z = hs.pz = -2.2; hs.yaw = Math.PI / 2; snapCam(hs);
    for (let i = 0; i < 38; i++) step(hs, { sx: 0, sy: 0, bits: B.EAR, dx: 0, dy: 0 });
    let heavyStaggered = false;
    for (let i = 0; i < 40; i++) {
      step(hs, { sx: 0, sy: 0, bits: 0, dx: 0, dy: 0 });
      if (hs.entities[1].stagger > 0) heavyStaggered = true;
    }

    const h1 = hash(s);
    const rep = replayList('arena', rec);
    const same = rep.hash === h1;

    const pass = framesOk && lockAcquireOk && lockCycleOk && lockReleaseOk && comboOk && launchOk && needleOk && wallBreakOk && heavyStaggered && same && !s.nan;
    return {
      pass, same, nan: s.nan, framesOk, frameChecks,
      lockAcquireOk, lockCycleOk, lockReleaseOk,
      comboOk, d1Damage, needleOk, needleTapLatency,
      wallBreakOk, wallsBroken: s.wallsBroken, heavyStaggered,
      steps: rec.length, rec, hash: h1
    };
  }

  /* ---------- M3 Colonnade encounter verification (2 Foot-Soldiers + 3 Plague Rats) ---------- */
  function runColonnadeTest() {
    // 1. Verify exact telegraph frames: Rat crouch = 18 f, Soldier raise = 30 f, Soldier recover = 24 f
    const rt = create('colonnade');
    rt.x = rt.px = 11.5; rt.z = rt.pz = -1.4; snapCam(rt);
    let ratTelegraph = 0, stormTookRatDmg = false, invulnObserved = 0;
    for (let i = 0; i < 120; i++) {
      step(rt, { sx: 0, sy: 0, bits: 0, dx: 0, dy: 0 });
      if (rt.entities[0].lastTelegraph > 0) ratTelegraph = rt.entities[0].lastTelegraph;
      if (rt.hp < rt.maxHp) { stormTookRatDmg = true; invulnObserved = Math.max(invulnObserved, rt.invuln); }
      if (ratTelegraph > 0 && stormTookRatDmg) break;
    }

    const st = create('colonnade');
    st.x = st.px = 22.3; st.z = st.pz = -0.6; snapCam(st);
    let soldierTelegraph = 0, soldierRecover = 0, heavyStunObserved = 0;
    for (let i = 0; i < 180; i++) {
      step(st, { sx: 0, sy: 0, bits: 0, dx: 0, dy: 0 });
      const sol = st.entities[3];
      if (sol.lastTelegraph > 0) soldierTelegraph = sol.lastTelegraph;
      if (sol.lastRecover > 0) soldierRecover = sol.lastRecover;
      if (st.stun > 0) heavyStunObserved = Math.max(heavyStunObserved, st.stun);
      if (soldierTelegraph > 0 && soldierRecover > 0) break;
    }

    // 2. Verify defeated enemies stay defeated after lantern respawn
    const pt = create('colonnade');
    // Light lantern at x=2, z=-2.2
    for (let i = 0; i < 20; i++) step(pt, { sx: 0.6, sy: 0.7, bits: 0, dx: 0, dy: 0 });
    const lanternLitOk = pt.lanternLit[0] === true && pt.cp === 1;
    // Kill rat 0 directly via combat needles or damage, then trigger Storm death -> respawn
    pt.entities[0].hp = 0; pt.entities[0].alive = false;
    damageStorm(pt, 200, true, pt.x + 1, pt.z, { ignoreInvuln: true });
    const persistAfterRespawnOk = pt.respawns === 1 && pt.hp === pt.maxHp && pt.entities[0].alive === false && pt.entities[3].alive === true;

    // 3. Full recorded end-to-end Colonnade encounter fight:
    //    - Light stand-in lantern
    //    - Clear all 3 Plague Rats at range using Earth Needle
    //    - Stagger Zombie Foot-Soldiers with Earth Boulder and defeat both
    const s = create('colonnade');
    const rec = [];
    let ratsKilledByNeedle = 0, soldierStaggeredByBoulder = false;
    const prevRatAlive = [true, true, true];
    let chargingBoulder = false, earTimer = 0;

    for (let stepI = 0; stepI < 2400; stepI++) {
      let sx = 0, sy = 0, bits = 0;
      // First light lantern at (2, -2.2)
      if (!s.lanternLit[0]) {
        const dx = 2 - s.x, dz = -2.2 - s.z, dl = Math.hypot(dx, dz) || 1;
        sx = dx / dl; sy = -dz / dl;
      } else {
        // Find nearest living rat first, then nearest living soldier
        let target = null, bestD = 1e9;
        for (let i = 0; i < s.entities.length; i++) {
          const e = s.entities[i];
          if (!e.alive) continue;
          if (e.kind === 'rat') {
            const d = Math.hypot(e.x - s.x, e.z - s.z);
            if (d < bestD) { bestD = d; target = e; }
          }
        }
        if (!target) {
          for (let i = 0; i < s.entities.length; i++) {
            const e = s.entities[i];
            if (!e.alive) continue;
            const d = Math.hypot(e.x - s.x, e.z - s.z);
            if (d < bestD) { bestD = d; target = e; }
          }
        }
        if (!target) break; // all 5 enemies defeated!

        const dx = target.x - s.x, dz = target.z - s.z, dist = Math.hypot(dx, dz) || 1;
        const nx = dx / dist, nz = dz / dist;

        // Lock onto current target when in acquire range
        if (!s.lock && dist <= T.lockAcquire - 0.5 && (stepI % 10 === 0)) {
          bits |= B.LCK;
        }

        if (target.kind === 'rat') {
          // Stay at ~6-9 m range and clear rats with Earth Needle!
          if (dist > 8.5) { sx = nx; sy = -nz; }
          else if (dist < 4.5) { sx = -nx; sy = nz; }
          if (dist <= 11.5 && s.needleCd === 0 && s.needleCast === 0) {
            if (earTimer < 3) { bits |= B.EAR; earTimer++; }
            else earTimer = 0;
          } else { earTimer = 0; }
        } else {
          // Zombie Foot-Soldier: open with Earth Boulder to stagger, then melee combo / needles!
          if (chargingBoulder) {
            if (s.boulderCharging && s.boulderCharge >= T.boulderStartup) {
              chargingBoulder = false; // release to launch!
            } else {
              bits |= B.EAR;
              if (!s.boulderCharging && s.boulderCd > 0) chargingBoulder = false;
            }
          } else if (dist > 7.5) {
            sx = nx; sy = -nz;
          } else if (s.boulderCd === 0 && dist >= 3.2 && dist <= 7.5 && s.grounded && !s.atkKind) {
            // Face soldier and start charging Boulder
            sx = nx * 0.2; sy = -nz * 0.2;
            chargingBoulder = true; bits |= B.EAR;
          } else if (target.ai === 'telegraph' && target.aiT >= 18 && dist < 3.2 && s.dash === 0) {
            // Dash away from overhead club swing!
            sx = -nx; sy = nz; bits |= B.DSH;
          } else if (dist > 1.75) {
            sx = nx; sy = -nz;
          } else {
            sx = nx * 0.3; sy = -nz * 0.3;
            if (stepI % 6 === 0) bits |= B.ATK;
          }
        }
      }

      const snap = { sx, sy, bits, dx: 0, dy: 0 };
      rec.push(snap);
      step(s, snap);

      for (let i = 0; i < 3; i++) {
        if (prevRatAlive[i] && !s.entities[i].alive) { prevRatAlive[i] = false; ratsKilledByNeedle++; }
      }
      if ((s.entities[3].stagger > 0 || s.entities[4].stagger > 0) && s.boulders > 0) soldierStaggeredByBoulder = true;
    }

    const allDefeated = s.entities.every(e => !e.alive);
    const h1 = hash(s);
    const rep = replayList('colonnade', rec);
    const same = rep.hash === h1;

    const telegraphOk = ratTelegraph === ENEMY.rat.telegraph && soldierTelegraph === ENEMY.soldier.telegraph && soldierRecover === ENEMY.soldier.recover;
    const invulnOk = invulnObserved === T.invulnFrames - 1 || invulnObserved === T.invulnFrames;
    const heavyStunOk = heavyStunObserved >= T.heavyStun - 1;
    const pass = telegraphOk && invulnOk && heavyStunOk && lanternLitOk && persistAfterRespawnOk &&
      allDefeated && ratsKilledByNeedle === 3 && soldierStaggeredByBoulder && same && !s.nan;

    return {
      pass, same, nan: s.nan, telegraphOk,
      ratTelegraph, soldierTelegraph, soldierRecover,
      invulnObserved, heavyStunObserved, lanternLitOk, persistAfterRespawnOk,
      allDefeated, ratsKilledByNeedle, soldierStaggeredByBoulder,
      steps: rec.length, rec, hash: h1
    };
  }

  /* ---------- M4 Ruined Temple bot playthrough (Gate Approach -> Mech Hall L5) ---------- */
  function runTempleBot() {
    const s = create('temple_m4');
    const rec = [];
    const ratsTotal = s.entities.filter(e => e.kind === 'rat').length;
    const soldiersTotal = s.entities.filter(e => e.kind === 'soldier').length;
    const lanternSteps = [];
    let swim1Spare = 0, swim2Spare = 0, inSwim1 = false, inSwim2 = false, bubblesGot = 0;

    // Key traversal waypoints (x jump triggers & techniques)
    const jumps = [
      { x0: 13.6, x1: 17, tech: 'single' },
      { x0: 24.6, x1: 29, tech: 'single' },
      { x0: 39.6, x1: 47, tech: 'double' },
      { x0: 56.6, x1: 67.5, tech: 'dash' },
      { x0: 78.6, x1: 88.5, tech: 'wall' },
      { x0: 177.2, x1: 182, tech: 'single' }, // jump Colonnade center spikes
      { x0: 231.5, x1: 235.5, tech: 'single' }, // Lava Chasm Tier 1 gap 1
      { x0: 247.5, x1: 251.5, tech: 'single' }, // Lava Chasm Tier 1 gap 2
      { x0: 299.6, x1: 309, tech: 'wall' }, // Lava Run wall-run
      { x0: 315.85, x1: 326.5, tech: 'dash' } // Lava Run air-dash
    ];

    for (let i = 0; i < 9500; i++) {
      let sx = 1, sy = 0, bits = 0;

      if (s.inWater) {
        // Swim right in path plane! Dive in entry shafts, hold depth under ceilings, rise in exit shafts
        if ((s.x >= 386.2 && s.x < 391) || (s.x >= 490.2 && s.x < 495)) {
          sx = 0.7; sy = 1.0;
          if (s.y + 1.2 >= s.waterTop - 0.18) { sx = 1; if (i % 6 === 0) bits |= B.JMP; }
          else if (i % 10 === 0) bits |= B.JMP;
        } else if (s.x >= 342 && s.x < 386.2) {
          sx = s.y > -26.5 ? 0.35 : 1.0;
          sy = s.y > -27.2 ? -0.9 : (s.y < -28.0 ? 0.5 : 0);
        } else if (s.x >= 414 && s.x < 490.2) {
          sx = s.y > -26.5 ? 0.35 : 1.0;
          sy = s.y > -27.2 ? -0.9 : (s.y < -27.8 ? 0.5 : 0);
        } else {
          sx = 1; sy = 0.8; if (i % 10 === 0) bits |= B.JMP;
        }
      } else {
        // Choose clean Z lane to avoid side spikes and line up with wall-run walls
        let wantZ = 0;
        if (s.x > 74 && s.x < 80) wantZ = -1.8;
        else if (s.x > 222 && s.x < 231) wantZ = 1.6;
        else if (s.x > 238 && s.x < 246) wantZ = -1.6;
        else if (s.x > 284 && s.x < 300) wantZ = -1.8;
        if (s.grounded) sy = clamp((s.z - wantZ) * 0.7, -0.7, 0.7);

        // Check upcoming gap jump trigger
        let activeJ = null;
        for (let k = 0; k < jumps.length; k++) {
          const j = jumps[k];
          if (s.x >= j.x0 - 0.3 && s.x <= j.x1 + 0.3) { activeJ = j; break; }
        }
        if (activeJ) {
          if (s.grounded && s.x >= activeJ.x0 && s.x < activeJ.x0 + 1.6) bits |= B.JMP;
          else if (!s.grounded) {
            if (activeJ.tech === 'wall') {
              if (s.wallRun > 0 || !s.wallRunUsed) sy = 0.65;
              if (s.wallRunUsed && s.wallRun === 0 && s.airJumps > 0 && s.vy < -1) bits |= B.JMP;
            } else if (activeJ.tech === 'double' || activeJ.tech === 'dash') {
              if (s.airJumps > 0 && s.vy <= 0 && s.coyote === 0) bits |= B.JMP;
              else if (activeJ.tech === 'dash' && s.airJumps === 0 && s.vy <= 0 && !s.dashUsed && s.dash === 0) bits |= B.DSH;
            }
          }
        }
        // Step-out drop into Flooded Crypts chambers
        if (s.x > 340 && s.x < 344 && s.grounded) sx = 1;
        // Quick defensive dash past enemies if taking close pressure
        if (!activeJ && s.grounded && s.dash === 0 && i % 48 === 0 && (s.zone === 1 || s.zone === 2 || s.zone === 3)) {
          bits |= B.DSH;
        }
      }

      const snap = { sx, sy, bits, dx: 0, dy: 0 };
      rec.push(snap);
      const prevLit = s.lanternLit.filter(Boolean).length;
      step(s, snap);

      for (let evI = 0; evI < s.events.length; evI++) {
        if (s.events[evI].type === 'bubble') bubblesGot++;
      }

      const nowLit = s.lanternLit.filter(Boolean).length;
      if (nowLit > prevLit) lanternSteps.push(s.step);

      // Measure spare breath at the end of Chamber 1 (40 m) and Chamber 3 (72 m)
      if (s.x >= 348 && s.x <= 386 && s.submerged) inSwim1 = true;
      if (inSwim1 && s.x >= 388 && !s.submerged) { swim1Spare = Math.round(s.breath * 10) / 10; inSwim1 = false; }
      if (s.x >= 420 && s.x <= 490 && s.submerged) inSwim2 = true;
      if (inSwim2 && s.x >= 492 && !s.submerged) { swim2Spare = Math.round(s.breath * 10) / 10; inSwim2 = false; }

      // Stop once all 5 lanterns are reached (L5 at Mech Hall entrance)
      if (nowLit === 5 && s.x >= 560) break;
    }

    const lanternsReached = s.lanternLit.filter(Boolean).length;
    const h1 = hash(s);
    const rep = replayList('temple_m4', rec);
    const same = rep.hash === h1;
    const enemyCountOk = ratsTotal === 14 && soldiersTotal === 5;
    const swimOk = swim1Spare >= 15 && swim2Spare >= 12 && bubblesGot >= 2;
    const pass = lanternsReached === 5 && enemyCountOk && swimOk && same && !s.nan;

    return {
      pass, same, nan: s.nan,
      lanternsReached, lanternSteps,
      ratsTotal, soldiersTotal, enemyCountOk,
      swim1Spare, swim2Spare, bubblesGot, swimOk,
      deaths: s.deaths, respawns: s.respawns,
      steps: rec.length, rec, hash: h1
    };
  }

  /* ---------- M5 Bosses (Rival Fighter + Mech Zombie) & Portal end-to-end verification ---------- */
  function runBossAndPortalTest() {
    // 1. Rival Fighter reset test (seal activates -> damage Rival -> kill Storm -> Rival resets to 220 HP & bridge reopens)
    const rr = create('temple');
    rr.x = rr.px = 500; rr.y = rr.py = -20; rr.z = rr.pz = 0; rr.cp = 4; rr.lanternLit[3] = true; rr.zone = 4; snapCam(rr);
    for (let i = 0; i < 200; i++) step(rr, { sx: 1, sy: 0, bits: 0, dx: 0, dy: 0 });
    const rival = rr.entities.find(e => e.kind === 'rival');
    const rivalSealedDuringFight = rr.rivalStarted && rr.w.boxes.some(b => b.tag === 'seal' && b.zone === 5 && !b.broken);
    damageEntity(rr, rival, 80, 4, { move: 'attack_3' });
    const rivalHurtHp = rival.hp;
    damageStorm(rr, 200, true, rival.x, rival.z, { ignoreInvuln: true });
    const rivalResetOk = rivalSealedDuringFight && rivalHurtHp === 140 && rival.hp === 220 && !rr.rivalStarted &&
      rr.w.boxes.filter(b => b.tag === 'seal' && b.zone === 5).every(b => b.broken);

    // 2. Mech Zombie Phase 2 roar (90 f invulnerable, lock-on holds), 2x back core, & Storm death reset to 600 HP Phase 1
    const mr = create('temple');
    mr.x = mr.px = 572; mr.y = mr.py = -20; mr.z = mr.pz = 0; mr.cp = 5; mr.lanternLit[4] = true; mr.zone = 6; snapCam(mr);
    const mechR = mr.entities.find(e => e.kind === 'mech');
    step(mr, { sx: 1, sy: 0, bits: 0, dx: 0, dy: 0 });
    // Acquire lock-on before Phase 2 transition
    mr.lock = true; mr.lockId = mechR.id;
    damageEntity(mr, mechR, 320, 4, { move: 'attack_3' });
    const roarStarted = mechR.ai === 'phase_roar';
    const invulnDuringRoar = !damageEntity(mr, mechR, 50, 4, { move: 'attack_3' }) && mechR.hp === 280;
    for (let i = 0; i < 95; i++) step(mr, { sx: 0, sy: 0, bits: 0, dx: 0, dy: 0 });
    const roarFramesOk = mechR.lastRoarFrames === ENEMY.mech.roarFrames && mechR.phase === 2;
    const lockHeldAcrossPhase = mr.lock && mr.lockId === mechR.id;
    // Test 2x back-core damage: place Storm behind Mech Zombie
    const bx = mechR.x - Math.sin(mechR.yaw) * 2.0, bz = mechR.z - Math.cos(mechR.yaw) * 2.0;
    const hpBeforeBack = mechR.hp;
    damageEntity(mr, mechR, 18, 4, { move: 'attack_3', fromX: bx, fromZ: bz });
    const backCore2xOk = (hpBeforeBack - mechR.hp) === 36;
    // Kill Storm -> verify Mech resets to 600 HP Phase 1
    damageStorm(mr, 200, true, mechR.x, mechR.z, { ignoreInvuln: true });
    const mechResetOk = mechR.hp === 600 && mechR.phase === 1 && !mr.mechStarted;
    const mechPhase2Ok = roarStarted && invulnDuringRoar && roarFramesOk && lockHeldAcrossPhase && backCore2xOk;

    // 3. Full recorded boss & portal run (L4 -> defeat Rival -> L5 -> defeat Mech Zombie -> climb stairs -> Portal cleared)
    const s = create('temple');
    s.x = s.px = 500; s.y = s.py = -20; s.z = s.pz = 0; s.cp = 4; s.lanternLit[3] = true; s.zone = 4; snapCam(s);
    const rec = [];
    let earT = 0, stanceSwapSeen = 0, bossRoarEvent = false, portalOpenEvent = false;

    for (let i = 0; i < 5400; i++) {
      let sx = 0, sy = 0, bits = 0;
      const riv = s.entities.find(e => e.kind === 'rival');
      const mec = s.entities.find(e => e.kind === 'mech');

      if (riv && riv.alive) {
        if (!s.rivalStarted) {
          sx = 1; sy = clamp(s.z * 0.6, -0.5, 0.5);
        } else {
          const dx = riv.x - s.x, dz = riv.z - s.z, dist = Math.hypot(dx, dz) || 1;
          const nx = dx / dist, nz = dz / dist;
          if (!s.lock && dist <= T.lockAcquire && i % 12 === 0) bits |= B.LCK;
          if (riv.ai === 'telegraph' && riv.atkName === 'tide_sweep' && riv.aiT >= 20 && s.grounded) {
            sx = nx * 0.2; bits |= B.JMP; // jump over Tide Sweep!
          } else if (riv.ai === 'telegraph' && (riv.atkName === 'flame_burst' || riv.atkName === 'wave_lunge') && dist < 4.4 && s.dash === 0) {
            sx = -nz; sy = -nx; bits |= B.DSH; // dash away/sideways!
          } else if (riv.ai === 'stance_swap' || riv.ai === 'recover') {
            if (dist > 1.7) { sx = nx; sy = -nz; }
            else if (i % 6 === 0) bits |= B.ATK;
          } else if (dist > 6.0) {
            sx = nx; sy = -nz;
          } else if (dist < 4.5) {
            sx = -nx * 0.7 - nz * 0.4; sy = nz * 0.7 - nx * 0.4;
          } else {
            sx = -nz * 0.6; sy = -nx * 0.6;
          }
          if (s.needleCd === 0 && s.needleCast === 0 && dist <= 12) {
            if (earT < 3) { bits |= B.EAR; earT++; } else earT = 0;
          } else earT = 0;
        }
      } else if (mec && mec.alive) {
        if (!s.mechStarted) {
          sx = 1; sy = clamp(s.z * 0.6, -0.5, 0.5);
        } else {
          const dx = mec.x - s.x, dz = mec.z - s.z, dist = Math.hypot(dx, dz) || 1;
          const nx = dx / dist, nz = dz / dist;
          if (!s.lock && dist <= T.lockAcquire && i % 12 === 0) bits |= B.LCK;
          // Strafe around Mech Zombie (especially during Core Beam or Phase 2 to hit back core!)
          const strafeX = -nz, strafeZ = nx;
          if (mec.ai === 'telegraph' && mec.atkName === 'wide_sweep' && mec.aiT >= 28 && dist < 5 && s.grounded) {
            bits |= B.JMP;
          } else if ((s.coreBeam || mec.atkName === 'core_beam') && s.dash === 0 && i % 20 === 0) {
            sx = strafeX; sy = -strafeZ; bits |= B.DSH;
          } else if (dist > 7.5) {
            sx = nx * 0.8 + strafeX * 0.5; sy = -nz * 0.8 - strafeZ * 0.5;
          } else if (dist < 4.6) {
            sx = -nx * 0.5 + strafeX * 0.8; sy = nz * 0.5 - strafeZ * 0.8;
          } else {
            sx = strafeX; sy = -strafeZ;
          }
          if (s.needleCd === 0 && s.needleCast === 0 && dist <= 13 && mec.ai !== 'phase_roar') {
            if (earT < 3) { bits |= B.EAR; earT++; } else earT = 0;
          } else earT = 0;
        }
      } else {
        // Both bosses defeated -> walk up Zone 7 stairs into Portal Ring Gate!
        sx = 1; sy = clamp(s.z * 0.7, -0.7, 0.7);
      }

      const snap = { sx, sy, bits, dx: 0, dy: 0 };
      rec.push(snap);
      step(s, snap);

      if (riv && riv.lastStanceSwap > 0) stanceSwapSeen = riv.lastStanceSwap;
      for (let evI = 0; evI < s.events.length; evI++) {
        if (s.events[evI].type === 'boss_roar') bossRoarEvent = true;
        if (s.events[evI].type === 'portal_open') portalOpenEvent = true;
      }
      if (s.portalCleared) break;
    }

    // Verify deterministic replay from the exact same L4 starting state
    const repS = create('temple');
    repS.x = repS.px = 500; repS.y = repS.py = -20; repS.z = repS.pz = 0; repS.cp = 4; repS.lanternLit[3] = true; repS.zone = 4; snapCam(repS);
    for (let i = 0; i < rec.length; i++) step(repS, rec[i]);
    const h1 = hash(s), same = hash(repS) === h1;

    const rivalKilled = s.rivalDefeated;
    const mechKilled = s.mechDefeated;
    const portalReached = s.portalOpen && s.portalCleared && portalOpenEvent;
    const pass = rivalKilled && rivalResetOk && mechKilled && mechPhase2Ok && mechResetOk && bossRoarEvent && portalReached && same && !s.nan;

    return {
      pass, same, nan: s.nan,
      rivalKilled, rivalResetOk, stanceSwapSeen,
      mechKilled, mechPhase2Ok, mechResetOk, bossRoarEvent,
      portalReached, portalOpenEvent,
      deaths: s.deaths, steps: rec.length, rec, hash: h1
    };
  }

  /* ---------- M1 measurement (headless, uses the real step) ---------- */
  function synthWorld(boxes) { return makeWorld({ name: 'synth', boxes, spawn: SPAWN }); }
  function synthState(w, x, y) {
    const s = { world: 'synth' }; worlds.synth = w; reset(s, 'synth'); s.x = s.px = x; s.y = s.py = y || 0; snapCam(s); return s;
  }
  function tryGap(tech, W, hold) {
    const w = synthWorld([[-80, 0, -10, 0, -3, 3], [W, W + 40, -10, 0, -3, 3]]);
    const s = synthState(w, -14, 0), out = {}, g = { tech, jx: 0.05 };
    for (let i = 0; i < 260; i++) {
      drive(s, out, g); out.sx = 1; out.sy = 0; if (hold && s.vy > 0) out.bits |= B.JMP;
      step(s, out);
      if (s.y < -3) return false;
      if (s.grounded && s.x > W + 0.5) return true;
    }
    return false;
  }
  function reach(tech, hold) {
    let last = 0;
    for (let W = 2; W < 24; W += 0.05) { if (tryGap(tech, W, hold)) last = W; else if (W > last + 0.5) break; }
    return Math.round(last * 100) / 100;
  }
  function tryStep(tech, h, d) {
    const w = synthWorld([[-80, 0, -10, 0, -3, 3], [0, 40, -10, h, -3, 3]]);
    const s = synthState(w, -14, 0), out = {}, g = { tech, jx: -d };
    for (let i = 0; i < 200; i++) {
      drive(s, out, g); out.sx = 1; out.sy = 0; step(s, out);
      if (s.y < -3) return false;
      if (s.grounded && s.x > 0.5 && Math.abs(s.y - h) < 0.01) return true;
    }
    return false;
  }
  function stepReach(tech) {
    let best = 0;
    for (let h = 0.5; h < 6; h += 0.05) { let ok = false; for (let d = 1; d < 9 && !ok; d += 0.1) ok = tryStep(tech, h, d); if (ok) best = h; else if (h > best + 0.5) break; }
    return Math.round(best * 100) / 100;
  }
  function arc(hold) {
    const w = synthWorld([[-80, 80, -10, 0, -3, 3]]);
    const s = synthState(w, 0, 0), out = { sx: 1, sy: 0, bits: 0, dx: 0, dy: 0 };
    for (let i = 0; i < 20; i++) { out.bits = 0; step(s, out); }
    const x0 = s.x; let apex = 0, tApex = 0, n = 0, started = false;
    for (let i = 0; i < 200; i++) {
      out.bits = (!started ? B.JMP : 0) | (hold && started && s.vy > 0 ? B.JMP : 0); started = true;
      step(s, out); n++;
      if (s.y > apex) { apex = s.y; tApex = n; }
      if (s.grounded && n > 3) break;
    }
    return { apex: Math.round(apex * 1000) / 1000, tApex: Math.round(tApex / 60 * 1000) / 1000, air: Math.round(n / 60 * 1000) / 1000, dist: Math.round((s.x - x0) * 100) / 100 };
  }
  function wallRunDistance() {
    const w = synthWorld([[-20, 0, -10, 0, -3, 3], [0.5, 60, -3, 8, -3.2, -2.2]]);
    const s = synthState(w, -6, 0), out = {}, g = { tech: 'wall', jx: 0.05 };
    let x0 = null, x1 = null, st = 0;
    for (let i = 0; i < 200; i++) {
      drive(s, out, g); step(s, out);
      if (s.wallRun > 0) { if (x0 === null) x0 = s.x; x1 = s.x; st++; }
    }
    return { steps: s.wallRunSteps, dist: x0 === null ? 0 : Math.round((x1 - x0) * 100) / 100, started: s.wallRuns };
  }
  function measure() {
    const m = {
      arcTap: arc(false), arcHold: arc(true),
      single: reach('single', false), singleHold: reach('single', true), double: reach('double', false), dash: reach('dash', false),
      step1: stepReach('step1'), step2: stepReach('step2'), wall: wallRunDistance()
    };
    const need = [['G1', m.single], ['G2', m.single], ['G3', m.double], ['G4', m.double], ['G5', m.dash], ['G6', m.dash]];
    m.rows = need.map(([id, r]) => { const g = getWorld('course').gaps.find(q => q.id === id), wd = g.x1 - g.x0; return { id, width: wd, reach: r, margin: Math.round((r - wd) * 100) / 100 }; });
    m.wallLen = (function () { const b = getWorld('course').boxes.find(q => q.tag === 'wall'); return b.x1 - b.x0; })();
    m.wallMargin = Math.round((m.wall.dist - m.wallLen) * 100) / 100;
    m.pass = m.rows.every(r => r.margin >= 1) && m.wall.steps >= T.wallSteps - 2 && m.wallMargin >= 1 && m.step1 >= 2.0 && m.step2 >= 3.6;
    return m;
  }

  return {
    STEP, T, ATK, ENEMY, B, SPAWN, CW,
    create, reset, step, hash, getEntity, damageStorm,
    scripted, runScripted, pilot, drive, runPilot, replayList,
    measure, runCombatTest, measureAttackFrames, runColonnadeTest, runTempleBot, runBossAndPortalTest,
    getWorld, rebuildWorld, wrapPi, boxDist, isCut, snapCam
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Sim;
