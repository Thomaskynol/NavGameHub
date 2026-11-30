// Horda — lacunas (auditoria 2026-11-30): comportamentos do Docs/MODO_HORDA.txt
// sem teste dedicado. RED-first: cada teste foi visto falhar com a mutação
// pareada (código quebrado), depois passar com o código intacto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HORDE, TICK_DT } from '@vava/shared';
import type { MapId, PlayerInput, ServerMessage } from '@vava/shared';
import { Room } from '../src/room.js';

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
  room.update();
  for (const p of ps) {
    room.handleVoteMode(p.id, 'horde');
    room.handleVoteMap(p.id, map);
  }
  room.update();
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

function startWave1(room: Room): void {
  for (let i = 0; i < Math.ceil(6 / DT); i += 1) {
    room.update(DT);
    if (priv(room).hordeState === 'active') break;
  }
  assert.equal(priv(room).hordeState, 'active', 'onda 1 não ativou');
}

test('horda: powerup de duelo nunca nasce (sorteio vira heal)', () => {
  const { room } = hordeRoom('G-DUEL');
  startWave1(room);
  const r = priv(room);
  for (const spawn of r.powerupSpawns) {
    assert.notEqual(spawn.type, 'duel', `spawn inicial com duelo em ${spawn.x},${spawn.y}`);
  }
  // Sorteio direto 200x: sem o mapeamento horda, ~7% dos sorteios dão duelo.
  for (let i = 0; i < 200; i += 1) {
    assert.notEqual(r.rollPowerupType(), 'duel', `sorteio ${i} deu duelo na horda`);
  }
  // Ciclo real de drop (20s): o respawn também passa pelo sorteio.
  for (let i = 0; i < Math.ceil(25 / DT); i += 1) room.update(DT);
  for (const spawn of r.powerupSpawns) {
    assert.notEqual(spawn.type, 'duel', 'respawn trouxe duelo na horda');
  }
});

test('horda: reforço entra no meio da onda com proteção, sem quebrar a onda', () => {
  const { room, ps } = hordeRoom('G-JOIN', ['A', 'B']);
  startWave1(room);
  const waveBefore = priv(room).hordeWave;
  assert.ok(waveBefore >= 1);
  const inbox: ServerMessage[] = [];
  const late = room.addPlayer(captureClient(inbox), 'C');
  assert.ok(late, 'reforço recusado no meio da onda');
  const rec = playersOf(room).get(late.id);
  assert.equal(rec.alive, true, 'reforço nasceu morto');
  assert.ok(rec.spawnProtect > 0, 'reforço sem proteção de spawn');
  assert.equal(priv(room).hordeWave, waveBefore, 'reforço reiniciou a onda');
  assert.equal(priv(room).hordeState, 'active', 'reforço pausou a onda');
  assert.equal(room.phase, 'playing');
  for (let i = 0; i < 30; i += 1) room.update(DT);
  assert.equal(room.phase, 'playing', 'reforço derrubou a partida');
  assert.ok(playersOf(room).get(late.id).alive, 'reforço morreu sozinho');
});

test('horda: cair a 1 não volta a waiting; último a sair = ended abandonado', () => {
  const { room, ps, inboxes } = hordeRoom('G-LEAVE', ['A', 'B']);
  startWave1(room);
  room.removePlayer(ps[0]!.id);
  assert.equal(priv(room).players.size, 1);
  assert.equal(room.phase, 'playing', 'caiu a 1 e voltou a waiting (Hub trava)');
  assert.notEqual(room.phase, 'waiting');
  const inbox = [...inboxes.values()][1]!;
  room.removePlayer(ps[1]!.id);
  assert.equal(room.phase, 'ended', 'sala vazia não foi a ended');
  assert.equal(priv(room).hordeResult, 'abandoned', 'saída total não marcou abandono');
  // Tela de resultado como no FFA (8s) para o Hub devolver o grupo.
  assert.equal(room.timeLeft, 8, 'sem tela de resultado de 8s no abandono');
  void inbox;
});

