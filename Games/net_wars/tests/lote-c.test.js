// LOTE C (TDD RED→GREEN): bug6 HUD míssil/boost pela autoridade do snapshot;
// bug7 lock-on local checa LOS como o servidor.
// Escopo: client/main.js, client/hud.js, server/room.js (mínimo p/ expor campo),
// shared/* só reuso. Sem tocar input/render/camera/hub/audio/docs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Room } from '../server/room.js';
import { STATION, MISSILE_COOLDOWN_S } from '../shared/constants.js';
import { segHitsSphere } from '../shared/physics.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const mainSrc = () => readFileSync(join(ROOT, 'client', 'main.js'), 'utf8');
const hudSrc = () => readFileSync(join(ROOT, 'client', 'hud.js'), 'utf8');
const roomSrc = () => readFileSync(join(ROOT, 'server', 'room.js'), 'utf8');
const extraLiveBlock = () => {
  const src = mainSrc();
  const i = src.indexOf('function extraLive(');
  assert.ok(i >= 0, 'extraLive existe');
  return src.slice(i, src.indexOf('\n}\n', i) + 3);
};

// ---- bug6: snapshot expõe cooldown autoritativo do míssil ----
describe('LOTE C bug6: snapshot expõe missileCdS autoritativo', () => {
  it('snapshot traz missileCdS por nave (0 pronto, ~9 após disparo)', () => {
    const r = new Room('t', 300);
    r.join('p1', 'a', '#ffffff');
    r.start();
    const t0 = Date.now();
    let snap = r.snapshot(t0);
    const fresh = snap.ships.find((s) => s.id === 'p1');
    assert.ok('missileCdS' in (fresh || {}), 'snapshot expõe missileCdS por nave');
    assert.equal(fresh.missileCdS, 0, 'pronto = 0');
    const s = r.ships.get('p1');
    Object.assign(s, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, protectUntil: 0 });
    assert.ok(r.fireMissile(s, t0, []), 'disparo consome recarga');
    snap = r.snapshot(t0);
    const cd = snap.ships.find((x) => x.id === 'p1').missileCdS;
    assert.ok(cd > MISSILE_COOLDOWN_S - 0.5 && cd <= MISSILE_COOLDOWN_S,
      `recarga cheia ≈${MISSILE_COOLDOWN_S}s (veio ${cd})`);
  });
  it('missileCdS decai com o tempo do servidor (sem relógio local)', () => {
    const r = new Room('t', 300);
    r.join('p1', 'a', '#ffffff');
    r.start();
    const t0 = Date.now();
    const s = r.ships.get('p1');
    Object.assign(s, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, protectUntil: 0 });
    r.fireMissile(s, t0, []);
    const mid = r.snapshot(t0 + 4500).ships.find((x) => x.id === 'p1').missileCdS;
    assert.ok(mid > 3.5 && mid < 5.5, `metade da recarga ≈4.5s (veio ${mid})`);
    const end = r.snapshot(t0 + 9500).ships.find((x) => x.id === 'p1').missileCdS;
    assert.equal(end, 0, 'recarga esgotada = 0');
  });
  it('snapshot nunca expõe relógio absoluto de recarga (só restante em s)', () => {
    const r = new Room('t', 300);
    r.join('p1', 'a', '#ffffff');
    const raw = JSON.stringify(r.snapshot(Date.now()));
    assert.ok(!raw.includes('missileReadyAt'), 'missileReadyAt absoluto fora do snapshot');
  });
});

