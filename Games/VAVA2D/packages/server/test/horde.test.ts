// FASE 2 Horda (núcleo) — TDD RED: diretor O1/O2, telegrafo, cap,
// pathing 2 mapas, dano, fogo amigo OFF, reservas/respawn/caído/wipe,
// snapshot mode/horde/zombies, FFA sem regressão.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TICK_DT } from '@vava/shared';
import type { MapId, PlayerInput, ServerMessage, Snapshot } from '@vava/shared';
import { Room } from '../src/room.js';
import { HordeDirector, activeCapFor, budgetForWave, initialReserves } from '../src/horde.js';

const DT = TICK_DT;

function captureClient(inbox: ServerMessage[]) {
  return { send(message: ServerMessage): void { inbox.push(message); } };
}

function priv(room: Room): any {
  return room as unknown as any;
}

function playersOf(room: Room): Map<string, any> {
  return priv(room).players;
}

function input(seq: number, aim = 0, over: Partial<PlayerInput> = {}): PlayerInput {
  return { seq, move: 0, aim, shoot: false, reload: false, dash: false, grenade: false, ...over };
}

function lastSnapshot(inbox: ServerMessage[]): Snapshot | null {
  for (let i = inbox.length - 1; i >= 0; i -= 1) {
    const m = inbox[i];
    if (m && m.t === 'snapshot') return (m as any).snap;
  }
  return null;
}

function eventsOf(inbox: ServerMessage[], type: string): any[] {
  return inbox
    .filter((m) => m.t === 'event')
    .map((m) => (m as any).e)
    .filter((e) => e.type === type);
}

/** Sala real em modo horda (voto pelo caminho real); retorna em preparing. */
function hordeRoom(code: string, names = ['A', 'B'], map: MapId = 'field') {
  const room = new Room(code);
  const inboxes = new Map<string, ServerMessage[]>();
  const ps = names.map((name) => {
    const inbox: ServerMessage[] = [];
    const p = room.addPlayer(captureClient(inbox), name)!;
    assert.ok(p, `${name} recusado`);
    inboxes.set(p.id, inbox);
    return p;
  });
  room.update(); // waiting: abre votação
  for (const p of ps) {
    room.handleVoteMode(p.id, 'horde');
    room.handleVoteMap(p.id, map);
  }
  room.update(); // resolve: playing + preparing
  assert.equal(room.phase, 'playing');
  assert.equal(room.mode, 'horde');
  for (const p of ps) {
    p.spawnProtect = 0;
    p.physics.vx = 0;
    p.physics.vy = 0;
  }
  for (const spawn of priv(room).powerupSpawns) {
    spawn.active = false;
    spawn.respawnTimer = 9999;
  }
  return { room, ps, inboxes };
}

/** Avança até a onda ficar ativa (fim do preparing). */
function startWave1(room: Room): void {
  for (let i = 0; i < Math.ceil(6 / DT); i += 1) {
    room.update(DT);
    if (priv(room).hordeState === 'active') break;
  }
  assert.equal(priv(room).hordeState, 'active', 'onda 1 não ativou');
}

function shootAt(room: Room, shooter: any, tx: number, ty: number, ticks: number): void {
  const aim = Math.atan2(ty - shooter.physics.y, tx - shooter.physics.x);
  let seq = (shooter.lastReceivedSeq ?? 0) + 1;
  for (let i = 0; i < ticks; i += 1) {
    room.handleInput(shooter.id, input(seq++, aim, { shoot: true }));
    room.update(DT);
  }
}

test('reservas iniciais: 2+jogadores/2 max 6', () => {
  assert.equal(initialReserves(2), 3);
  assert.equal(initialReserves(3), 4);
  assert.equal(initialReserves(8), 6);
  assert.equal(initialReserves(7), 6);
});

test('orçamento escala com jogadores; cap ativos 30-70', () => {
  assert.ok(budgetForWave(1, 8) > budgetForWave(1, 2));
  assert.equal(activeCapFor(1, 2) >= 30, true);
  assert.equal(activeCapFor(30, 8) <= 70, true);
});

test('onda 1 nasce telegrafada e termina limpando tudo', () => {
  const { room, inboxes } = hordeRoom('H1');
  assert.equal(priv(room).hordeState, 'preparing');
  startWave1(room);
  const director: HordeDirector = priv(room).horde;
  assert.ok(director, 'sem diretor');
  // Deixa o diretor distribuir spawns: telegrafo de 1.5s antes de nascer.
  for (let i = 0; i < Math.ceil(2 / DT); i += 1) room.update(DT);
  assert.ok(
    director.warnings.length + director.zombies.length > 0,
    'nada nasceu',
  );
  assert.ok(
    director.warnings.some((w) => w.t > 0 && w.t <= 1.5),
    'sem telegrafo de 1.5s',
  );
  const inbox = [...inboxes.values()][0]!;
  assert.ok(eventsOf(inbox, 'waveStart').length >= 1, 'sem waveStart');
  assert.ok(eventsOf(inbox, 'zombieWarning').length >= 1, 'sem zombieWarning');
  // Mata a onda inteira pelo caminho real (dano do diretor = balas).
  for (let i = 0; i < 60 * 120 && priv(room).hordeState === 'active'; i += 1) {
    const d: HordeDirector = priv(room).horde;
    for (const z of [...d.zombies]) d.damageZombie(z.id, 99999);
    room.update(DT);
  }
  assert.equal(priv(room).hordeState, 'intermission', 'onda 1 não limpou');
  assert.ok(eventsOf(inbox, 'waveClear').length >= 1, 'sem waveClear');
});

