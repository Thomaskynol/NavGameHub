// LOTE A (TDD RED→GREEN): FP direto, freeAim fallback, gate VOAR x lobby.
// Fonte de verdade: README (FP=gira direto por evento; TP=perseguição 1.8).
// Server distingue pelo campo: ausência de dyaw/dpitch = FP direto;
// presença = TP com perseguição w_max (ramo já existente em room.js).
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Room } from '../server/room.js';
import { FP_RAD_PER_PX } from '../shared/constants.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- stubs DOM mínimos (mesmo padrão de fp-desire/input-focus) ----
let winH; let canvas; let settings;
function installStubs() {
  winH = {};
  const docListeners = {};
  canvas = {
    listeners: {},
    addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); },
    requestPointerLock() {}, // silencioso por padrão (negação sem evento)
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
}
const fireWin = (t, e) => (winH[t] ?? []).forEach((fn) => fn(e));
const fireDoc = (t, e) => (globalThis.__docListeners[t] ?? []).forEach((fn) => fn(e));
const fireMouse = (button) => (canvas.listeners['mousedown'] ?? []).forEach((fn) => fn({ button }));

async function freshFpInput() {
  const { createInput } = await import('../client/input.js');
  const input = createInput(canvas, () => settings);
  input.state.active = true;
  input.state.freeAim = true;
  input.snapActual(0, 0, 0);
  return input;
}

describe('LOTE A bug1: FP gira direto por evento (sem desejo/cursor/atraso)', () => {
  beforeEach(installStubs);
  it('mousemove em FP aplica yaw/pitch NA HORA; dyaw/dpitch não mexem', async () => {
    const input = await freshFpInput();
    fireWin('mousemove', { movementX: 100, movementY: 0 });
    assert.ok(Math.abs(input.state.yaw - -100 * FP_RAD_PER_PX) < 1e-9,
      `FP direto: yaw=${input.state.yaw} (esperado ${-100 * FP_RAD_PER_PX})`);
    assert.equal(input.state.dyaw, input.state.yaw, 'FP sem desejo pendente (sincronizado ao nariz)');
    assert.equal(input.state.cx, 0, 'FP sem cursor (cx=0)');
    assert.equal(input.state.cy, 0, 'FP sem cursor (cy=0)');
  });
  it('sample em FP NÃO envia dyaw/dpitch (ausência = modo FP no servidor)', async () => {
    const input = await freshFpInput();
    fireWin('mousemove', { movementX: 100, movementY: -50 });
    const m = input.sample();
    assert.equal(m.dyaw, undefined, 'FP omite dyaw');
    assert.equal(m.dpitch, undefined, 'FP omite dpitch');
    assert.ok(Number.isFinite(m.yaw) && Number.isFinite(m.pitch), 'FP envia nariz direto');
  });
  it('servidor: sem dyaw aplica orientação instantânea (cópia direta)', () => {
    const r = new Room('fp', 300);
    r.join('p1', 'a', '#ffffff');
    r.start();
    const s = r.ships.get('p1');
    Object.assign(s, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, protectUntil: 0 });
    r.inputs.set('p1', { t: 'input', seq: 1, w: 0, s: 0, a: 0, d: 0, yaw: 1.0, pitch: 0.2, fire: 0 });
    r.tick(0.05, Date.now());
    assert.ok(Math.abs(s.yaw - 1.0) < 1e-9 && Math.abs(s.pitch - 0.2) < 1e-9,
      `cópia direta: yaw=${s.yaw} pitch=${s.pitch}`);
  });
  it('servidor: COM dyaw mantém perseguição TP (yaw mentiroso ignorado)', () => {
    const r = new Room('tp', 300);
    r.join('p1', 'a', '#ffffff');
    r.start();
    const s = r.ships.get('p1');
    Object.assign(s, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, protectUntil: 0 });
    r.inputs.set('p1', {
      t: 'input', seq: 1, w: 0, s: 0, a: 0, d: 0,
      yaw: Math.PI, pitch: 0, dyaw: 0.2, dpitch: 0, fire: 0,
    });
    r.tick(0.05, Date.now());
    assert.ok(Math.abs(s.yaw) <= 1.8 * 0.05 + 1e-9, `perseguição limitada: yaw=${s.yaw}`);
    assert.ok(Math.abs(s.yaw - Math.PI) > 1, 'yaw instantâneo ignorado no modo TP');
  });
});

describe('LOTE A bug2: fallback freeAim quando lock negado silenciosamente', () => {
  beforeEach(installStubs);
  it('negação silenciosa (sem evento): após graça, freeAim liga e mouse volta a mexer', async () => {
    const { createInput } = await import('../client/input.js');
    const input = createInput(canvas, () => settings);
    input.state.active = true;
    settings.camMode = 'tp';
    assert.equal(input.state.freeAim, false, 'começa sem freeAim');
    fireMouse(0); // 1º clique tenta o lock (silencioso: sem promise, sem evento)
    await new Promise((r) => setTimeout(r, 700)); // além da graça (500ms)
    assert.equal(input.state.freeAim, true, 'fallback ligou freeAim sem lock');
    const before = input.state.dyaw;
    (globalThis.__fireWin ??= null);
    fireWin('mousemove', { movementX: 100, movementY: 0 });
    assert.notEqual(input.state.dyaw, before, 'mouse mexe após fallback');
  });
  it('lock real não é quebrado pelo fallback (freeAim continua desligado)', async () => {
    const { createInput } = await import('../client/input.js');
    const input = createInput(canvas, () => settings);
    input.state.active = true;
    globalThis.document.pointerLockElement = canvas; // lock real adquirido
    fireMouse(0);
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(input.state.freeAim, false, 'lock real: sem freeAim');
    assert.equal(input.state.firing, true, 'lock real: botão 0 dispara');
  });
});

describe('LOTE A bug3: gate VOAR x lobby (estático-intencional: main.js exige DOM)', () => {
  const src = () => readFileSync(join(ROOT, 'client', 'main.js'), 'utf8');
  const block = () => {
    const s = src();
    const i = s.indexOf("$('l-start').onclick");
    assert.ok(i >= 0, 'handler l-start existe');
    return s.slice(i, s.indexOf('};', i) + 2);
  };
  it('não-host com state==lobby NÃO entra em partida: toast + return antes de enterMatch', () => {
    const b = block();
    assert.ok(/state\s*===\s*['"]lobby['"]/.test(b), 'checa state==lobby');
    assert.ok(/hostId/.test(b), 'distingue host de não-host');
    // guarda específica do não-host em lobby (além da trava !latest): avisa e volta
    assert.ok(/aguarde o host/i.test(b), 'toast "aguarde o host" p/ não-host em lobby');
    const returns = b.match(/return;/g) || [];
    assert.ok(returns.length >= 2, `não-host em lobby retorna sem entrar (${returns.length} returns)`);
    const lastReturn = b.lastIndexOf('return;');
    assert.ok(lastReturn < b.indexOf('enterMatch()'), 'return do gate ANTES de entrar');
  });
  it('host com lobby dá start no servidor e entra (playing/over entram direto)', () => {
    const b = block();
    assert.ok(b.includes('conn?.start()'), 'host emite start');
    assert.ok(b.includes('enterMatch()'), 'entra na partida');
    assert.ok(b.indexOf('conn?.start()') < b.indexOf('enterMatch()'), 'start antes de entrar');
  });
});
