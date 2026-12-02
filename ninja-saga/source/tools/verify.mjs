// Comprehensive headless Chrome verification suite covering M0..M5 regressions and current milestone gates.
// Usage: node source/tools/verify.mjs <index.html> [milestone: M2|M3|M4|M5]
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const [file, target = 'M2'] = process.argv.slice(2);
const port = 9338;
const chrome = spawn('google-chrome', [
  '--headless=new', `--remote-debugging-port=${port}`, '--no-sandbox',
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required',
  '--window-size=844,390', 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ws, id = 0; const pending = new Map(); const logs = [];
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id; pending.set(i, { res, rej });
  ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('EXC: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};

async function waitReplayDone(maxSec = 45) {
  for (let i = 0; i < maxSec * 2; i++) {
    await sleep(500);
    const active = await ev('window.__NS.rep.play || window.__NS.rep.bot || window.__NS.rep.pilot');
    if (!active) return true;
  }
  return false;
}

const results = [];
const assert = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? '[PASS] ' : '[FAIL] ') + name + (detail ? ' :: ' + detail : ''));
};

try {
  for (let i = 0; i < 40; i++) {
    try {
      const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page');
      if (t) { ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; }); break; }
    } catch (e) {}
    await sleep(250);
  }
  if (!ws) throw new Error('Could not connect to headless Chrome');

  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) {
      const p = pending.get(d.id); pending.delete(d.id);
      d.error ? p.rej(new Error(JSON.stringify(d.error))) : p.res(d.result);
    } else if (d.method === 'Runtime.exceptionThrown') {
      logs.push('EXC: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    }
  };

  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: 'file://' + file });
  await sleep(1500);

  // Boot & Start
  await ev('document.querySelector("#playBtn").click()');
  await sleep(1000);

  const boot = await ev('({ started: window.__NS.started, sandbox: window.__NS.CHK.sandbox, copy: window.__NS.runCopyCheck(), cyanFlags: window.__NS.ROLE_FLAGS.length, calls: window.__NS.M.calls, tris: window.__NS.M.tris })');
  assert('Boot & Sandbox', boot.started && boot.sandbox.pass, `size=${(boot.sandbox.size / 1e6).toFixed(2)}MB, calls=${boot.calls}, tris=${boot.tris}`);
  assert('Copy check', boot.copy.pass, `checked=${boot.copy.checked}, bad=${JSON.stringify(boot.copy.bad)}`);
  assert('Zero cyan violations', boot.cyanFlags === 0, `flags=${boot.cyanFlags}`);
  assert('Draw/Tri budget', boot.calls <= 120 && boot.tris <= 100000, `calls=${boot.calls}, tris=${boot.tris}`);

  // M0 Regression (headless deterministic + browser check)
  const m0 = await ev('(() => { const a = window.__NS.Sim.runScripted(1800); const b = window.__NS.Sim.runScripted(1800); return { same: a.hash === b.hash, nan: a.nan, falls: a.respawns }; })()');
  assert('M0 Field bot regression', m0.same && !m0.nan && m0.falls === 0, JSON.stringify(m0));

  // M1 Regression (measure + course pilot determinism + zoom/clip)
  const m1 = await ev('(() => { const meas = window.__NS.Sim.measure(); const p = window.__NS.Sim.runPilot(7000); const r = window.__NS.Sim.replayList("course", p.rec); return { measPass: meas.pass, wallMargin: meas.wallMargin, same: r.hash === p.hash, finish: p.s.finishStep, falls: p.s.respawns, clip: p.s.camClip, armMin: p.s.armMin, armRate: p.s.armRate, gaps: p.s.gapDone.filter(Boolean).length, gapsAll: p.s.gapDone.length }; })()');
  assert('M1 Jump arc & Course regression', m1.measPass && m1.same && m1.finish > 0 && m1.falls === 0 && m1.clip === 0 && m1.armMin >= 6 && m1.armRate <= 12, JSON.stringify(m1));

  // M2 Gate: run live browser replay of combat test
  await ev('window.__NS.startCombatReplay()');
  const m2Done = await waitReplayDone(30);
  const m2 = await ev('({ done: ' + m2Done + ', res: window.__NS.M2.combat ? { browserPass: window.__NS.M2.combat.browserPass, framesOk: window.__NS.M2.combat.framesOk, d1Damage: window.__NS.M2.combat.d1Damage, needleTapLatency: window.__NS.M2.combat.needleTapLatency, wallBreakOk: window.__NS.M2.combat.wallBreakOk, heavyStaggered: window.__NS.M2.combat.heavyStaggered, lock: [window.__NS.M2.combat.lockAcquireOk, window.__NS.M2.combat.lockCycleOk, window.__NS.M2.combat.lockReleaseOk], same: window.__NS.M2.combat.same, nan: window.__NS.M2.combat.nan } : null, calls: window.__NS.M.calls, tris: window.__NS.M.tris })');
  assert('M2 Combat browser replay', m2.done && m2.res && m2.res.browserPass && m2.calls <= 120 && m2.tris <= 100000, JSON.stringify(m2));

  // M3 Gate (if target >= M3)
  if (['M3', 'M4', 'M5'].includes(target)) {
    await ev('window.__NS.startColonnadeReplay()');
    const m3Done = await waitReplayDone(45);
    const m3 = await ev('({ done: ' + m3Done + ', res: window.__NS.M3 && window.__NS.M3.encounter ? (({rec, ...rest}) => rest)(window.__NS.M3.encounter) : null, calls: window.__NS.M.calls, tris: window.__NS.M.tris })');
    assert('M3 Colonnade encounter replay', m3.done && m3.res && m3.res.browserPass && m3.calls <= 120 && m3.tris <= 45000, JSON.stringify(m3));
  }

  // M4 Gate (if target >= M4)
  if (['M4', 'M5'].includes(target)) {
    const m4Bot = await ev('(() => { const r = window.__NS.Sim.runTempleBot(); return { pass: r.pass, lanterns: r.lanternsReached, rats: r.ratsTotal, soldiers: r.soldiersTotal, swim1Spare: r.swim1Spare, swim2Spare: r.swim2Spare, bubbles: r.bubblesGot, nan: r.nan, same: r.same, steps: r.steps }; })()');
    await ev('window.__NS.setWorld("temple")');
    let maxCalls = 0, maxTris = 0;
    for (let z = 0; z < 8; z++) {
      await ev(`(() => { const s = window.__NS.sim; const zd = s.w.zones[${z}]; s.zone = ${z}; s.x = s.px = (zd.x0 + zd.x1) * 0.5; s.y = s.py = ${z < 3 ? -8 : (z === 3 ? -18 : -20)}; window.__NS.Sim.snapCam(s); })()`);
      await sleep(180);
      const m = await ev('({ calls: window.__NS.M.calls, tris: window.__NS.M.tris })');
      maxCalls = Math.max(maxCalls, m.calls); maxTris = Math.max(maxTris, m.tris);
    }
    const cyan = await ev('window.__NS.ROLE_FLAGS.length');
    const m4 = Object.assign({}, m4Bot, { maxCalls, maxTris, cyanFlags: cyan });
    assert('M4 Ruined Temple bot & 8-zone budgets', m4.pass && m4.same && !m4.nan && m4.maxCalls <= 120 && m4.maxTris <= 100000 && m4.cyanFlags === 0, JSON.stringify(m4));
  }

  // M5 Gate (if target === M5)
  if (target === 'M5') {
    const m5Sim = await ev('(() => { const r = window.__NS.Sim.runBossAndPortalTest(); return { pass: r.pass, rivalKilled: r.rivalKilled, rivalResetOk: r.rivalResetOk, stanceSwapSeen: r.stanceSwapSeen, mechKilled: r.mechKilled, mechPhase2Ok: r.mechPhase2Ok, mechResetOk: r.mechResetOk, bossRoarEvent: r.bossRoarEvent, portalReached: r.portalReached, same: r.same, nan: r.nan, steps: r.steps }; })()');
    await ev('window.__NS.warpTemple(528, -20, 5, 4)');
    await sleep(220);
    const z5 = await ev('({ calls: window.__NS.M.calls, tris: window.__NS.M.tris })');
    await ev('window.__NS.warpTemple(572, -20, 6, 5)');
    await sleep(220);
    const z6 = await ev('({ calls: window.__NS.M.calls, tris: window.__NS.M.tris, pCap: Object.values(window.__NS.VFX.CAPS).reduce((a,b)=>a+b,0), cyanFlags: window.__NS.ROLE_FLAGS.length })');
    const maxBossCalls = Math.max(z5.calls, z6.calls), maxBossTris = Math.max(z5.tris, z6.tris);
    const m5 = Object.assign({}, m5Sim, { maxBossCalls, maxBossTris, pCap: z6.pCap, cyanFlags: z6.cyanFlags });
    assert('M5 Bosses, Portal & Polish budgets', m5.pass && m5.same && !m5.nan && m5.maxBossCalls <= 120 && m5.maxBossTris <= 100000 && m5.pCap <= 640 && m5.cyanFlags === 0, JSON.stringify(m5));
  }

  assert('Zero runtime exceptions', logs.length === 0, JSON.stringify(logs));

  const failed = results.filter(r => !r.ok);
  console.log(`\nSUMMARY (${target}): ${results.length - failed.length}/${results.length} passed`);
  chrome.kill();
  process.exit(failed.length ? 1 : 0);
} catch (e) {
  console.error('FATAL:', e.message, logs);
  chrome.kill();
  process.exit(1);
}
