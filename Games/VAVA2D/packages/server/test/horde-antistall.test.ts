// FASE 4 Horda — anti-stall melhorado (dedicado).
// - zumbi sem progresso por N segundos teleporta p/ ponto caminhável perto
//   do vivo mais próximo (vale nos 2 mapas);
// - quem está onde deve estar (cuspidor segurando a posição de cuspe com
//   linha de tiro) NÃO teleporta;
// - progresso lento-mas-constante (tolerância) NÃO teleporta;
// - chefe em investida (dash) NUNCA teleporta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HORDE, TICK_DT, obstaclesFor, pointBlockedByObstacle } from '@vava/shared';
import type { MapId } from '@vava/shared';
import { HordeDirector } from '../src/horde.js';

const DT = TICK_DT;

function liveZombieOf(d: HordeDirector, kind: string): any {
  return d.zombies.find((z: any) => z.kind === kind) ?? null;
}

/** Roda o diretor até ter um zumbi vivo do tipo pedido (ou null). */
function untilZombie(d: HordeDirector, kind: string, target: any, maxSeconds: number): any {
  for (let i = 0; i < Math.ceil(maxSeconds / DT); i += 1) {
    d.update(DT, [target], []);
    const z = liveZombieOf(d, kind);
    if (z) return z;
  }
  return null;
}

for (const map of ['field', 'city'] as const satisfies MapId[]) {
  test(`F4 anti-stall ${map}: preso sem progresso teleporta p/ perto do vivo (caminhável)`, () => {
    const d = new HordeDirector(map);
    d.startWave(1, 2);
    const target = { x: 1200, y: 800, alive: true };
    const obstacles = obstaclesFor(map);
    const z = untilZombie(d, 'shambler', target, 60);
    assert.ok(z, 'nenhum errante nasceu');
    // Simula geometria segurando o zumbi: ele tenta andar, mas volta ao
    // mesmo ponto todo tick (progresso zero por várias janelas de N seg).
    const pin = { x: 200, y: 200 };
    z.stuckT = 0;
    z.lastDist = Math.hypot(pin.x - target.x, pin.y - target.y);
    let teleported: { x: number; y: number } | null = null;
    for (let i = 0; i < Math.ceil(8 / DT) && !teleported; i += 1) {
      z.x = pin.x;
      z.y = pin.y;
      d.update(DT, [target], obstacles);
      const distNow = Math.hypot(z.x - target.x, z.y - target.y);
      if (distNow < 300) teleported = { x: z.x, y: z.y };
    }
    assert.ok(teleported, 'preso sem progresso nunca reposicionou');
    const dist = Math.hypot(teleported.x - target.x, teleported.y - target.y);
    assert.ok(dist < 300, `preso não reposicionou p/ perto do vivo (dist ${dist.toFixed(0)})`);
    assert.equal(
      pointBlockedByObstacle(teleported.x, teleported.y, HORDE.zombieRadius, obstacles),
      false,
      `reposicionou em ponto bloqueado (${teleported.x.toFixed(0)},${teleported.y.toFixed(0)})`,
    );
  });
}

test('F4 anti-stall: cuspidor segurando posição de cuspe (com linha) não teleporta', () => {
  const d = new HordeDirector('field');
  d.startWave(6, 2);
  const target = { x: 1200, y: 800, alive: true };
  const spitter = untilZombie(d, 'spitter', target, 90);
  assert.ok(spitter, 'nenhum cuspidor nasceu na O6');
  // Para a ~300px (dentro dos 350px de cuspe, fora do corpo a corpo): é a
  // posição correta dele, não stall — mesmo cuspindo por 8s.
  spitter.x = target.x + 300;
  spitter.y = target.y;
  spitter.rangedCd = 0;
  spitter.stuckT = 0;
  spitter.lastDist = 300;
  for (let i = 0; i < Math.ceil(8 / DT); i += 1) {
    d.update(DT, [target], []);
  }
  const dist = Math.hypot(spitter.x - target.x, spitter.y - target.y);
  assert.ok(dist > 200, `cuspidor segurado teleportou p/ perto (dist ${dist.toFixed(0)})`);
});

test('F4 anti-stall: progresso lento-mas-constante (tolerância) não teleporta', () => {
  const d = new HordeDirector('field');
  d.startWave(1, 2);
  const target = { x: 1200, y: 800, alive: true };
  const z = untilZombie(d, 'shambler', target, 60);
  assert.ok(z, 'nenhum errante nasceu');
  // Campo aberto, longe: anda ~70px/s em direção ao vivo (progresso >> 10px
  // por janela). Não pode ser confundido com stall.
  z.x = target.x + 1200;
  z.y = target.y;
  z.stuckT = 0;
  z.lastDist = 1200;
  const before = Math.hypot(z.x - target.x, z.y - target.y);
  for (let i = 0; i < Math.ceil(7 / DT); i += 1) {
    d.update(DT, [target], []);
  }
  const after = Math.hypot(z.x - target.x, z.y - target.y);
  assert.ok(after < before - 100, `zumbi não progrediu (${before.toFixed(0)} -> ${after.toFixed(0)})`);
  assert.ok(after > 400, `zumbi progredindo teleportou (dist ${after.toFixed(0)})`);
});

test('F4 anti-stall: chefe em investida (dash) nunca teleporta', () => {
  const d = new HordeDirector('field');
  d.startWave(5, 2);
  const target = { x: 1200, y: 800, alive: true };
  const boss = untilZombie(d, 'colossus', target, 90);
  assert.ok(boss, 'nenhum Colosso nasceu na O5');
  // Investida para LONGE do jogador, preso no ponto: sem teleporte o chefe
  // segue longe; com teleporte (bug) ele apareceria perto do vivo.
  boss.chargeState = 'dash';
  boss.chargeT = 999;
  boss.chargeDx = -1;
  boss.chargeDy = 0;
  const pin = { x: 200, y: 200 };
  boss.x = pin.x;
  boss.y = pin.y;
  // O teste prende o chefe no ponto a cada tick — um teleporte no meio da
  // janela seria puxado de volta e invisível na posição final. Mede a menor
  // distância da run inteira: intacto nunca chega perto; com o anti-stall
  // alcançando a investida, ele aparece a ~90-220px do vivo.
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < Math.ceil(8 / DT); i += 1) {
    boss.x = pin.x;
    boss.y = pin.y;
    d.update(DT, [target], []);
    minDist = Math.min(minDist, Math.hypot(boss.x - target.x, boss.y - target.y));
  }
  assert.ok(minDist > 500, `chefe em investida teleportou (chegou a ${minDist.toFixed(0)}px)`);
});
