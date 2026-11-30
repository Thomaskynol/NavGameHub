// LOTE B (TDD RED→GREEN): bug4 resync FP/TP por modo com histerese; bug5 roll predito fluido.
// Escopo: client/main.js + este arquivo. Sem tocar server/room.js.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Room } from '../server/room.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const mainSrc = () => readFileSync(join(ROOT, 'client', 'main.js'), 'utf8');

// ---- stubs DOM mínimos (padrão turn.test.js) p/ input.js ----
let winH; let canvas; let settings;
function installStubs() {
  winH = {};
  const docListeners = {};
  canvas = { listeners: {}, addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }, requestPointerLock() {} };
  globalThis.addEventListener = (t, fn) => { (winH[t] ??= []).push(fn); };
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
  globalThis.document = { pointerLockElement: null, hidden: false, addEventListener(t, fn) { (docListeners[t] ??= []).push(fn); } };
  globalThis.__docListeners = docListeners;
  settings = { camMode: 'fp', sensitivity: 1 };
}
let tNow = 1000;
let origNow = null;
function stubTime() {
  tNow = 1000;
  origNow = performance.now.bind(performance);
  performance.now = () => (tNow += 16.67);
}
function unstubTime() { performance.now = origNow; }

describe('LOTE B bug4: resync por modo com histerese (sem 2.5 único)', () => {
  it('sem limiar único 2.5 no resync yaw/pitch', () => {
    const src = mainSrc();
    assert.ok(!/wrapAngle\(input\.state\.yaw - s\.yaw\)\)\) > 2\.5/.test(src),
      'limiar único 2.5 removido do resync');
  });
  it('limiares por modo (FP justo vs TP largo p/ 1.8 rad/s) + histerese documentados em 1 linha', () => {
    const src = mainSrc();
    const mFp = src.match(/RESYNC_FP[^=\n]*=\s*([\d.]+)/);
    const mTp = src.match(/RESYNC_TP[^=\n]*=\s*([\d.]+)/);
    const mHy = src.match(/RESYNC_HYST[^=\n]*=\s*([\d.]+)/);
    assert.ok(mFp && mTp && mHy, 'constantes RESYNC_FP/RESYNC_TP/RESYNC_HYST existem');
    const fp = Number(mFp[1]), tp = Number(mTp[1]), hy = Number(mHy[1]);
    // FP direto (cópia) justo; TP persegue a 1.8 rad/s: largo p/ lag 10Hz (0.18 rad) + rede
    assert.ok(fp >= 0.2 && fp <= 0.45, `FP justo 0.2..0.45 (veio ${fp})`);
    assert.ok(tp >= 0.4 && tp <= 0.9, `TP largo 0.4..0.9 (veio ${tp})`);
    assert.ok(tp > fp, `TP (${tp}) > FP (${fp})`);
    assert.ok(tp > 1.8 * 0.1, `TP (${tp}) cobre lag 10Hz a 1.8 rad/s (0.18)`);
    assert.ok(hy >= 0.03 && hy <= 0.2, `histerese pequena 0.03..0.2 (veio ${hy})`);
    // seleção por modo no loop
    assert.ok(/camTp\s*\?\s*RESYNC_TP\s*:\s*RESYNC_FP|RESYNC_TP.*camTp|camTp.*RESYNC/.test(src),
      'resync escolhe limiar por modo (camTp)');
    // histerese usada (banda alta/baixa ou latch), sem snap a cada frame
    assert.ok(/RESYNC_HYST/.test(src) && /resyncHot|resyncLatch|diverged|stayHi|snapHi/i.test(src),
      'histerese com latch/banda (sem snap elástico a cada frame)');
  });
  it('divergência média 0.5–2 rad agora corrige (limiares < 0.5–2)', () => {
    const src = mainSrc();
    const fp = Number(src.match(/RESYNC_FP[^=\n]*=\s*([\d.]+)/)[1]);
    const tp = Number(src.match(/RESYNC_TP[^=\n]*=\s*([\d.]+)/)[1]);
    assert.ok(fp < 0.5 && tp < 2, `0.5–2 rad corrige (FP=${fp} TP=${tp})`);
  });
});