test('cap de ativos respeitado em onda alta', () => {
  const { room } = hordeRoom('H2', ['A', 'B']);
  startWave1(room);
  const d: HordeDirector = priv(room).horde;
  d.startWave(20, 8);
  for (let i = 0; i < Math.ceil(20 / DT); i += 1) {
    room.update(DT);
    assert.ok(d.zombies.length <= 70, `ativos estourou: ${d.zombies.length}`);
  }
});

for (const map of ['field', 'city'] as const) {
  test(`pathing ${map}: zumbi anda até o jogador e causa dano`, () => {
    const { room, ps } = hordeRoom(`HP-${map}`, ['A', 'B'], map);
    startWave1(room);
    const d: HordeDirector = priv(room).horde;
    for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
    assert.ok(d.zombies.length > 0, 'nenhum zumbi ativou');
    const target = playersOf(room).get(ps[0]!.id);
    const z = d.zombies[0]!;
    // Aproxima o zumbi (spawn longe por regra) e mede o progresso real.
    z.x = target.physics.x + 300;
    z.y = target.physics.y;
    target.spawnProtect = 0;
    target.invincible = 0;
    const before = Math.hypot(z.x - target.physics.x, z.y - target.physics.y);
    const hpBefore = target.health;
    for (let i = 0; i < Math.ceil(6 / DT); i += 1) room.update(DT);
    const after = Math.hypot(z.x - target.physics.x, z.y - target.physics.y);
    assert.ok(after < before, `zumbi não andou até o jogador (${before} -> ${after})`);
    assert.ok(target.health < hpBefore, 'zumbi não causou dano por contato');
  });
}

test('fogo amigo OFF na horda: bala não fere aliado', () => {
  const { room, ps } = hordeRoom('H3');
  startWave1(room);
  const a = playersOf(room).get(ps[0]!.id);
  const b = playersOf(room).get(ps[1]!.id);
  a.spawnProtect = 0;
  b.spawnProtect = 0;
  // Campo aberto (fora da casa) para a bala ter linha reta.
  a.physics.x = 700; a.physics.y = 800;
  b.physics.x = 800; b.physics.y = 800;
  const hpBefore = b.health;
  shootAt(room, a, b.physics.x, b.physics.y, 30);
  assert.equal(b.health, hpBefore, 'fogo amigo feriu aliado na horda');
  const inbox = priv(room).players.get(ps[0]!.id);
  void inbox;
});

test('morte com reserva: gasta 1, respawna em 5s com vida cheia', () => {
  const { room, ps } = hordeRoom('H4');
  startWave1(room);
  const reservesBefore: number = priv(room).hordeReserves;
  assert.ok(reservesBefore > 0);
  const victim = playersOf(room).get(ps[0]!.id);
  victim.spawnProtect = 0;
  victim.invincible = 0;
  // B é figurante: fora do dano para não virar wipe no meio do teste.
  const bystander = playersOf(room).get(ps[1]!.id);
  bystander.invincible = 99999;
  const d: HordeDirector = priv(room).horde;
  for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
  assert.ok(d.zombies.length > 0);
  d.zombies[0]!.x = victim.physics.x + 10;
  d.zombies[0]!.y = victim.physics.y;
  for (let i = 0; i < Math.ceil(15 / DT) && victim.alive; i += 1) room.update(DT);
  assert.equal(victim.alive, false, 'zumbi não matou');
  assert.equal(priv(room).hordeReserves, reservesBefore - 1, 'não gastou reserva');
  assert.ok(victim.respawnTimer > 4 && victim.respawnTimer <= 5, `respawn != 5s: ${victim.respawnTimer}`);
  for (let i = 0; i < Math.ceil(6 / DT) && !victim.alive; i += 1) room.update(DT);
  assert.equal(victim.alive, true, 'não respawnou');
  assert.equal(victim.health, 100, 'não voltou com vida cheia');
});

