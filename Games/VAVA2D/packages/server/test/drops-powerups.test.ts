// Drops e powerups — dedicado (spawn, pickup, duração de cada efeito).
// Caminho real (Room + ticks); cada teste força o estado relevante e declara
// o fixture. Sem o comportamento, falha; com ele, passa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DROP, POWERUP, TICK_DT, WEAPONS } from '@vava/shared';
import type { MapId, PlayerInput, ServerMessage } from '@vava/shared';
import { Room } from '../src/room.js';

const DT = TICK_DT;
const noop = { send(): void {} };

function playersOf(room: Room): Map<string, any> {
  return (room as unknown as { players: Map<string, any> }).players;
}

function priv(room: Room): any {
  return room as unknown as any;
}

function input(seq: number, aim = 0, over: Partial<PlayerInput> = {}): PlayerInput {
  return { seq, move: 0, aim, shoot: false, reload: false, dash: false, grenade: false, ...over };
}

function eventsOf(inbox: ServerMessage[], type: string): any[] {
  return inbox.filter((m) => m.t === 'event').map((m) => (m as any).e).filter((e) => e.type === type);
}

/** Sala real em playing (voto + beginMatch pelo caminho real). */
function playingRoom(code: string, names = ['A', 'B'], map: MapId = 'field') {
  const room = new Room(code);
  const inboxes = new Map<string, ServerMessage[]>();
  const ps = names.map((name) => {
    const inbox: ServerMessage[] = [];
    const p = room.addPlayer({ send(m: ServerMessage): void { inbox.push(m); } }, name)!;
    assert.ok(p, `${name} recusado`);
    inboxes.set(p.id, inbox);
    return p;
  });
  room.update(); // waiting: abre votação
  room.handleVoteMap(ps[0]!.id, map);
  for (let i = 1; i < ps.length; i += 1) room.handleVoteMap(ps[i]!.id, map);
  room.update(); // resolve: playing
  assert.equal(room.phase, 'playing');
  for (const p of ps) {
    p.spawnProtect = 0;
    p.physics.vx = 0;
    p.physics.vy = 0;
  }
  // Determinismo: powerups desligados; cada teste religa o que precisa.
  for (const spawn of priv(room).powerupSpawns) {
    spawn.active = false;
    spawn.respawnTimer = 9999;
  }
  return { room, ps, inboxes };
}

test('drops: aviso 5s antes (DROP.count pontos) e spawn no 20s', () => {
  const { room, inboxes } = playingRoom('D-SPAWN');
  assert.equal(DROP.count, 4);
  assert.equal(DROP.intervalSeconds, 20);
  assert.equal(DROP.warningSeconds, 5);
  priv(room).dropTimer = DROP.warningSeconds + 0.5;
  const inbox = [...inboxes.values()][0]!;
  const warningsBefore = eventsOf(inbox, 'dropWarning').length;
  for (let i = 0; i < Math.ceil(1 / DT); i += 1) room.update(DT);
  const warnings = eventsOf(inbox, 'dropWarning');
  assert.equal(warnings.length - warningsBefore, DROP.count, `aviso sem os ${DROP.count} pontos`);
  assert.equal(priv(room).drops.length, 0, 'drop nasceu antes do timer zerar');
  for (let i = 0; i < Math.ceil(DROP.warningSeconds / DT) + 5; i += 1) room.update(DT);
  assert.equal(priv(room).drops.length, DROP.count, `spawn sem os ${DROP.count} drops`);
  for (const drop of priv(room).drops) {
    assert.ok(['flamethrower', 'shotgun', 'minigun'].includes(drop.weapon), `drop com arma inválida (${drop.weapon})`);
    assert.ok(drop.remaining > 0 && drop.remaining <= DROP.lifetimeSeconds);
  }
  void noop;
});

test('drops: pickup aplica a arma com pente cheio e remove o drop', () => {
  const { room, ps, inboxes } = playingRoom('D-PICKUP');
  const a = playersOf(room).get(ps[0]!.id);
  priv(room).dropTimer = 0.05;
  for (let i = 0; i < 30; i += 1) room.update(DT);
  assert.ok(priv(room).drops.length > 0, 'sem drop p/ coletar');
  const drop = priv(room).drops[0];
  a.physics.x = drop.x; a.physics.y = drop.y;
  a.physics.vx = 0; a.physics.vy = 0;
  a.spawnProtect = 0;
  a.weapon = 'pistol'; a.ammo = 1;
  const before = priv(room).drops.length;
  room.update(DT);
  assert.equal(a.weapon, drop.weapon, 'pickup não trocou a arma');
  assert.equal(a.ammo, (WEAPONS as any)[drop.weapon].magSize, 'pickup sem pente cheio');
  assert.equal(priv(room).drops.length, before - 1, 'drop coletado não sumiu');
  const inbox = inboxes.get(a.id)!;
  assert.ok(
    eventsOf(inbox, 'dropPickup').some((e) => e.playerId === a.id && e.weapon === drop.weapon),
    'sem evento dropPickup',
  );
  void input;
});

