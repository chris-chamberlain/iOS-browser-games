/* ===== VFX: pooled 640-particle system across 8 groups, ground ichor decals (cap 24), spell & ring meshes ===== */
const VFX = (function () {
  'use strict';

  // Exact caps from 06-technical-spec.md (total 640)
  const CAPS = {
    embers: 120, mist: 40, sparks: 140, earth: 80,
    dash: 20, dissolve: 100, water: 40, boss: 100
  };
  const TOTAL = 640;
  const DECAL_CAP = 24;

  function create(deps) {
    const { scene, hexRGB, hex3, PAL, cosRand, matChar } = deps;

    // Offsets into single 640-entry pooled Points buffer (1 draw call for all 640 particles!)
    const OFF = {};
    let cur = 0;
    for (const k of Object.keys(CAPS)) { OFF[k] = { start: cur, cap: CAPS[k], head: 0, live: 0 }; cur += CAPS[k]; }

    const pos = new Float32Array(TOTAL * 3);
    const vel = new Float32Array(TOTAL * 3);
    const col = new Float32Array(TOTAL * 3);
    const size = new Float32Array(TOTAL);
    const life = new Float32Array(TOTAL);
    const maxLife = new Float32Array(TOTAL);
    const grav = new Float32Array(TOTAL);
    const seed = new Float32Array(TOTAL);

    // Initialize ambient embers & mist
    const eCol = hexRGB(PAL.orange), mCol = hexRGB('#3a6d72');
    for (let i = 0; i < CAPS.embers; i++) {
      const idx = OFF.embers.start + i;
      pos[idx * 3] = (cosRand() - 0.5) * 36; pos[idx * 3 + 1] = cosRand() * 9; pos[idx * 3 + 2] = (cosRand() - 0.5) * 36;
      col[idx * 3] = eCol[0]; col[idx * 3 + 1] = eCol[1]; col[idx * 3 + 2] = eCol[2];
      size[idx] = 0.095; life[idx] = 1; maxLife[idx] = 1; seed[idx] = cosRand() * 6.28;
    }
    for (let i = 0; i < CAPS.mist; i++) {
      const idx = OFF.mist.start + i;
      pos[idx * 3] = (cosRand() - 0.5) * 36; pos[idx * 3 + 1] = 0.4 + cosRand() * 2.2; pos[idx * 3 + 2] = (cosRand() - 0.5) * 36;
      col[idx * 3] = mCol[0]; col[idx * 3 + 1] = mCol[1]; col[idx * 3 + 2] = mCol[2];
      size[idx] = 0.55; life[idx] = 1; maxLife[idx] = 1; seed[idx] = cosRand() * 6.28;
    }

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pGeo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    pGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    pGeo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(TOTAL), 1));
    const aAlpha = pGeo.attributes.aAlpha.array;

    const pMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 300 } },
      vertexShader: `
        attribute vec3 aCol; attribute float aSize; attribute float aAlpha;
        uniform float uScale; varying vec3 vCol; varying float vA;
        void main(){
          vCol = aCol; vA = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aAlpha > 0.005 ? clamp(aSize * uScale / max(0.5, -mv.z), 1.5, 28.0) : 0.0;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        precision highp float; varying vec3 vCol; varying float vA;
        void main(){
          if (vA <= 0.005) discard;
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d > 1.0) discard;
          gl_FragColor = vec4(vCol, (1.0 - d) * vA);
        }`
    });
    const points = new THREE.Points(pGeo, pMat);
    points.frustumCulled = false;
    points.renderOrder = 5;
    scene.add(points);

    let ambScale = 1;
    function setAmbientScale(sc) { ambScale = sc; }

    function spawn(group, x, y, z, vx, vy, vz, hex, sz, dur, g) {
      const o = OFF[group]; if (!o) return;
      const idx = o.start + o.head;
      o.head = (o.head + 1) % o.cap;
      pos[idx * 3] = x; pos[idx * 3 + 1] = y; pos[idx * 3 + 2] = z;
      vel[idx * 3] = vx; vel[idx * 3 + 1] = vy; vel[idx * 3 + 2] = vz;
      const c = hexRGB(hex);
      col[idx * 3] = c[0]; col[idx * 3 + 1] = c[1]; col[idx * 3 + 2] = c[2];
      size[idx] = sz; life[idx] = dur; maxLife[idx] = dur; grav[idx] = g || 0;
    }

    // Ground ichor decals: single InstancedMesh (cap 24)
    const decalGeo = new THREE.CircleGeometry(0.65, 10).rotateX(-Math.PI / 2);
    const decalMat = new THREE.MeshBasicMaterial({ color: 0x0b0d0c, transparent: true, opacity: 0.78, depthWrite: false });
    const decalMesh = new THREE.InstancedMesh(decalGeo, decalMat, DECAL_CAP);
    decalMesh.count = 0; decalMesh.frustumCulled = false; decalMesh.renderOrder = 2;
    scene.add(decalMesh);
    let decalHead = 0, decalCount = 0;
    const _dummyM = new THREE.Object3D();
    function addDecal(x, y, z, sc) {
      _dummyM.position.set(x, y + 0.03, z);
      _dummyM.rotation.set(0, cosRand() * 6.28, 0);
      _dummyM.scale.set(sc || 1, 1, (sc || 1) * (0.8 + cosRand() * 0.4));
      _dummyM.updateMatrix();
      decalMesh.setMatrixAt(decalHead, _dummyM.matrix);
      decalHead = (decalHead + 1) % DECAL_CAP;
      decalCount = Math.min(DECAL_CAP, decalCount + 1);
      decalMesh.count = decalCount;
      decalMesh.instanceMatrix.needsUpdate = true;
    }
    function clearDecals() { decalHead = 0; decalCount = 0; decalMesh.count = 0; }

    // Double-jump cyan ring mesh
    const ringGeo = new THREE.TorusGeometry(0.55, 0.055, 6, 20).rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x00f5d4, transparent: true, opacity: 0, depthWrite: false });
    const djumpRing = new THREE.Mesh(ringGeo, ringMat);
    djumpRing.visible = false; scene.add(djumpRing);
    let ringT = 0;

    // Pooled projectile meshes (Earth Needle cyan shard + Earth Boulder cyan-glowing basalt rock)
    const needleMat = new THREE.MeshBasicMaterial({ color: 0x00f5d4 });
    const needleGeo = new THREE.ConeGeometry(0.14, 0.75, 6).rotateX(Math.PI / 2);
    const boulderMat = new THREE.MeshBasicMaterial({ color: 0x00f5d4, wireframe: false });
    const boulderCoreGeo = new THREE.IcosahedronGeometry(0.62, 1);
    const boulderShellMat = new THREE.MeshBasicMaterial({ color: 0x1f2421, wireframe: true });

    const projMeshes = new Map();
    const projGroup = new THREE.Group(); scene.add(projGroup);

    // Rising boulder preview mesh
    const chargeBoulder = new THREE.Group();
    chargeBoulder.add(new THREE.Mesh(boulderCoreGeo, boulderMat));
    chargeBoulder.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.67, 1), boulderShellMat));
    chargeBoulder.visible = false;
    scene.add(chargeBoulder);

    function syncProjectiles(sim, alpha) {
      if (sim.boulderPos) {
        chargeBoulder.visible = true;
        chargeBoulder.position.set(sim.boulderPos.x, sim.boulderPos.y, sim.boulderPos.z);
        chargeBoulder.scale.setScalar(sim.boulderPos.scale);
        chargeBoulder.rotation.y += 0.04;
      } else chargeBoulder.visible = false;

      const aliveIds = new Set();
      for (let i = 0; i < sim.projs.length; i++) {
        const p = sim.projs[i];
        aliveIds.add(p.id);
        let m = projMeshes.get(p.id);
        if (!m) {
          if (p.kind === 'needle') m = new THREE.Mesh(needleGeo, needleMat);
          else {
            m = new THREE.Group();
            m.add(new THREE.Mesh(boulderCoreGeo, boulderMat));
            m.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.67, 1), boulderShellMat));
          }
          projGroup.add(m); projMeshes.set(p.id, m);
        }
        const x = p.px + (p.x - p.px) * alpha, y = p.py + (p.y - p.py) * alpha, z = p.pz + (p.z - p.pz) * alpha;
        m.position.set(x, y, z);
        if (p.kind === 'needle') {
          m.rotation.set(0, Math.atan2(p.vx, p.vz), 0);
          spawn('earth', x, y, z, (cosRand() - 0.5) * 0.8, (cosRand() - 0.5) * 0.8, (cosRand() - 0.5) * 0.8, PAL.cyan, 0.14, 0.16, 0);
        } else {
          m.rotation.x += 0.16; m.rotation.z += 0.1;
          spawn('earth', x, y - 0.3, z, (cosRand() - 0.5) * 2, 0.6 + cosRand(), (cosRand() - 0.5) * 2, PAL.cyan, 0.22, 0.28, -4);
        }
      }
      projMeshes.forEach((m, id) => {
        if (!aliveIds.has(id)) { projGroup.remove(m); projMeshes.delete(id); }
      });
    }

    function handleEvent(ev) {
      if (ev.type === 'hit') {
        const cnt = ev.finisher ? 22 : (ev.heavy ? 24 : 12);
        const c1 = ev.move === 'needle' || ev.move === 'boulder' ? PAL.cyan : PAL.white;
        const c2 = ev.move === 'needle' || ev.move === 'boulder' ? PAL.white : PAL.orange;
        for (let i = 0; i < cnt; i++) {
          const a = cosRand() * 6.28, spd = 2.5 + cosRand() * (ev.finisher || ev.heavy ? 7 : 4.5);
          spawn('sparks', ev.x, ev.y, ev.z, Math.cos(a) * spd, 1 + cosRand() * 4, Math.sin(a) * spd, i % 2 ? c1 : c2, 0.18 + cosRand() * 0.14, 0.22 + cosRand() * 0.18, -14);
        }
      } else if (ev.type === 'djump') {
        djumpRing.visible = true; djumpRing.position.set(ev.x, ev.y + 0.08, ev.z);
        djumpRing.scale.setScalar(0.5); ringMat.opacity = 0.95; ringT = 0.28;
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * 6.28;
          spawn('earth', ev.x, ev.y + 0.08, ev.z, Math.cos(a) * 4.5, 0.6, Math.sin(a) * 4.5, PAL.cyan, 0.16, 0.25, -2);
        }
      } else if (ev.type === 'dash') {
        for (let i = 0; i < 6; i++) {
          spawn('dash', ev.x + (cosRand() - 0.5) * 0.4, ev.y + (cosRand() - 0.5) * 0.6, ev.z + (cosRand() - 0.5) * 0.4,
            (cosRand() - 0.5) * 1.5, (cosRand() - 0.5) * 0.8, (cosRand() - 0.5) * 1.5,
            i % 2 ? PAL.red : PAL.white, 0.24, 0.24, 0);
        }
      } else if (ev.type === 'boulder_rise' || ev.type === 'boulder_launch') {
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * 6.28;
          spawn('earth', ev.x, ev.y + 0.15, ev.z, Math.cos(a) * 3.8, 1.5 + cosRand() * 2, Math.sin(a) * 3.8, i % 2 ? PAL.cyan : '#555b56', 0.22, 0.35, -9);
        }
      } else if (ev.type === 'break') {
        for (let i = 0; i < 28; i++) {
          spawn('earth', ev.x + (cosRand() - 0.5) * ev.w, ev.y + (cosRand() - 0.5) * ev.h, ev.z + (cosRand() - 0.5) * ev.d,
            (cosRand() - 0.5) * 8, 2 + cosRand() * 6, (cosRand() - 0.5) * 8,
            i % 3 === 0 ? PAL.cyan : '#3a403c', 0.28 + cosRand() * 0.18, 0.65 + cosRand() * 0.35, -18);
        }
      } else if (ev.type === 'defeat') {
        addDecal(ev.x, ev.y, ev.z, ev.kind === 'mech' ? 2.4 : (ev.kind === 'rat' ? 0.65 : 1.0));
        for (let i = 0; i < 24; i++) {
          spawn('dissolve', ev.x + (cosRand() - 0.5) * 0.8, ev.y + cosRand() * 1.6, ev.z + (cosRand() - 0.5) * 0.8,
            (cosRand() - 0.5) * 2.5, 1.5 + cosRand() * 3.2, (cosRand() - 0.5) * 2.5,
            i % 3 === 0 ? PAL.orange : '#2a2e2c', 0.2 + cosRand() * 0.15, 0.6 + cosRand() * 0.4, 1.5);
        }
      } else if (ev.type === 'splash') {
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * 6.28;
          spawn('water', ev.x, ev.y + 0.05, ev.z, Math.cos(a) * 3.2, 2 + cosRand() * 2.5, Math.sin(a) * 3.2, PAL.white, 0.22, 0.38, -12);
        }
      } else if (ev.type === 'lantern') {
        for (let i = 0; i < 18; i++) {
          const a = cosRand() * 6.28;
          spawn('sparks', ev.x, ev.y + 1.6, ev.z, Math.cos(a) * 2.4, 2 + cosRand() * 3, Math.sin(a) * 2.4, PAL.orange, 0.2, 0.55, 1.0);
        }
      } else if (ev.type === 'boss_fx' || ev.type === 'boss_roar') {
        for (let i = 0; i < 22; i++) {
          const a = cosRand() * 6.28, spd = 3 + cosRand() * 6;
          spawn('boss', ev.x, ev.y + 1.5, ev.z, Math.cos(a) * spd, 1 + cosRand() * 4, Math.sin(a) * spd, ev.color || PAL.orange, 0.3, 0.5, -4);
        }
      }
    }

    function update(dt, cx, cz, nowMs) {
      // Ambient embers & mist (scale count with ladder step; combat particles NEVER cut)
      const eCap = Math.round(CAPS.embers * ambScale), mCap = Math.round(CAPS.mist * ambScale);
      OFF.embers.live = eCap; OFF.mist.live = mCap;
      for (let i = 0; i < CAPS.embers; i++) {
        const idx = OFF.embers.start + i;
        if (i >= eCap) { aAlpha[idx] = 0; continue; }
        pos[idx * 3 + 1] += (0.35 + 0.15 * Math.sin(seed[idx])) * dt;
        pos[idx * 3] += Math.sin(seed[idx] + nowMs * 0.0004) * 0.2 * dt;
        if (pos[idx * 3 + 1] > 9) pos[idx * 3 + 1] = 0;
        if (pos[idx * 3] - cx > 18) pos[idx * 3] -= 36; else if (pos[idx * 3] - cx < -18) pos[idx * 3] += 36;
        if (pos[idx * 3 + 2] - cz > 18) pos[idx * 3 + 2] -= 36; else if (pos[idx * 3 + 2] - cz < -18) pos[idx * 3 + 2] += 36;
        aAlpha[idx] = 0.88;
      }
      for (let i = 0; i < CAPS.mist; i++) {
        const idx = OFF.mist.start + i;
        if (i >= mCap) { aAlpha[idx] = 0; continue; }
        pos[idx * 3] += (0.28 + 0.1 * Math.cos(seed[idx])) * dt;
        if (pos[idx * 3] - cx > 18) pos[idx * 3] -= 36; else if (pos[idx * 3] - cx < -18) pos[idx * 3] += 36;
        if (pos[idx * 3 + 2] - cz > 18) pos[idx * 3 + 2] -= 36; else if (pos[idx * 3 + 2] - cz < -18) pos[idx * 3 + 2] += 36;
        aAlpha[idx] = 0.22;
      }

      // Dynamic combat/effect groups
      for (const k of ['sparks', 'earth', 'dash', 'dissolve', 'water', 'boss']) {
        const o = OFF[k]; let lv = 0;
        for (let i = 0; i < o.cap; i++) {
          const idx = o.start + i;
          if (life[idx] <= 0) { aAlpha[idx] = 0; continue; }
          life[idx] -= dt;
          if (life[idx] <= 0) { aAlpha[idx] = 0; continue; }
          lv++;
          vel[idx * 3 + 1] += grav[idx] * dt;
          pos[idx * 3] += vel[idx * 3] * dt;
          pos[idx * 3 + 1] += vel[idx * 3 + 1] * dt;
          pos[idx * 3 + 2] += vel[idx * 3 + 2] * dt;
          aAlpha[idx] = Math.min(1, life[idx] / maxLife[idx]) * 0.95;
        }
        o.live = lv;
      }

      if (ringT > 0) {
        ringT -= dt;
        const p = 1 - Math.max(0, ringT) / 0.28;
        djumpRing.scale.setScalar(0.5 + p * 2.4);
        ringMat.opacity = (1 - p) * 0.95;
        if (ringT <= 0) djumpRing.visible = false;
      }

      pGeo.attributes.position.needsUpdate = true;
      pGeo.attributes.aCol.needsUpdate = true;
      pGeo.attributes.aSize.needsUpdate = true;
      pGeo.attributes.aAlpha.needsUpdate = true;
    }

    function counts() {
      const out = {};
      for (const k of Object.keys(CAPS)) out[k] = OFF[k].live;
      out.decals = decalCount;
      return out;
    }

    return {
      CAPS, TOTAL, DECAL_CAP, pMat,
      setAmbientScale, spawn, handleEvent, syncProjectiles, update, counts, addDecal, clearDecals
    };
  }

  return { CAPS, TOTAL, DECAL_CAP, create };
})();