describe('LOTE B bug5: roll predito fluido, ressinc só teleporte/respawn', () => {
  it('divergência yaw/pitch NÃO ressincroniza roll do snapshot (preserva roll local fluido)', () => {
    const src = mainSrc();
    // bloco de divergência: deve preservar input.state.roll em vez de s.roll
    const i = src.indexOf('else if (!resyncHot');
    assert.ok(i >= 0, 'latch do resync existe');
    const block = src.slice(i, i + 400);
    assert.ok(/keepRoll|state\.roll/.test(block), 'divergência preserva roll local');
    // nesse bloco não pode puxar s.roll (só teleporte/respawn usa s.roll)
    const divIdx = src.indexOf('else if (!resyncHot');
    assert.ok(divIdx >= 0, 'condição de divergência existe');
    const divBlock = src.slice(divIdx, divIdx + 200);
    assert.ok(!/s\.roll/.test(divBlock), 'divergência não usa s.roll (roll só em teleporte/respawn)');
  });
  it('teleporte/respawn ressincroniza roll do snapshot (posição snap ou wasAlive)', () => {
    const src = mainSrc();
    const p = src.indexOf('PRED_SNAP_M');
    assert.ok(p >= 0, 'PRED_SNAP_M existe');
    const tail = src.slice(src.indexOf('let pred'), src.indexOf('wasAlive = alive') + 200);
    assert.ok(/s\.roll/.test(tail), 'teleporte/respawn puxa s.roll');
    // render continua usando local.roll fluido (sem degraus de 10Hz)
    const rsrc = readFileSync(join(ROOT, 'client', 'render.js'), 'utf8');
    assert.ok(/local\.roll/.test(rsrc), 'render usa local.roll fluido');
  });
  it('roll autoridade: FP absoluto / TP bank-to-turn via update; servidor copia inp.roll', async () => {
    installStubs(); stubTime();
    try {
      const { createInput } = await import('../client/input.js');
      // FP: A/D integra roll absoluto; mouse não mexe roll
      settings.camMode = 'fp';
      const fp = createInput(canvas, () => settings);
      fp.state.active = true; fp.state.freeAim = true;
      fp.snapActual(0, 0, 0.5);
      assert.equal(fp.state.roll, 0.5, 'snap preserva roll dado');
      // TP: bank-to-turn move roll em update (desejo deslocado banca)
      settings.camMode = 'tp';
      const tp = createInput(canvas, () => settings);
      tp.state.active = true; tp.state.freeAim = true;
      tp.snapActual(0, 0, 0);
      (winH['mousemove'] ?? []).forEach((fn) => fn({ movementX: 200, movementY: 0 }));
      const r0 = tp.state.roll;
      for (let i = 0; i < 10; i++) tp.update();
      assert.ok(Math.abs(tp.state.roll - r0) > 1e-6, `TP bank-to-turn mexe roll (${r0}→${tp.state.roll})`);
      const m = tp.sample();
      assert.ok(Number.isFinite(m.roll), 'sample leva roll absoluto');
      // servidor copia roll absoluto (sem perseguição de roll)
      const r = new Room('roll', 300);
      r.join('p1', 'a', '#ffffff'); r.start();
      const s = r.ships.get('p1');
      Object.assign(s, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, roll: 0, protectUntil: 0 });
      r.inputs.set('p1', { t: 'input', seq: 1, w: 0, s: 0, a: 0, d: 0, yaw: 0, pitch: 0, roll: 1.0, dyaw: 0, dpitch: 0, fire: 0 });
      r.tick(0.05, Date.now());
      assert.ok(Math.abs(s.roll - 1.0) < 1e-9, `servidor copia roll absoluto (roll=${s.roll})`);
    } finally { unstubTime(); }
  });
});