test('drops: sem coleta expira em 30s (dropExpired)', () => {
  const { room, inboxes } = playingRoom('D-EXP', ['A', 'B'], 'city');
  priv(room).dropTimer = 0.05;
  for (let i = 0; i < 30; i += 1) room.update(DT);
  assert.ok(priv(room).drops.length > 0, 'sem drop p/ expirar');
  for (const drop of priv(room).drops) drop.remaining = 0.05;
  const expiredBefore = [...inboxes.values()].flatMap((inbox) => eventsOf(inbox, 'dropExpired')).length;
  for (let i = 0; i < 30; i += 1) room.update(DT);
  assert.equal(priv(room).drops.length, 0, 'drop expirado não sumiu');
  const expiredAfter = [...inboxes.values()].flatMap((inbox) => eventsOf(inbox, 'dropExpired')).length;
  assert.ok(expiredAfter > expiredBefore, 'sem evento dropExpired');
});

test('powerups: coleta aplica o efeito + respawn em 12s', () => {
  const { room, ps, inboxes } = playingRoom('P-PICKUP');
  const a = playersOf(room).get(ps[0]!.id);
  const r = priv(room);
  // Cada tipo pelo caminho real (coleta no update), com o efeito aplicado.
  const cases: { type: string; check: () => void; reset: () => void }[] = [
    { type: 'speed', check: () => assert.equal(a.speedBoost, 5), reset: () => { a.speedBoost = 0; } },
    {
      type: 'heal',
      check: () => assert.equal(a.health, 100),
      reset: () => { a.health = 100; },
    },
    { type: 'shield', check: () => assert.equal(a.invincible, 8), reset: () => { a.invincible = 0; } },
    { type: 'damage', check: () => assert.equal(a.damageBoost, 10), reset: () => { a.damageBoost = 0; } },
    {
      type: 'cooldown',
      check: () => { assert.equal(a.cooldownBoost, 10); assert.equal(a.infiniteAmmo, 10); },
      reset: () => { a.cooldownBoost = 0; a.infiniteAmmo = 0; },
    },
    { type: 'grenade', check: () => assert.equal(a.grenadeBoost, 5), reset: () => { a.grenadeBoost = 0; } },
    {
      type: 'giant',
      check: () => { assert.equal(a.giant, 15); assert.equal(a.scale, 3); assert.equal(a.health, 500); },
      reset: () => { a.giant = 0; a.scale = 1; a.health = 100; },
    },
    { type: 'lifesteal', check: () => assert.equal(a.lifesteal, 15), reset: () => { a.lifesteal = 0; } },
  ];
  for (const c of cases) {
    c.reset();
    if (c.type === 'heal') a.health = 40; // cura precisa de alvo ferido
    r.powerupSpawns[0].active = true;
    r.powerupSpawns[0].type = c.type;
    r.powerupSpawns[0].x = a.physics.x;
    r.powerupSpawns[0].y = a.physics.y;
    a.spawnProtect = 0;
    room.update(DT);
    c.check();
    assert.equal(r.powerupSpawns[0].active, false, `${c.type}: spawn não desativou na coleta`);
    assert.ok(
      Math.abs(r.powerupSpawns[0].respawnTimer - POWERUP.respawnSeconds) < 0.1,
      `${c.type}: respawn != ${POWERUP.respawnSeconds}s`,
    );
    const inbox = inboxes.get(a.id)!;
    assert.ok(
      eventsOf(inbox, 'powerupPickup').some((e) => e.playerId === a.id && e.powerup === c.type),
      `${c.type}: sem evento powerupPickup`,
    );
  }
  void ps;
});

test('powerups: duelo ativa countdown com oponente (sem sequestro de origem)', () => {
  const { room, ps } = playingRoom('P-DUEL', ['A', 'B', 'C']);
  const a = playersOf(room).get(ps[0]!.id);
  const r = priv(room);
  r.powerupSpawns[0].active = true;
  r.powerupSpawns[0].type = 'duel';
  r.powerupSpawns[0].x = a.physics.x;
  r.powerupSpawns[0].y = a.physics.y;
  a.spawnProtect = 0;
  room.update(DT);
  assert.equal(r.pendingDuels.length, 1, 'powerup de duelo não abriu countdown');
  const pend = r.pendingDuels[0];
  assert.equal(pend.a, a.id, 'duelo sem iniciador correto');
  assert.ok(pend.b && pend.b !== a.id, 'duelo sem oponente sorteado');
  assert.ok(a.duelOrigin && playersOf(room).get(pend.b).duelOrigin, 'duelo sem origem salva (volta)');
});

test('powerups: respawn automático após 12s com tipo sorteado', () => {
  const { room, ps } = playingRoom('P-RESPAWN');
  const a = playersOf(room).get(ps[0]!.id);
  const r = priv(room);
  r.powerupSpawns[0].active = true;
  r.powerupSpawns[0].type = 'speed';
  r.powerupSpawns[0].x = a.physics.x;
  r.powerupSpawns[0].y = a.physics.y;
  a.spawnProtect = 0;
  room.update(DT);
  assert.equal(r.powerupSpawns[0].active, false, 'coleta não desativou');
  // Afasta o jogador: parado em cima, ele recoletaria no mesmo tick do respawn.
  a.physics.x += 500;
  a.physics.y += 500;
  for (let i = 0; i < Math.ceil(POWERUP.respawnSeconds / DT) + 5; i += 1) room.update(DT);
  assert.equal(r.powerupSpawns[0].active, true, `sem respawn após ${POWERUP.respawnSeconds}s`);
  assert.ok(typeof r.powerupSpawns[0].type === 'string', 'respawn sem tipo sorteado');
  void ps;
});