test('horda: caído sem reserva vota carta e volta com ela no fim da onda', () => {
  const { room, ps } = hordeRoom('G-DOWN', ['A', 'B']);
  startWave1(room);
  priv(room).hordeReserves = 0;
  const victim = playersOf(room).get(ps[0]!.id);
  victim.spawnProtect = 0;
  victim.invincible = 0;
  playersOf(room).get(ps[1]!.id).invincible = 99999;
  const d = priv(room).horde;
  for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
  d.zombies[0]!.x = victim.physics.x + 10;
  d.zombies[0]!.y = victim.physics.y;
  for (let i = 0; i < Math.ceil(15 / DT) && victim.alive; i += 1) room.update(DT);
  assert.equal(victim.alive, false, 'zumbi não matou');
  playersOf(room).get(ps[1]!.id).invincible = 0;
  // Limpa a onda pelo caminho real: abre a escolha com o caído dentro.
  for (let i = 0; i < 60 * 120 && priv(room).hordeState === 'active'; i += 1) {
    const dd = priv(room).horde;
    for (const z of [...dd.zombies]) dd.damageZombie(z.id, 99999);
    room.update(DT);
  }
  assert.equal(room.phase, 'cardSelection', 'fim da onda não abriu cartas');
  const downed = playersOf(room).get(ps[0]!.id);
  assert.equal(downed.alive, true, 'caído não voltou no fim da onda');
  assert.equal(downed.pendingCardOptions.length, 3, 'caído sem 3 opções');
  room.handleChooseCard(downed.id, downed.pendingCardOptions[0]);
  const buddy = playersOf(room).get(ps[1]!.id);
  room.handleChooseCard(buddy.id, buddy.pendingCardOptions[0]);
  assert.equal(room.phase, 'playing', 'fim antecipado travou com voto do caído');
  assert.equal(downed.cards.length, 1, 'caído voltou sem carta');
  assert.equal(buddy.cards.length, 1, 'vivo voltou sem carta');
});

test('horda: granada e chama ferem zumbis, nunca aliados', () => {
  const { room, ps } = hordeRoom('G-FFX', ['A', 'B']);
  startWave1(room);
  const a = playersOf(room).get(ps[0]!.id);
  const b = playersOf(room).get(ps[1]!.id);
  const d = priv(room).horde;
  for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
  assert.ok(d.zombies.length > 0);
  // Arena aberta: A atira, B dentro do raio/cone, zumbi na frente.
  a.physics.x = 1200; a.physics.y = 1200; a.physics.vx = 0; a.physics.vy = 0;
  b.physics.x = 1200; b.physics.y = 1240; b.physics.vx = 0; b.physics.vy = 0;
  a.spawnProtect = 0; b.spawnProtect = 0; a.invincible = 0; b.invincible = 0;
  // Granada voa o tempo de vida cheio e explode no fim (~620px a leste);
  // zumbi parado no ponto de explosão, B a ~85px (dentro dos 185).
  const zb = d.zombies[0]!;
  zb.speed = 0;
  zb.x = 1750; zb.y = 1200;
  b.physics.x = 1788; b.physics.y = 1260; b.physics.vx = 0; b.physics.vy = 0;
  const zbHp = zb.hp;
  a.grenadeCooldown = 0;
  let seq = (a.lastReceivedSeq ?? 0) + 1;
  room.handleInput(a.id, input(seq++, 0, { grenade: true }));
  for (let i = 0; i < 10 && priv(room).grenades.length === 0; i += 1) room.update(DT);
  assert.equal(priv(room).grenades.length, 1, 'granada não lançada');
  for (let i = 0; i < 200 && priv(room).grenades.length > 0; i += 1) room.update(DT);
  for (let i = 0; i < 30; i += 1) room.update(DT);
  assert.equal(priv(room).grenades.length, 0, 'granada não explodiu');
  assert.equal(b.health, 100, `granada feriu aliado na horda: B com ${b.health}`);
  const hurtNade = zb.hp < zbHp || !d.zombies.includes(zb);
  assert.ok(hurtNade, 'granada não feriu o zumbi');
  // Chama no cone (leste): B a ~283px/0.29rad (dentro do cone), zumbi a ~150px.
  const zb2 = d.zombies.find((z: any) => z.hp > 0) ?? d.zombies[0];
  assert.ok(zb2, 'sem zumbi p/ a chama');
  zb2.x = 1350; zb2.y = 1200;
  const zb2Hp = zb2.hp;
  b.physics.x = 1500; b.physics.y = 1280; b.physics.vx = 0; b.physics.vy = 0;
  a.physics.x = 1200; a.physics.y = 1200; a.physics.vx = 0; a.physics.vy = 0;
  a.weapon = 'flamethrower'; a.ammo = 60; a.reloading = 0; a.flameTick = 0;
  const bHp = b.health;
  const aim = Math.atan2(1200 - a.physics.y, 1350 - a.physics.x);
  seq = (a.lastReceivedSeq ?? 0) + 1;
  for (let i = 0; i < 60; i += 1) {
    room.handleInput(a.id, input(seq++, aim, { shoot: true }));
    room.update(DT);
  }
  assert.equal(b.health, bHp, `chama feriu aliado na horda: B ${bHp} -> ${b.health}`);
  const hurtFlame = zb2.hp < zb2Hp || !d.zombies.includes(zb2);
  assert.ok(hurtFlame, 'chama não feriu o zumbi');
  void HORDE;
});