test('sem reserva: fica caído até o fim da onda e volta com 50', () => {
  const { room, ps, inboxes } = hordeRoom('H5');
  startWave1(room);
  priv(room).hordeReserves = 0;
  const victim = playersOf(room).get(ps[0]!.id);
  victim.spawnProtect = 0;
  victim.invincible = 0;
  // B é figurante: fora do dano para o teste não virar wipe.
  playersOf(room).get(ps[1]!.id).invincible = 99999;
  const d: HordeDirector = priv(room).horde;
  for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
  d.zombies[0]!.x = victim.physics.x + 10;
  d.zombies[0]!.y = victim.physics.y;
  for (let i = 0; i < Math.ceil(15 / DT) && victim.alive; i += 1) room.update(DT);
  assert.equal(victim.alive, false);
  assert.equal(victim.respawnTimer, 0, 'caído sem reserva não deve ter timer');
  for (let i = 0; i < Math.ceil(10 / DT); i += 1) room.update(DT);
  assert.equal(victim.alive, false, 'caído levantou sozinho');
  // Limpa a onda: volta com 50 e +1 reserva.
  for (let i = 0; i < 60 * 120 && priv(room).hordeState === 'active'; i += 1) {
    const dd: HordeDirector = priv(room).horde;
    for (const z of [...dd.zombies]) dd.damageZombie(z.id, 99999);
    room.update(DT);
  }
  assert.equal(victim.alive, true, 'caído não voltou no fim da onda');
  assert.equal(victim.health, 50, 'caído não voltou com 50');
  assert.equal(priv(room).hordeReserves, 1, 'sem +1 reserva por onda limpa');
  void inboxes;
});

test('todos caídos sem reserva = ended (wiped)', () => {
  const { room, ps, inboxes } = hordeRoom('H6');
  startWave1(room);
  priv(room).hordeReserves = 0;
  const d: HordeDirector = priv(room).horde;
  for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
  const recs = ps.map((p: any) => playersOf(room).get(p.id));
  for (const rec of recs) {
    rec.spawnProtect = 0;
    rec.invincible = 0;
  }
  // Cada jogador recebe um zumbi em cima até cair.
  for (let i = 0; i < Math.ceil(30 / DT) && room.phase !== 'ended'; i += 1) {
    const dd: HordeDirector = priv(room).horde;
    if (dd) {
      recs.forEach((rec: any, idx: number) => {
        const z = dd.zombies[idx % Math.max(1, dd.zombies.length)];
        if (z && rec.alive) {
          z.x = rec.physics.x + 10;
          z.y = rec.physics.y;
        }
      });
    }
    room.update(DT);
  }
  assert.equal(room.phase, 'ended', 'wipe não encerrou');
  assert.equal(priv(room).hordeResult, 'wiped');
  const inbox = [...inboxes.values()][0]!;
  assert.ok(eventsOf(inbox, 'hordeEnd').length >= 1, 'sem hordeEnd');
});

test('snapshot carrega mode/horde/zombies a 20Hz', () => {
  const { room, inboxes } = hordeRoom('H7');
  startWave1(room);
  for (let i = 0; i < Math.ceil(3 / DT); i += 1) room.update(DT);
  for (let i = 0; i < 10; i += 1) room.update(DT);
  const snap = lastSnapshot([...inboxes.values()][0]!);
  assert.ok(snap);
  assert.equal(snap.mode, 'horde');
  assert.ok(snap.horde, 'sem bloco horde');
  assert.equal(snap.horde!.wave, 1);
  assert.ok(typeof snap.horde!.remaining === 'number' && snap.horde!.remaining > 0);
  assert.ok(typeof snap.horde!.reserves === 'number');
  assert.ok(Array.isArray(snap.zombies), 'sem zombies no snapshot');
  assert.ok(snap.zombies!.length > 0, 'zombies vazio com onda ativa');
  const z = snap.zombies![0]!;
  assert.ok(typeof z.id === 'number' && typeof z.x === 'number' && typeof z.health === 'number');
});

test('FFA sem regressão: sem horda, fogo amigo ON', () => {
  const room = new Room('FFA1');
  const inbox: ServerMessage[] = [];
  const a = room.addPlayer(captureClient(inbox), 'A')!;
  const b = room.addPlayer(captureClient(inbox), 'B')!;
  room.update();
  room.handleVoteMap(a.id, 'field');
  room.handleVoteMap(b.id, 'field');
  for (let i = 0; i < 60 * 11; i += 1) room.update();
  assert.equal(room.phase, 'playing');
  assert.equal(room.mode, 'ffa');
  assert.equal(priv(room).horde, null);
  const ra = playersOf(room).get(a.id);
  const rb = playersOf(room).get(b.id);
  ra.spawnProtect = 0;
  rb.spawnProtect = 0;
  ra.physics.x = 700; ra.physics.y = 800;
  rb.physics.x = 800; rb.physics.y = 800;
  const hpBefore = rb.health;
  const aim = Math.atan2(rb.physics.y - ra.physics.y, rb.physics.x - ra.physics.x);
  let seq = 1;
  for (let i = 0; i < 30; i += 1) {
    room.handleInput(ra.id, input(seq++, aim, { shoot: true }));
    room.update(DT);
  }
  assert.ok(rb.health < hpBefore, 'FFA perdeu o fogo amigo');
  const snap = lastSnapshot(inbox);
  assert.ok(snap);
  assert.equal(snap.zombies, undefined);
  assert.equal(snap.horde, undefined);
});
