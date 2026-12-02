/* ===== AUDIO: 5-bus Web Audio engine, SHING-THWACK layering, underwater low-pass, boss ducking, spatial panner ===== */
const AudioEng = (function () {
  'use strict';

  const MAX_VOICES = 24;
  // Manifest of every sound event. source stays 'placeholder' until recorded CC0 M4A files are uploaded & logged.
  const AUDIO = [
    { id: 'sfx_hit_shing_01',        bus: 'fx',    loop: false, gain: 0.7, pitch: [0.95, 1.05], source: 'placeholder' },
    { id: 'sfx_hit_thwack_01',       bus: 'fx',    loop: false, gain: 0.9, pitch: [0.95, 1.05], source: 'placeholder' },
    { id: 'sfx_hit_thump_01',        bus: 'fx',    loop: false, gain: 0.9, pitch: [0.95, 1.05], source: 'placeholder' },
    { id: 'sfx_hit_crack_01',        bus: 'fx',    loop: false, gain: 0.9, pitch: [0.95, 1.05], source: 'placeholder' },
    { id: 'sfx_earth_needle_01',     bus: 'fx',    loop: false, gain: 0.75, pitch: [0.96, 1.04], source: 'placeholder' },
    { id: 'sfx_earth_boulder_01',    bus: 'fx',    loop: false, gain: 0.95, pitch: [0.95, 1.03], source: 'placeholder' },
    { id: 'sfx_wall_break_01',       bus: 'fx',    loop: false, gain: 1.0, pitch: [0.95, 1.05], source: 'placeholder' },
    { id: 'sfx_jump_01',             bus: 'fx',    loop: false, gain: 0.55, pitch: [0.96, 1.05], source: 'placeholder' },
    { id: 'sfx_dash_01',             bus: 'fx',    loop: false, gain: 0.65, pitch: [0.95, 1.05], source: 'placeholder' },
    { id: 'sfx_lantern_01',          bus: 'fx',    loop: false, gain: 0.8, pitch: [1.0, 1.0],   source: 'placeholder' },
    { id: 'sfx_boss_roar_01',        bus: 'fx',    loop: false, gain: 1.0, pitch: [1.0, 1.0],   source: 'placeholder' },
    { id: 'sfx_heartbeat_01',        bus: 'ui',    loop: false, gain: 0.85, pitch: [1.0, 1.0],  source: 'placeholder' },
    { id: 'amb_temple_01',           bus: 'amb',   loop: true,  gain: 0.8, pitch: [1.0, 1.0],   source: 'placeholder' },
    { id: 'mus_temple_01',           bus: 'music', loop: true,  gain: 1.0, pitch: [1.0, 1.0],   source: 'placeholder' }
  ];

  // Credits log rows for embedded assets (empty until user uploads CC0 M4As)
  const CREDITS = [];

  function creditsAudit() {
    const embedded = AUDIO.filter(r => r.source === 'embedded');
    const missingCredits = embedded.filter(r => !CREDITS.some(c => c.id === r.id)).map(r => r.id);
    const placeholders = AUDIO.filter(r => r.source !== 'embedded').map(r => r.id);
    return { embedded: embedded.length, placeholders: placeholders.length, missingCredits, ok: missingCredits.length === 0 };
  }

  function create(deps) {
    const { clamp, cosRand, chkAudio, onInterrupt } = deps;
    const A = {
      ctx: null, bus: {}, lp: null, voices: 0, buf: {},
      ambSrc: null, musicEl: null, musicNode: null, musicRouted: null,
      musicOn: false, ambOn: false, uw: false, ready: false,
      bed: 'outdoor'
    };

    function wavBuf(sr, data) {
      const n = data.length, ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab);
      const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(clamp(data[i], -1, 1) * 32767), true);
      return ab;
    }

    const SR = 22050;
    function genSignal(sec, fn) { const n = Math.round(sec * SR), d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = fn(i / SR, i); return d; }

    function genPlaceholders() {
      let prev = 0;
      const shing = genSignal(0.12, (t) => { const x = cosRand() * 2 - 1, y = x - prev; prev = x; return y * Math.exp(-t * 40) * 0.5; });
      const thwack = genSignal(0.25, (t) => (Math.sin(2 * Math.PI * 420 * t * (1 - 0.5 * t)) * Math.exp(-t * 18) + (cosRand() * 2 - 1) * Math.exp(-t * 50) * 0.4) * 0.6);
      const thump = genSignal(0.35, (t) => Math.sin(2 * Math.PI * 65 * t) * Math.exp(-t * 10) * 0.8);
      const crack = genSignal(0.38, (t) => ((cosRand() * 2 - 1) * Math.exp(-t * 14) * 0.7 + Math.sin(2 * Math.PI * 95 * t) * Math.exp(-t * 12) * 0.5));
      const needle = genSignal(0.14, (t) => (Math.sin(2 * Math.PI * (900 - 400 * t) * t) * 0.35 + (cosRand() * 2 - 1) * 0.25) * Math.exp(-t * 24));
      const boulder = genSignal(0.45, (t) => (Math.sin(2 * Math.PI * (78 - 30 * t) * t) * 0.75 + (cosRand() * 2 - 1) * 0.35) * Math.exp(-t * 7));
      const blip = genSignal(0.3, (t) => Math.sin(2 * Math.PI * 660 * t) * Math.exp(-t * 9) * 0.5);
      const amb = genSignal(2, (t) => { let s = 0; for (let k = 0; k < 10; k++) s += Math.sin(2 * Math.PI * (30 + k * 23.5) * t + k) * (0.12 / (1 + k * 0.4)); return s; });
      const mus = genSignal(8, (t) => { const trem = 0.7 + 0.3 * Math.sin(2 * Math.PI * 0.25 * t); return (Math.sin(2 * Math.PI * 110 * t) + Math.sin(2 * Math.PI * 165 * t) * 0.8 + Math.sin(2 * Math.PI * 220 * t) * 0.6) * 0.1 * trem; });
      return { blip, shing, thwack, thump, crack, needle, boulder, amb, mus };
    }

    function decodeCb(ab) { return new Promise((ok, no) => { A.ctx.decodeAudioData(ab, ok, no); }); }

    async function init() {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
      const c = new AC({ latencyHint: 'interactive' }); A.ctx = c;
      const g = (v) => { const n = c.createGain(); n.gain.value = v; return n; };
      A.bus.master = g(0.9);
      const comp = c.createDynamicsCompressor(); A.bus.master.connect(comp); comp.connect(c.destination);
      A.bus.music = g(0.5); A.bus.ui = g(0.8); A.bus.fx = g(1.0); A.bus.amb = g(0.6);
      A.lp = c.createBiquadFilter(); A.lp.type = 'lowpass'; A.lp.frequency.value = 20000; A.lp.Q.value = 0.7;
      A.bus.music.connect(A.bus.master); A.bus.ui.connect(A.bus.master);
      A.bus.fx.connect(A.lp); A.bus.amb.connect(A.lp); A.lp.connect(A.bus.master);

      c.addEventListener('statechange', () => {
        chkAudio.state = c.state;
        if (onInterrupt) onInterrupt(c.state);
      });
      const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
      await c.resume();
      chkAudio.state = c.state;
      try {
        const sig = genPlaceholders(); A.buf = {};
        for (const k of ['blip', 'shing', 'thwack', 'thump', 'crack', 'needle', 'boulder', 'amb']) {
          A.buf[k] = await decodeCb(wavBuf(SR, sig[k]));
        }
        A.musicUrl = URL.createObjectURL(new Blob([wavBuf(SR, sig.mus)], { type: 'audio/wav' }));
        chkAudio.decodeOk = true;
      } catch (e) { chkAudio.decodeOk = false; }
      A.ready = true; return true;
    }

    function playBuf(name, bus, gain, when, pitch, pos3) {
      if (!A.ready || !A.buf[name] || A.voices >= MAX_VOICES) return;
      const c = A.ctx, s = c.createBufferSource(), g = c.createGain();
      s.buffer = A.buf[name]; s.playbackRate.value = pitch || 1; g.gain.value = gain;
      s.connect(g);
      if (pos3 && c.createPanner) {
        const p = c.createPanner();
        p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 4; p.maxDistance = 40;
        p.positionX ? p.positionX.value = pos3.x : p.setPosition(pos3.x, pos3.y, pos3.z);
        if (p.positionY) { p.positionY.value = pos3.y; p.positionZ.value = pos3.z; }
        g.connect(p); p.connect(A.bus[bus]);
      } else {
        g.connect(A.bus[bus]);
      }
      A.voices++; s.onended = () => { A.voices = Math.max(0, A.voices - 1); };
      s.start(when || 0);
    }

    function updateListener(cam) {
      if (!A.ready || !A.ctx.listener) return;
      const l = A.ctx.listener;
      if (l.positionX) { l.positionX.value = cam.position.x; l.positionY.value = cam.position.y; l.positionZ.value = cam.position.z; }
      else if (l.setPosition) l.setPosition(cam.position.x, cam.position.y, cam.position.z);
    }

    function playFx() { playBuf('blip', 'fx', 0.8, 0, 0.95 + cosRand() * 0.1); chkAudio.fx++; }

    // SHING-THWACK phase-locked layering; finisher adds rock-crack layer
    function playHit(dmg, isFinisher, pos3) {
      if (!A.ready) return;
      const t = A.ctx.currentTime + 0.015, p = 0.95 + cosRand() * 0.1;
      const sc = clamp((dmg || 10) / 18, 0.45, 1.15);
      playBuf('shing', 'fx', 0.65 * sc, t, p, pos3);
      playBuf('thwack', 'fx', 0.85 * sc, t, p, pos3);
      playBuf('thump', 'fx', 0.85 * sc, t, p, pos3);
      if (isFinisher) playBuf('crack', 'fx', 0.9, t, p, pos3);
      chkAudio.hit++;
    }

    function playNeedle() { playBuf('needle', 'fx', 0.7, 0, 0.96 + cosRand() * 0.08); }
    function playBoulder() { playBuf('boulder', 'fx', 0.9, 0, 0.95 + cosRand() * 0.08); }
    function playBreak(pos3) { playBuf('crack', 'fx', 1.0, 0, 0.92, pos3); playBuf('thump', 'fx', 0.95, 0, 0.88, pos3); }
    function playLantern(pos3) { playBuf('blip', 'fx', 0.7, 0, 0.75, pos3); }
    function playHeartbeat() { playBuf('thump', 'ui', 0.75, 0, 0.85); }

    // Boss phase roar: duck music bus to 20% in 0.1 s, hold, release over 0.5 s
    function duckBossRoar() {
      if (!A.ready) return;
      const t = A.ctx.currentTime, mg = A.bus.music.gain;
      mg.cancelScheduledValues(t); mg.setValueAtTime(mg.value, t);
      mg.linearRampToValueAtTime(0.1, t + 0.1);
      mg.setValueAtTime(0.1, t + 1.4);
      mg.linearRampToValueAtTime(0.5, t + 1.9);
      playBuf('boulder', 'fx', 1.0, 0, 0.55);
    }

    // Lantern zone crossfade hook (2 s)
    function crossfadeBed(bedName) {
      if (!A.ready || A.bed === bedName) return;
      A.bed = bedName;
      const t = A.ctx.currentTime, mg = A.bus.music.gain;
      mg.cancelScheduledValues(t); mg.setValueAtTime(mg.value, t);
      mg.linearRampToValueAtTime(0.18, t + 0.8);
      mg.linearRampToValueAtTime(0.5, t + 2.0);
    }

    function setUnderwater(on) {
      if (!A.ready || A.uw === !!on) return;
      const f = A.lp.frequency, t = A.ctx.currentTime; A.uw = !!on;
      f.cancelScheduledValues(t); f.setValueAtTime(f.value, t);
      f.linearRampToValueAtTime(A.uw ? 800 : 20000, t + 0.15);
      if (A.uw) chkAudio.uw++;
    }

    function toggleUW() { setUnderwater(!A.uw); }

    function toggleMusic() {
      if (!A.ready) return;
      if (!A.musicEl) {
        const el = new Audio(); el.src = A.musicUrl; el.loop = true; el.setAttribute('playsinline', ''); A.musicEl = el;
        try { A.musicNode = A.ctx.createMediaElementSource(el); A.musicNode.connect(A.bus.music); A.musicRouted = true; } catch (e) { A.musicRouted = false; }
      }
      if (A.musicOn) { A.musicEl.pause(); A.musicOn = false; }
      else { A.musicEl.play().then(() => { A.musicOn = true; chkAudio.music++; }).catch(() => { chkAudio.music = -1; }); }
    }

    function toggleAmb() {
      if (!A.ready) return;
      if (A.ambOn) { try { A.ambSrc.stop(); } catch (e) { /* ignore */ } A.ambOn = false; return; }
      const s = A.ctx.createBufferSource(), g = A.ctx.createGain(); s.buffer = A.buf.amb; s.loop = true; g.gain.value = 0.8;
      s.connect(g); g.connect(A.bus.amb); s.start(); A.ambSrc = s; A.ambOn = true; chkAudio.amb++;
    }

    function handleEvent(ev) {
      if (!A.ready) return;
      if (ev.type === 'hit') playHit(ev.dmg, ev.finisher, ev);
      else if (ev.type === 'needle') playNeedle();
      else if (ev.type === 'boulder_launch') playBoulder();
      else if (ev.type === 'break') playBreak(ev);
      else if (ev.type === 'lantern') playLantern(ev);
      else if (ev.type === 'boss_roar') duckBossRoar();
    }

    return {
      A, AUDIO, CREDITS, creditsAudit, init, updateListener,
      playFx, playHit, playNeedle, playBoulder, playBreak, playLantern, playHeartbeat,
      duckBossRoar, crossfadeBed, setUnderwater, toggleUW, toggleMusic, toggleAmb, handleEvent
    };
  }

  return { AUDIO, CREDITS, creditsAudit, create };
})();