test('horda: deathGrenade — morte gera granada póstuma do próprio jogador (raio +30%)', () => {
  const { room, ps } = hordeRoom('G-DEATH');
  startWave1(room);
  const victim = playersOf(room).get(ps[0]!.id);
  // Carta póstuma é a da vítima (na Horda não há assassino jogador).
  victim.cards = ['deathGrenade'];
  victim.physics.x = 500; victim.physics.y = 800;
  victim.physics.vx = 0; victim.physics.vy = 0;
  victim.spawnProtect = 0;
  victim.invincible = 0;
  // B é figurante invencível, longe: não vira wipe nem interfere.
  const buddy = playersOf(room).get(ps[1]!.id);
  buddy.invincible = 99999;
  buddy.physics.x = 2000; buddy.physics.y = 200;
  const d = priv(room).horde;
  for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
  assert.ok(d.zombies.length > 0, 'sem zumbi p/ matar');
  // Assassino em cima da vítima; testemunha parada a 210px (>185 do raio
  // base, <240 do raio +30%): só leva dano se o bônus existir.
  const killer = d.zombies[0]!;
  killer.x = victim.physics.x + 10;
  killer.y = victim.physics.y;
  const witness = d.zombies[1] ?? d.zombies[0]!;
  const wRef = d.zombies[1] ?? null;
  if (wRef) {
    wRef.speed = 0;
    wRef.x = victim.physics.x + 210;
    wRef.y = victim.physics.y;
  }
  const witnessHp = wRef ? wRef.hp : -1;
  const witnessId = wRef ? wRef.id : -1;
  for (let i = 0; i < Math.ceil(15 / DT) && victim.alive; i += 1) room.update(DT);
  assert.equal(victim.alive, false, 'zumbi não matou a vítima');
  assert.equal(priv(room).grenades.length, 1, 'deathGrenade na Horda: sem granada póstuma');
  const nade = priv(room).grenades[0];
  assert.equal(nade.owner, victim.id, 'granada póstuma sem dono = vítima');
  assert.ok(
    Math.abs(nade.explosionRadius - 185 * 1.3) < 0.01,
    `raio sem +30%: ${nade.explosionRadius}`,
  );
  for (let i = 0; i < Math.ceil(3 / DT); i += 1) room.update(DT);
  assert.equal(priv(room).grenades.length, 0, 'granada póstuma não explodiu');
  if (wRef) {
    const after = d.zombies.find((z: any) => z.id === witnessId);
    const hurt = !after || after.hp < witnessHp;
    assert.ok(hurt, 'granada póstuma não feriu a testemunha a 210px (raio +30% sem efeito)');
  }
  void killer;
  void witness;
});
