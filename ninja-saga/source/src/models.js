/* ===== MODELS: procedural rig builders, ASSETS registry, anchors, clips and cosmetic tints ===== */
const Models = (function () {
  'use strict';

  // Asset registry matching 07-asset-pipeline.md. Uploaded GLBs swap source to 'embedded' with zero gameplay changes.
  const ASSETS = [
    { id: 'mdl_storm',       kind: 'mdl', source: 'procedural', triBudget: 4000, capKB: 300 },
    { id: 'mdl_dummy',       kind: 'mdl', source: 'procedural', triBudget: 1200, capKB: 70 },
    { id: 'mdl_dummy_heavy', kind: 'mdl', source: 'procedural', triBudget: 2000, capKB: 140 },
    { id: 'mdl_rat',         kind: 'mdl', source: 'procedural', triBudget: 600,  capKB: 70 },
    { id: 'mdl_soldier',     kind: 'mdl', source: 'procedural', triBudget: 2000, capKB: 140 },
    { id: 'mdl_rival',       kind: 'mdl', source: 'procedural', triBudget: 4000, capKB: 220 },
    { id: 'mdl_mech',        kind: 'mdl', source: 'procedural', triBudget: 7000, capKB: 320 }
  ];

  // Cosmetic tint presets for Storm (wrap, scarf, armor accent)
  const TINT_DEF = { wrap: '#c8bfb0', scarf: '#d62828', armor: '#2b302d' };
  const TINT_PRESETS = {
    wrap:  ['#c8bfb0', '#e5e0d5', '#6e7a74', '#3c3632'],
    scarf: ['#d62828', '#ff9f1c', '#00f5d4', '#8e24aa'],
    armor: ['#2b302d', '#1d2730', '#3d2a24', '#424744']
  };

  function paintSolid(geo, hex, hexRGB, role, roleFlags, palCyan) {
    if (hex.toLowerCase() === palCyan && role !== 'storm' && role !== 'ui') roleFlags.push('cyan on ' + role);
    const c = hexRGB(hex), n = geo.attributes.position.count;
    let a = geo.attributes.aCol;
    if (!a) { a = new THREE.BufferAttribute(new Float32Array(n * 3), 3); geo.setAttribute('aCol', a); }
    for (let i = 0; i < n; i++) a.setXYZ(i, c[0], c[1], c[2]);
    a.needsUpdate = true;
    return geo;
  }

  function makeStorm(deps) {
    const { matChar, matOutline, hexRGB, PAL, ROLE_FLAGS } = deps;
    const root = new THREE.Group();
    const rig = { root, parts: { wrap: [], scarf: [], armor: [] }, anchors: {} };
    const addPart = (geo, hex, parent, x, y, z, outline, slot) => {
      paintSolid(geo, hex, hexRGB, 'storm', ROLE_FLAGS, PAL.cyan);
      const m = new THREE.Mesh(geo, matChar);
      m.position.set(x, y, z);
      parent.add(m);
      if (outline !== false) m.add(new THREE.Mesh(geo, matOutline));
      if (slot && rig.parts[slot]) rig.parts[slot].push(geo);
      return m;
    };

    rig.hips = new THREE.Group(); rig.hips.position.y = 0.92; root.add(rig.hips);
    rig.body = new THREE.Group(); rig.hips.add(rig.body);
    // Charcoal torso armor + shoulder plates
    addPart(new THREE.CapsuleGeometry(0.24, 0.4, 4, 12), TINT_DEF.armor, rig.body, 0, 0.38, 0, true, 'armor');
    addPart(new THREE.BoxGeometry(0.18, 0.12, 0.24), TINT_DEF.armor, rig.body, 0.29, 0.66, 0, true, 'armor');
    addPart(new THREE.BoxGeometry(0.18, 0.12, 0.24), TINT_DEF.armor, rig.body, -0.29, 0.66, 0, true, 'armor');
    const belt = addPart(new THREE.TorusGeometry(0.255, 0.04, 6, 16), PAL.cyan, rig.body, 0, 0.08, 0, false);
    belt.rotation.x = Math.PI / 2;

    // Head + spiky white hair
    rig.head = new THREE.Group(); rig.head.position.set(0, 0.98, 0); rig.body.add(rig.head);
    addPart(new THREE.SphereGeometry(0.19, 12, 10), '#c9a98c', rig.head, 0, 0, 0);
    addPart(new THREE.BoxGeometry(0.3, 0.07, 0.1), '#1b1e1c', rig.head, 0, 0.02, 0.15, false);
    for (let i = 0; i < 5; i++) {
      const a = (i - 2) * 0.55;
      const h = addPart(new THREE.ConeGeometry(0.075, 0.34, 6), '#f4f4f0', rig.head, Math.sin(a) * 0.14, 0.16, -0.1 - Math.cos(a) * 0.04, false);
      h.rotation.set(-0.95, 0, -a * 0.6);
    }

    // Red fringed scarf + 4 dynamic tail segments
    rig.scarf = new THREE.Group(); rig.scarf.position.set(0, 0.72, 0); rig.body.add(rig.scarf);
    const ring = addPart(new THREE.TorusGeometry(0.25, 0.07, 8, 16), TINT_DEF.scarf, rig.scarf, 0, 0, 0, false, 'scarf');
    ring.rotation.x = Math.PI / 2;
    rig.tail = new THREE.Group(); rig.tail.position.set(0, 0, -0.2); rig.scarf.add(rig.tail);
    rig.segs = []; let par = rig.tail;
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group(); g.position.z = i ? -0.22 : 0; par.add(g);
      addPart(new THREE.BoxGeometry(0.13, 0.025, 0.22), TINT_DEF.scarf, g, 0, 0, -0.11, false, 'scarf');
      rig.segs.push(g); par = g;
    }

    // Limbs with bandaged forearm wraps & dark gauntlets/boots + named anchors
    const limb = (r, len) => new THREE.CapsuleGeometry(r, len, 4, 8);
    rig.armL = new THREE.Group(); rig.armL.position.set(0.31, 0.64, 0); rig.body.add(rig.armL);
    addPart(limb(0.075, 0.2), TINT_DEF.armor, rig.armL, 0, -0.14, 0, true, 'armor');
    addPart(limb(0.072, 0.18), TINT_DEF.wrap, rig.armL, 0, -0.34, 0, false, 'wrap');
    addPart(new THREE.BoxGeometry(0.11, 0.12, 0.11), '#1a1e1c', rig.armL, 0, -0.48, 0, false);
    const handL = new THREE.Object3D(); handL.name = 'anchor_hand_l'; handL.position.set(0, -0.52, 0.05); rig.armL.add(handL);
    rig.anchors.anchor_hand_l = handL;

    rig.armR = new THREE.Group(); rig.armR.position.set(-0.31, 0.64, 0); rig.body.add(rig.armR);
    addPart(limb(0.075, 0.2), TINT_DEF.armor, rig.armR, 0, -0.14, 0, true, 'armor');
    addPart(limb(0.072, 0.18), TINT_DEF.wrap, rig.armR, 0, -0.34, 0, false, 'wrap');
    addPart(new THREE.BoxGeometry(0.11, 0.12, 0.11), '#1a1e1c', rig.armR, 0, -0.48, 0, false);
    const handR = new THREE.Object3D(); handR.name = 'anchor_hand_r'; handR.position.set(0, -0.52, 0.05); rig.armR.add(handR);
    rig.anchors.anchor_hand_r = handR;

    // Short katana/blade on right hand for clear melee swing arcs
    const weapon = new THREE.Group(); weapon.name = 'anchor_weapon'; weapon.position.set(0, -0.52, 0.08); rig.armR.add(weapon);
    addPart(new THREE.BoxGeometry(0.04, 0.05, 0.72), '#c8d0cc', weapon, 0, 0, 0.36, false);
    addPart(new THREE.BoxGeometry(0.09, 0.09, 0.04), PAL.cyan, weapon, 0, 0, 0.03, false);
    rig.anchors.anchor_weapon = weapon;

    // Cast anchor in front of Storm's chest
    const castAnc = new THREE.Object3D(); castAnc.name = 'anchor_cast'; castAnc.position.set(0, 0.42, 0.55); rig.body.add(castAnc);
    rig.anchors.anchor_cast = castAnc;

    rig.legL = new THREE.Group(); rig.legL.position.set(0.13, -0.02, 0); rig.body.add(rig.legL);
    addPart(limb(0.1, 0.62), '#1f2421', rig.legL, 0, -0.43, 0);
    rig.legR = new THREE.Group(); rig.legR.position.set(-0.13, -0.02, 0); rig.body.add(rig.legR);
    addPart(limb(0.1, 0.62), '#1f2421', rig.legR, 0, -0.43, 0);

    rig.applyTints = (tints) => {
      for (const k of ['wrap', 'scarf', 'armor']) {
        const hex = tints[k] || TINT_DEF[k];
        for (const geo of rig.parts[k]) paintSolid(geo, hex, hexRGB, 'storm', ROLE_FLAGS, PAL.cyan);
      }
    };
    return rig;
  }

  function makeDummy(deps, heavy) {
    const { makeEnemyMat, matOutline, hexRGB, PAL, ROLE_FLAGS } = deps;
    const root = new THREE.Group();
    const mat = makeEnemyMat();
    const add = (geo, hex, x, y, z, out) => {
      paintSolid(geo, hex, hexRGB, 'enemy', ROLE_FLAGS, PAL.cyan);
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); root.add(m);
      if (out !== false) m.add(new THREE.Mesh(geo, matOutline));
      return m;
    };
    const body = new THREE.Group(); root.add(body);
    const addB = (geo, hex, x, y, z, out) => {
      paintSolid(geo, hex, hexRGB, 'enemy', ROLE_FLAGS, PAL.cyan);
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); body.add(m);
      if (out !== false) m.add(new THREE.Mesh(geo, matOutline));
      return m;
    };
    // Base pedestal
    add(new THREE.CylinderGeometry(0.42, 0.48, 0.18, 10), '#2a2e2b', 0, 0.09, 0, false);
    // Post & torso
    addB(new THREE.CylinderGeometry(0.1, 0.12, 1.4, 8), '#4d3726', 0, 0.78, 0, false);
    addB(new THREE.CylinderGeometry(heavy ? 0.36 : 0.28, heavy ? 0.32 : 0.24, heavy ? 0.85 : 0.72, 10), heavy ? '#3c3d3f' : '#7b4f32', 0, heavy ? 1.25 : 1.15, 0);
    addB(new THREE.SphereGeometry(heavy ? 0.24 : 0.2, 10, 8), heavy ? '#4a4542' : '#8d6442', 0, heavy ? 1.82 : 1.66, 0);
    // Crossbar arms (+ heavy shoulder armor)
    addB(new THREE.BoxGeometry(heavy ? 1.15 : 0.95, 0.14, 0.14), heavy ? '#343836' : '#5e3f28', 0, heavy ? 1.45 : 1.32, 0);
    if (heavy) {
      addB(new THREE.BoxGeometry(0.28, 0.26, 0.34), '#553220', 0.45, 1.52, 0);
      addB(new THREE.BoxGeometry(0.28, 0.26, 0.34), '#553220', -0.45, 1.52, 0);
      addB(new THREE.BoxGeometry(0.45, 0.12, 0.36), '#ff9f1c', 0, 1.25, 0.2, false);
    }
    return { root, body, mat, heavy: !!heavy };
  }

  function mergeParts(geos) {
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
      pos.set(p.array, vOff * 3); nrm.set(n.array, vOff * 3); col.set(c.array, vOff * 3);
      if (geo.index) { const ia = geo.index.array; for (let k = 0; k < ia.length; k++) idx[iOff++] = ia[k] + vOff; }
      else { for (let k = 0; k < p.count; k++) idx[iOff++] = k + vOff; }
      vOff += p.count; geo.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    out.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }

  // Plague Rat: low and long silhouette, hunched spine, amber eyes (never cyan), snout, ears, tail, inverted-hull outline (3 draw calls total)
  function makeRat(deps) {
    const { makeEnemyMat, matOutline, hexRGB, PAL, ROLE_FLAGS } = deps;
    const root = new THREE.Group();
    const mat = makeEnemyMat();
    const body = new THREE.Group(); root.add(body);
    const part = (geo, hex, x, y, z, rx) => {
      if (rx) geo.rotateX(rx);
      geo.translate(x, y, z);
      return paintSolid(geo, hex, hexRGB, 'enemy', ROLE_FLAGS, PAL.cyan);
    };
    const bodyGeo = mergeParts([
      part(new THREE.CapsuleGeometry(0.18, 0.42, 4, 8), '#322b26', 0, 0.24, 0, Math.PI / 2),
      part(new THREE.ConeGeometry(0.13, 0.28, 6), '#3d332c', 0, 0.24, 0.46, Math.PI / 2),
      part(new THREE.SphereGeometry(0.032, 6, 6), '#ff9f1c', 0.07, 0.30, 0.44),
      part(new THREE.SphereGeometry(0.032, 6, 6), '#ff9f1c', -0.07, 0.30, 0.44),
      part(new THREE.SphereGeometry(0.055, 6, 6), '#4a3a30', 0.09, 0.36, 0.30),
      part(new THREE.SphereGeometry(0.055, 6, 6), '#4a3a30', -0.09, 0.36, 0.30),
      part(new THREE.BoxGeometry(0.07, 0.18, 0.07), '#231e1b', 0.14, 0.08, 0.18),
      part(new THREE.BoxGeometry(0.07, 0.18, 0.07), '#231e1b', -0.14, 0.08, 0.18),
      part(new THREE.BoxGeometry(0.07, 0.18, 0.07), '#231e1b', 0.15, 0.08, -0.18),
      part(new THREE.BoxGeometry(0.07, 0.18, 0.07), '#231e1b', -0.15, 0.08, -0.18)
    ]);
    const bm = new THREE.Mesh(bodyGeo, mat); body.add(bm);
    bm.add(new THREE.Mesh(bodyGeo, matOutline));
    const tail = new THREE.Group(); tail.position.set(0, 0.22, -0.32); body.add(tail);
    const tailGeo = part(new THREE.ConeGeometry(0.04, 0.48, 5), '#4f3a36', 0, 0.04, -0.24, -Math.PI / 2 + 0.2);
    tail.add(new THREE.Mesh(tailGeo, mat));
    return { root, body, tail, mat, kind: 'rat' };
  }

  // Zombie Foot-Soldier: tall hunched silhouette (1.8 m), raised club weapon on anchor_weapon, inverted-hull outline (7 draw calls total)
  function makeSoldier(deps) {
    const { makeEnemyMat, matOutline, hexRGB, PAL, ROLE_FLAGS } = deps;
    const root = new THREE.Group();
    const mat = makeEnemyMat();
    const body = new THREE.Group(); body.position.y = 0.88; root.add(body);
    const part = (geo, hex, x, y, z, rx) => {
      if (rx) geo.rotateX(rx);
      geo.translate(x, y, z);
      return paintSolid(geo, hex, hexRGB, 'enemy', ROLE_FLAGS, PAL.cyan);
    };
    const torsoGeo = mergeParts([
      part(new THREE.CapsuleGeometry(0.28, 0.48, 4, 10), '#353b34', 0, 0.35, 0),
      part(new THREE.BoxGeometry(0.24, 0.2, 0.28), '#262b26', 0.34, 0.62, 0.02),
      part(new THREE.BoxGeometry(0.24, 0.2, 0.28), '#262b26', -0.34, 0.62, 0.02),
      part(new THREE.SphereGeometry(0.21, 10, 8), '#5a6354', 0, 0.86, 0.14),
      part(new THREE.BoxGeometry(0.05, 0.04, 0.04), '#ff9f1c', 0.07, 0.88, 0.33),
      part(new THREE.BoxGeometry(0.05, 0.04, 0.04), '#ff9f1c', -0.07, 0.88, 0.33)
    ]);
    const tm = new THREE.Mesh(torsoGeo, mat); body.add(tm);
    tm.add(new THREE.Mesh(torsoGeo, matOutline));

    const armL = new THREE.Group(); armL.position.set(0.36, 0.58, 0.06); body.add(armL);
    const armLGeo = part(new THREE.CapsuleGeometry(0.09, 0.44, 4, 8), '#474f43', 0, -0.28, 0);
    armL.add(new THREE.Mesh(armLGeo, mat));

    const armR = new THREE.Group(); armR.position.set(-0.36, 0.58, 0.06); body.add(armR);
    const anchorWeapon = new THREE.Group(); anchorWeapon.name = 'anchor_weapon'; anchorWeapon.position.set(0, -0.54, 0.12); armR.add(anchorWeapon);
    const clubGeo = mergeParts([
      part(new THREE.CapsuleGeometry(0.09, 0.44, 4, 8), '#474f43', 0, 0.26, -0.12),
      part(new THREE.CylinderGeometry(0.05, 0.04, 0.65, 6), '#3d2c20', 0, 0, 0.32, Math.PI / 2),
      part(new THREE.BoxGeometry(0.24, 0.24, 0.46), '#4a433d', 0, 0, 0.78),
      part(new THREE.BoxGeometry(0.28, 0.06, 0.06), '#ff9f1c', 0, 0, 0.85)
    ]);
    const cm = new THREE.Mesh(clubGeo, mat); anchorWeapon.add(cm);
    cm.add(new THREE.Mesh(clubGeo, matOutline));

    const legL = new THREE.Group(); legL.position.set(0.16, -0.05, 0); body.add(legL);
    legL.add(new THREE.Mesh(part(new THREE.CapsuleGeometry(0.11, 0.58, 4, 8), '#232824', 0, -0.4, 0), mat));
    const legR = new THREE.Group(); legR.position.set(-0.16, -0.05, 0); body.add(legR);
    legR.add(new THREE.Mesh(part(new THREE.CapsuleGeometry(0.11, 0.58, 4, 8), '#232824', 0, -0.4, 0), mat));
    return { root, body, armL, armR, legL, legR, anchors: { anchor_weapon: anchorWeapon }, mat, kind: 'soldier' };
  }

  function animateEntity(v, e, timeSec) {
    if (!v || !v.body) return;
    if (e.kind === 'rat') {
      const spd = Math.hypot(e.vx, e.vz);
      if (e.clip === 'crouch') {
        v.body.position.y = -0.1; v.body.scale.set(1.12, 0.72, 1.15); v.body.rotation.x = 0.2;
      } else if (e.clip === 'lunge_bite') {
        v.body.position.y = 0.05; v.body.scale.set(0.92, 0.95, 1.25); v.body.rotation.x = -0.25;
      } else if (e.clip === 'flinch') {
        v.body.position.y = 0.04; v.body.scale.set(1, 1, 1); v.body.rotation.x = -0.45;
      } else {
        v.body.position.y = spd > 0.5 ? Math.abs(Math.sin(timeSec * 16 + e.id)) * 0.07 : 0;
        v.body.scale.set(1, 1, 1); v.body.rotation.x = 0;
      }
      if (v.tail) v.tail.rotation.y = Math.sin(timeSec * 10 + e.id) * 0.35;
      if (v.legs) for (let i = 0; i < v.legs.length; i++) v.legs[i].rotation.x = spd > 0.5 ? Math.sin(timeSec * 18 + i * 1.6) * 0.6 : 0;
    } else if (e.kind === 'soldier') {
      const spd = Math.hypot(e.vx, e.vz);
      if (e.clip === 'raise') {
        const p = Math.min(1, e.aiT / 30);
        v.body.rotation.x = 0.18 - p * 0.38;
        v.armR.rotation.x = -2.65 * p; v.armL.rotation.x = -1.2 * p;
      } else if (e.clip === 'swing') {
        const p = Math.min(1, e.aiT / 6);
        v.body.rotation.x = -0.2 + p * 0.75;
        v.armR.rotation.x = -2.65 + p * 3.4; v.armL.rotation.x = -1.2 + p * 1.6;
      } else if (e.clip === 'recover') {
        v.body.rotation.x = 0.52;
        v.armR.rotation.x = 0.65; v.armL.rotation.x = 0.35;
      } else if (e.clip === 'flinch') {
        v.body.rotation.x = -0.45; v.armR.rotation.x = -0.8; v.armL.rotation.x = -0.8;
      } else {
        const s = spd > 0.3 ? Math.sin(timeSec * 6.5 + e.id) : 0;
        v.body.rotation.x = 0.24;
        v.armR.rotation.x = 0.2 + s * 0.4; v.armL.rotation.x = 0.2 - s * 0.4;
        v.legL.rotation.x = s * 0.55; v.legR.rotation.x = -s * 0.55;
      }
    } else {
      v.body.rotation.x = e.stagger > 0 ? Math.sin(e.stagger * 0.7) * 0.35 : (e.launchT > 0 ? -0.45 : 0);
      v.body.rotation.z = e.flash > 0 ? Math.sin(e.flash * 1.6) * 0.2 : 0;
    }
  }

  function makeModel(id, deps) {
    if (id === 'mdl_storm') return makeStorm(deps);
    if (id === 'mdl_dummy') return makeDummy(deps, false);
    if (id === 'mdl_dummy_heavy') return makeDummy(deps, true);
    if (id === 'mdl_rat') return makeRat(deps);
    if (id === 'mdl_soldier') return makeSoldier(deps);
    return makeDummy(deps, false);
  }

  // Storm procedural clip table (exact frame counts aligned with 07-asset-pipeline.md & 03-character-and-combat-spec.md)
  const POSE0 = { lean: 0, bob: 0, flip: 0, roll: 0, twist: 0, armL: 0, armR: 0, armLz: 0.1, armRz: -0.1, legL: 0, legR: 0, head: 0 };
  const CLIPS = {
    idle_loop: (t) => { const b = Math.sin(t * 2.2); return { lean: 0.03, bob: b * 0.012, armL: 0.1 + b * 0.05, armR: 0.1 + b * 0.05, armLz: 0.14, armRz: -0.14 }; },
    run_loop: (t, c) => { const s = Math.sin(c.ph), k = Math.min(1, c.speed / 7); return { lean: 0.28 * k, bob: Math.abs(Math.cos(c.ph)) * 0.05 - 0.03, armL: -s * 1.0 * k, armR: s * 1.0 * k, legL: s * 1.0 * k, legR: -s * 1.0 * k, head: -0.1 * k }; },
    jump: () => ({ lean: -0.05, armL: -2.5, armR: -2.5, armLz: 0.25, armRz: -0.25, legL: 0.5, legR: -0.25, bob: 0.03 }),
    fall_loop: (t) => ({ lean: -0.08, armL: -1.2 + Math.sin(t * 9) * 0.12, armR: -1.2 - Math.sin(t * 9) * 0.12, armLz: 0.6, armRz: -0.6, legL: 0.4, legR: -0.35 }),
    land: (t, c) => ({ lean: 0.3, bob: -0.2 * Math.sin(Math.PI * c.p), armL: -0.6, armR: -0.6, armLz: 0.3, armRz: -0.3, legL: -0.8, legR: -0.8 }),
    double_jump: (t, c) => ({ flip: c.p * Math.PI * 2, armL: -0.9, armR: -0.9, armLz: 0.2, armRz: -0.2, legL: -1.1, legR: -1.1, bob: 0.1 * Math.sin(Math.PI * c.p) }),
    dash: () => ({ lean: 0.9, bob: -0.1, armL: 1.3, armR: 1.3, armLz: 0.1, armRz: -0.1, legL: -0.9, legR: 0.85, head: -0.35 }),
    air_dash: () => ({ lean: 1.35, armL: 1.6, armR: 1.6, armLz: 0.1, armRz: -0.1, legL: 0.5, legR: 0.6, head: -0.5 }),
    wall_run_loop: (t, c) => { const s = Math.sin(c.ph * 1.3); return { lean: 0.2, roll: c.wallSide * 0.5, armL: -s * 0.8, armR: s * 0.8, armLz: c.wallSide > 0 ? 0.2 : 1.1, armRz: c.wallSide > 0 ? -1.1 : -0.2, legL: s * 1.1, legR: -s * 1.1 }; },
    wall_kick: (t, c) => ({ lean: -0.3, armL: -1.6, armR: -1.6, armLz: 0.8, armRz: -0.8, legL: 0.9, legR: -0.9, roll: -c.wallSide * 0.25 }),
    // Combat clips: driven by exact sim.atkFrame progress (c.p in 0..1)
    attack_1: (t, c) => {
      const sw = c.p < 0.27 ? -0.8 * (c.p / 0.27) : (c.p < 0.47 ? -0.8 + 2.5 * ((c.p - 0.27) / 0.2) : 1.7 * (1 - (c.p - 0.47) / 0.53));
      return { lean: 0.25, twist: sw * 0.45, armR: -1.4 - sw * 0.7, armRz: -0.35 - sw * 0.4, armL: 0.5, legL: -0.45, legR: 0.45 };
    },
    attack_2: (t, c) => {
      const sw = c.p < 0.29 ? 0.9 * (c.p / 0.29) : (c.p < 0.47 ? 0.9 - 2.8 * ((c.p - 0.29) / 0.18) : -1.9 * (1 - (c.p - 0.47) / 0.53));
      return { lean: 0.35, twist: sw * 0.55, armR: -1.5, armRz: -0.6 + sw * 0.65, armL: -0.9, armLz: 0.5, legL: 0.5, legR: -0.5 };
    },
    attack_3: (t, c) => {
      const wind = c.p < 0.27 ? c.p / 0.27 : (c.p < 0.4 ? 1 - (c.p - 0.27) / 0.13 : 0);
      const slam = c.p >= 0.27 && c.p < 0.4 ? (c.p - 0.27) / 0.13 : (c.p >= 0.4 ? Math.max(0, 1 - (c.p - 0.4) / 0.6) : 0);
      return { lean: -0.25 * wind + 0.65 * slam, bob: 0.12 * wind - 0.14 * slam, twist: -0.7 * wind + 0.85 * slam, armR: -2.6 * wind + 0.6 * slam, armL: -1.8 * wind + 0.8 * slam, legL: -0.65 * slam, legR: 0.75 * slam };
    },
    air_strike: (t, c) => {
      const sw = c.p < 0.26 ? -1.2 : (c.p < 0.47 ? 1.5 : 0.4 * (1 - (c.p - 0.47) / 0.53));
      return { lean: 0.35, twist: sw * 0.5, armR: -1.8 + sw * 0.8, armL: -1.0, legL: -0.5, legR: 0.4 };
    },
    dash_strike: (t, c) => {
      const thrust = c.p < 0.44 ? 1 : Math.max(0, 1 - (c.p - 0.44) / 0.56);
      return { lean: 0.95 * thrust + 0.15, twist: 0.5 * thrust, armR: -1.6 * thrust, armRz: -0.1, armL: 1.4 * thrust, legL: -0.8 * thrust, legR: 0.8 * thrust };
    },
    cast_needle: (t, c) => ({ lean: 0.2, twist: -0.35, armL: -1.55, armR: 0.5, armLz: 0.05 }),
    cast_boulder: (t, c) => ({ lean: -0.15, bob: -0.12, armL: -1.9, armR: -1.9, armLz: 0.45, armRz: -0.45, legL: -0.35, legR: 0.35 }),
    hit_light: () => ({ lean: -0.4, armL: -0.7, armR: -0.7, head: -0.25 }),
    hit_heavy: () => ({ lean: -0.75, bob: -0.12, armL: -1.3, armR: -1.3, armLz: 0.7, armRz: -0.7 }),
    swim_loop: (t) => ({ lean: 1.25, armL: Math.sin(t * 5) * 0.9 - 1.2, armR: -Math.sin(t * 5) * 0.9 - 1.2, legL: Math.sin(t * 7) * 0.6, legR: -Math.sin(t * 7) * 0.6 }),
    swim_stroke: (t, c) => ({ lean: 1.0, armL: -2.2 + c.p * 2.4, armR: -2.2 + c.p * 2.4, armLz: 0.6, armRz: -0.6 })
  };

  return { ASSETS, TINT_DEF, TINT_PRESETS, POSE0, CLIPS, makeModel, animateEntity, paintSolid };
})();
