// LOTE A (FP direto — reverte Lane F2): mouse GIRA A NAVE por evento,
// sem desejo ○, sem cursor, sem atraso (README é a fonte de verdade:
// "FP gira a nave direto; TP perseguição 1.8").
// Cliente: mousemove aplica applyMouseTurn (shared/orient.js) no evento;
// sample omite dyaw/dpitch (ausência = modo FP); servidor copia o nariz.
// TP continua desejo+perseguição (ver tests/turn.test.js).
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { FP_RAD_PER_PX } from '../shared/constants.js';

let winH; let canvas; let settings;
let tNow = 1000;
const origNow = performance.now.bind(performance);

function installStubs() {
  winH = {};
  const docListeners = {};
  canvas = {
    listeners: {},
    addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); },
    requestPointerLock() {},
  };
  globalThis.addEventListener = (t, fn) => { (winH[t] ??= []).push(fn); };
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
  globalThis.document = {
    pointerLockElement: null, hidden: false,
    addEventListener(t, fn) { (docListeners[t] ??= []).push(fn); },
  };
  globalThis.__docListeners = docListeners;
  settings = { camMode: 'fp', sensitivity: 1, invertY: false };
  tNow = 1000;
  performance.now = () => (tNow += 16.67);
}
const fireWin = (t, e) => (winH[t] ?? []).forEach((fn) => fn(e));

async function freshFp() {
  const { createInput } = await import('../client/input.js');
  const input = createInput(canvas, () => settings);
  input.state.active = true;
  input.state.freeAim = true;
  input.snapActual(0, 0, 0);
  return input;
}

describe('fp-direto: parado (nada gira sozinho)', () => {
  beforeEach(installStubs);
  it('sem mouse: update não move nariz nem roll', async () => {
    const input = await freshFp();
    for (let i = 0; i < 60; i++) input.update();
    assert.ok(Math.abs(input.state.yaw) < 1e-9 && Math.abs(input.state.pitch) < 1e-9);
    assert.ok(Math.abs(input.state.roll) < 1e-9);
    performance.now = origNow;
  });
});

describe('fp-direto: eixos + inversão (mesmo ganho por pixel do TP)', () => {
  beforeEach(installStubs);
  it('dx puro gira o nariz NA HORA (sem desejo, sem cursor)', async () => {
    const input = await freshFp();
    fireWin('mousemove', { movementX: -100, movementY: 0 }); // E (esquerda)
    assert.ok(input.state.yaw > 0, `nariz à esquerda: yaw=${input.state.yaw}`);
    assert.ok(Math.abs(input.state.yaw - 100 * FP_RAD_PER_PX) < 1e-9, 'mesmo ganho por pixel do TP');
    assert.equal(input.state.cx, 0, 'sem cursor');
    assert.equal(input.state.cy, 0, 'sem cursor');
    performance.now = origNow;
  });
  it('mouse p/ cima sobe o nariz; invertY troca o sinal', async () => {
    const input = await freshFp();
    fireWin('mousemove', { movementX: 0, movementY: -50 });
    assert.ok(input.state.pitch > 0, `cima = sobe: pitch=${input.state.pitch}`);
    settings.invertY = true;
    fireWin('mousemove', { movementX: 0, movementY: -100 });
    assert.ok(input.state.pitch < 0, `invertY: cima desce pitch=${input.state.pitch}`);
    performance.now = origNow;
  });
});

describe('fp-direto: sem lag (evento aplica, update sem input não gira)', () => {
  beforeEach(installStubs);
  it('180° por eventos acumulados, imediato (sem curva de 1.7s)', async () => {
    const input = await freshFp();
    for (let i = 0; i < 3; i++) fireWin('mousemove', { movementX: 400, movementY: 0 });
    assert.ok(Math.abs(input.state.yaw - -3 * 400 * FP_RAD_PER_PX) < 1e-9,
      `giro imediato: yaw=${input.state.yaw}`);
    // depois de convergir: parado (nada gira sozinho)
    const y = input.state.yaw, p = input.state.pitch;
    for (let i = 0; i < 30; i++) input.update();
    assert.ok(Math.abs(input.state.yaw - y) < 1e-12 && Math.abs(input.state.pitch - p) < 1e-12);
    performance.now = origNow;
  });
  it('sample FP omite desejo e leva o nariz direto (servidor copia)', async () => {
    const input = await freshFp();
    fireWin('mousemove', { movementX: 200, movementY: 0 });
    const m = input.sample();
    assert.equal(m.dyaw, undefined, 'FP omite dyaw (ausência = modo FP)');
    assert.equal(m.dpitch, undefined, 'FP omite dpitch');
    assert.ok(Math.abs(m.yaw - input.state.yaw) < 1e-12, 'nariz do sample == estado (direto, sem predição)');
    performance.now = origNow;
  });
});

describe('fp-direto: banqueado sem NaN; roll só no A/D', () => {
  beforeEach(installStubs);
  it('mouse com bank ±90°/180°: finito, sem salto, roll intacto', async () => {
    const input = await freshFp();
    for (const roll of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      input.snapActual(0, 0, roll);
      fireWin('mousemove', { movementX: 100, movementY: -40 });
      assert.ok(Number.isFinite(input.state.yaw + input.state.pitch), `sem NaN roll=${roll}`);
      assert.ok(Math.abs(input.state.yaw) <= Math.PI + 1e-9, `wrap roll=${roll}`);
      assert.ok(Math.abs(input.state.roll - roll) < 1e-9, 'mouse não mexe no roll');
    }
    performance.now = origNow;
  });
});

describe('fp-direto: lock / foco / respawn preservados', () => {
  beforeEach(installStubs);
  it('blur/unlock recentra o desejo no nariz (troca p/ TP voa reto)', async () => {
    const input = await freshFp();
    globalThis.document.pointerLockElement = canvas;
    fireWin('mousemove', { movementX: 200, movementY: 0 });
    assert.ok(Math.abs(input.state.yaw) > 0.1, 'nariz girou');
    fireWin('blur', {});
    assert.ok(Math.abs(input.state.dyaw - input.state.yaw) < 1e-12, 'blur: desejo == nariz');
    const m = input.sample();
    assert.equal(m.w + m.fire + m.boost, 0, 'nada ativo após blur');
    performance.now = origNow;
  });
  it('respawn/teleporte: desejo = nariz (voa reto)', async () => {
    const input = await freshFp();
    fireWin('mousemove', { movementX: 200, movementY: 0 });
    input.snapActual(1.0, 0.2, 0.1);
    assert.ok(Math.abs(input.state.dyaw - 1.0) < 1e-12 && Math.abs(input.state.dpitch - 0.2) < 1e-12);
    performance.now = origNow;
  });
  it('sensibilidade escala o giro; A/D seguem rolagem manual', async () => {
    settings.sensitivity = 2.5;
    const input = await freshFp();
    fireWin('mousemove', { movementX: 100, movementY: 0 });
    assert.ok(Math.abs(input.state.yaw - -100 * FP_RAD_PER_PX * 2.5) < 1e-9, `sens 2.5: yaw=${input.state.yaw}`);
    const r0 = input.state.roll;
    fireWin('keydown', { code: 'KeyD', preventDefault() {}, target: { tagName: 'CANVAS' }, repeat: false });
    input.update();
    assert.ok(input.state.roll < r0, 'D banca p/ direita (manual, sem auto-nivelar)');
    performance.now = origNow;
  });
});