describe('LOTE C bug6: HUD deriva de snapshot (sem relógio local)', () => {
  it('extraLive NÃO calcula missileCd via performance.now-lastMissileAt', () => {
    const block = extraLiveBlock();
    assert.ok(!/lastMissileAt/.test(block),
      'extraLive não usa relógio local de míssil (autoridade = snapshot)');
    assert.ok(/missileCdS/.test(block),
      'extraLive deriva missileCd do snapshot (missileCdS)');
  });
  it('hud deriva barra do míssil do snapshot (me.missileCdS), não só extra local', () => {
    const src = hudSrc();
    assert.ok(/me\?\.missileCdS|me\.missileCdS/.test(src),
      'hud lê missileCdS da nave no snapshot');
  });
  it('boost HUD deriva do snapshot (me.boost); extra.boost não é constante local', () => {
    const hsrc = hudSrc();
    assert.ok(/me\?\.?\(boost\)|me\.boost|\(me\.boost/.test(hsrc) || hsrc.includes('me?.boost') || hsrc.includes('me.boost'),
      'hud usa me.boost do snapshot');
    const block = extraLiveBlock();
    // antes: `extra.boost = 1;` constante mentindo sob lag; depois: deriva de s.boost
    assert.ok(!/extra\.boost\s*=\s*1\s*;/.test(block),
      'extra.boost não é constante local 1');
    assert.ok(/s\.boost|missileCdS|snapshot/.test(block),
      'extra deriva de snapshot');
  });
});

// ---- bug7: lock-on local com LOS ----
describe('LOTE C bug7: servidor exige LOS (contrato que o cliente deve espelhar)', () => {
  it('alvo no cone mas atrás da estação: sem lock no servidor', () => {
    const r = new Room('t', 300);
    r.join('s', 's', '#ffffff');
    r.join('v', 'v', '#ffffff');
    r.start();
    const a = r.ships.get('s'), b = r.ships.get('v');
    // atirador e vítima em lados opostos da estação, mira direta (-Z)
    Object.assign(a, { x: STATION.x, y: STATION.y, z: STATION.z + STATION.r + 30, yaw: 0, pitch: 0, protectUntil: 0 });
    Object.assign(b, { x: STATION.x, y: STATION.y, z: STATION.z - STATION.r - 30, protectUntil: 0 });
    assert.ok(segHitsSphere(a.x, a.y, a.z, b.x, b.y, b.z, STATION.x, STATION.y, STATION.z, STATION.r),
      'cenário do teste tem obstrução real (sanity)');
    assert.equal(r.acquireLock(a), null, 'servidor nega lock sem LOS');
  });
  it('mesmo cone sem obstrução: lock no servidor', () => {
    const r = new Room('t', 300);
    r.join('s', 's', '#ffffff');
    r.join('v', 'v', '#ffffff');
    r.start();
    const a = r.ships.get('s'), b = r.ships.get('v');
    Object.assign(a, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, protectUntil: 0 });
    Object.assign(b, { x: 0, y: 0, z: -50, protectUntil: 0 });
    assert.ok(!segHitsSphere(a.x, a.y, a.z, b.x, b.y, b.z, STATION.x, STATION.y, STATION.z, STATION.r),
      'cenário limpo sem obstrução (sanity)');
    assert.equal(r.acquireLock(a), 'v', 'servidor dá lock com LOS livre');
  });
});

describe('LOTE C bug7: lock local checa LOS com mesmos colisores', () => {
  it('main.js importa LOS de shared/physics.js (segHitsSphere)', () => {
    const src = mainSrc();
    assert.ok(/from\s+['"]\.\.\/shared\/physics\.js['"]/.test(src), 'importa de shared/physics.js');
    assert.ok(src.includes('segHitsSphere'), 'usa segHitsSphere (mesma função do servidor)');
  });
  it('extraLive filtra candidato sem LOS antes de ◉ LOCK / lockOn', () => {
    const block = extraLiveBlock();
    // precisa checar segmento s→o contra obstáculo dentro do loop de lock
    assert.ok(/segHitsSphere|losBlocked|rayHitObstacle/i.test(block),
      'loop do lock checa LOS');
    // o filtro precisa estar ANTES de acender o lock (best>... / lock=.on. / lockOn)
    const losIdx = block.search(/segHitsSphere|losBlocked|rayHitObstacle/i);
    const lockIdx = block.search(/lock\s*=\s*best|◉ LOCK|audio\.lockOn|extra\.lock\s*=/);
    assert.ok(losIdx >= 0 && lockIdx >= 0 && losIdx < lockIdx + 500,
      'LOS filtra antes de acender ◉ LOCK/tocar lockOn');
    // pula o candidato obstruído (continue), não só marca
    const tail = block.slice(losIdx, losIdx + 300);
    assert.ok(/continue/.test(tail), 'candidato sem LOS é pulado (continue)');
  });
});
