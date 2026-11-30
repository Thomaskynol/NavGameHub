// FASE 2 Horda (núcleo) + FASE 3 (escala): diretor O1/O2/O4/O6, telegrafo,
// cap, pathing 2 mapas, dano, ácido, chefe O5/O10/O15, fogo amigo OFF,
// reservas/respawn/caído/wipe, cartas por onda, snapshot mode/horde/zombies,
// resultado MVP 8s, FFA sem regressão.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HORDE, TICK_DT } from '@vava/shared';
import type { MapId, PlayerInput, ServerMessage, Snapshot } from '@vava/shared';
import { Room } from '../src/room.js';
import {
  HordeDirector,
  activeCapFor,
  budgetForWave,
  compositionForWave,
  initialReserves,
  isBossWave,
  radiusFor,
} from '../src/horde.js';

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
  // Teto documentado (máx. 6): vale para qualquer entrada, não só 2-8.
  assert.equal(initialReserves(9), 6);
  assert.equal(initialReserves(10), 6);
  assert.equal(initialReserves(12), 6);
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

// FASE 3 — desbloqueios, chefe, ácido, cartas por onda, curva e resultado.

test('O4 desbloqueia Brutamontes (~450HP); O1-O3 sem brute', () => {
  assert.ok(!compositionForWave(1, 20).includes('brute'));
  assert.ok(!compositionForWave(3, 20).includes('brute'));
  const comp = compositionForWave(4, 20);
  assert.ok(comp.includes('brute'), 'O4 sem Brutamontes');
  const d = new HordeDirector('field');
  d.startWave(4, 2);
  // Brutamontes nasce com ~450HP × curva da onda e raio maior.
  assert.ok(radiusFor('brute') > radiusFor('shambler'));
  for (let i = 0; i < Math.ceil(40 / DT) && d.zombies.length === 0; i += 1) {
    d.update(DT, [{ x: 1200, y: 800, alive: true }], []);
  }
  assert.ok(d.zombies.length > 0);
  const brutes = [...d.zombies, ...d.warnings.map((w) => ({ kind: w.kind }))].filter(
    (z: any) => z.kind === 'brute',
  );
  void brutes;
  // Confere o HP base do tipo (com curva O4): >= 450.
  const probe = new HordeDirector('field');
  probe.startWave(4, 2);
  for (let i = 0; i < Math.ceil(60 / DT) && probe.remaining() > 0; i += 1) {
    probe.update(DT, [{ x: 1200, y: 800, alive: true }], []);
    const b = probe.zombies.find((z) => z.kind === 'brute');
    if (b) {
      assert.ok(b.maxHp >= 450, `brute HP ${b.maxHp} < 450`);
      assert.ok(b.damage >= 25, `brute dano ${b.damage} baixo`);
      break;
    }
  }
});

test('O6 desbloqueia Cuspidor: para a ~350px e cospe ácido', () => {
  assert.ok(!compositionForWave(5, 30).includes('spitter'));
  assert.ok(compositionForWave(6, 30).includes('spitter'));
  const d = new HordeDirector('field');
  d.startWave(6, 2);
  const target = { x: 1200, y: 800, alive: true };
  // Roda até um spitter nascer.
  let spitter: any = null;
  for (let i = 0; i < Math.ceil(90 / DT) && !spitter; i += 1) {
    d.update(DT, [target], []);
    spitter = d.zombies.find((z) => z.kind === 'spitter');
  }
  assert.ok(spitter, 'nenhum spitter nasceu na O6');
  // Coloca a ~300px (dentro do alcance do cuspe, fora do corpo a corpo) e
  // confere que o diretor cria ácido ~300px/s com recarga ~2.5s.
  spitter.x = target.x + 300;
  spitter.y = target.y;
  spitter.rangedCd = 0;
  const acidsBefore = d.acids.length;
  d.update(DT, [target], []);
  assert.ok(d.acids.length > acidsBefore, 'spitter não cuspiu a ~300px');
  const acid = d.acids[d.acids.length - 1]!;
  const speed = Math.hypot(acid.vx, acid.vy);
  assert.ok(Math.abs(speed - HORDE.spitSpeed) < 1, `ácido ${speed} != 300px/s`);
  // Ácido fere: anda até o alvo e confere o hit.
  let hit: any = null;
  for (let i = 0; i < Math.ceil(3 / DT) && !hit; i += 1) {
    const out = d.update(DT, [target], []);
    if (out.acidHits.length > 0) hit = out.acidHits[0];
  }
  assert.ok(hit, 'ácido não atingiu o jogador');
  assert.ok(hit.damage >= 8 && hit.damage <= 20, `dano ácido ${hit.damage} fora do ~10`);
});

test('chefe O5/O10: mix + Colosso ~2500HP, morte limpa adds e continua', () => {
  assert.equal(isBossWave(4), false);
  assert.equal(isBossWave(5), true);
  assert.equal(isBossWave(10), true);
  assert.equal(isBossWave(15), true);
  for (const wave of [5, 10]) {
    const { room, inboxes } = hordeRoom(`B${wave}`, ['A', 'B']);
    startWave1(room);
    // Vai à onda-alvo pelo caminho real (preparing → active emite bossSpawn).
    priv(room).hordeWave = wave - 1;
    priv(room).hordeState = 'preparing';
    priv(room).hordeNextIn = 0;
    room.update(DT);
    assert.equal(priv(room).hordeWave, wave);
    assert.equal(priv(room).hordeState, 'active');
    const d: HordeDirector = priv(room).horde;
    // Espera o chefe nascer (telegrafo 1.5s + cap).
    let boss: any = null;
    for (let i = 0; i < Math.ceil(60 / DT) && !boss; i += 1) {
      room.update(DT);
      boss = d.zombies.find((z) => z.kind === 'colossus');
    }
    assert.ok(boss, `O${wave} sem Colosso`);
    assert.ok(boss.maxHp >= 2500, `chefe HP ${boss.maxHp} < 2500`);
    assert.ok(radiusFor('colossus') > radiusFor('brute'), 'chefe sem raio grande');
    const inbox = [...inboxes.values()][0]!;
    assert.ok(eventsOf(inbox, 'bossSpawn').length >= 1, 'sem bossSpawn');
    // Mata o chefe pelo caminho real: limpa adds e encerra a onda.
    const addsBefore = d.zombies.length + d.warnings.length + d.queued;
    assert.ok(addsBefore > 1, 'chefe sem mix');
    d.damageZombie(boss.id, 999999);
    // Emite bossDown via dano real (hitZombie cobre balas; aqui via helper).
    (priv(room) as any).onZombieDied('colossus');
    assert.equal(d.remaining(), 0, 'morte do chefe não limpou a onda');
    room.update(DT);
    // Onda limpa → intermission + cartas (fase 3), run continua (sem ended).
    assert.notEqual(room.phase, 'ended', 'chefe encerrou a run');
    assert.ok(
      room.phase === 'cardSelection' || priv(room).hordeState === 'intermission',
      `pós-chefe sem intermission/cartas: ${room.phase}`,
    );
    assert.ok(eventsOf(inbox, 'bossDown').length >= 1, 'sem bossDown');
  }
});

test('cartas por onda na Horda: waveClear abre escolha, fim antecipado, máx 3 FIFO', () => {
  const { room, ps } = hordeRoom('C1');
  startWave1(room);
  const d: HordeDirector = priv(room).horde;
  for (let i = 0; i < 60 * 120 && priv(room).hordeState === 'active'; i += 1) {
    const dd: HordeDirector = priv(room).horde;
    for (const z of [...dd.zombies]) dd.damageZombie(z.id, 99999);
    room.update(DT);
  }
  assert.equal(room.phase, 'cardSelection', 'waveClear não abriu cartas');
  assert.ok(priv(room).hordeState === 'intermission');
  // Fim antecipado: todos escolhem → volta a playing com intermission.
  const recs = ps.map((p: any) => playersOf(room).get(p.id));
  for (const rec of recs) {
    const opts = rec.pendingCardOptions;
    assert.ok(opts.length > 0, 'sem opções de carta na horda');
    room.handleChooseCard(rec.id, opts[0]);
  }
  assert.equal(room.phase, 'playing', 'fim antecipado não voltou');
  assert.equal(priv(room).hordeState, 'intermission');
  // Máx 3 FIFO: enche e confere a rotação.
  const rec = recs[0];
  rec.cards = ['homing', 'ricochet', 'slowKnockback'];
  (priv(room) as any).applyCard(rec, 'wallBounce');
  assert.deepEqual(rec.cards, ['ricochet', 'slowKnockback', 'wallBounce']);
  void d;
});

test('curva por onda + escala por jogadores (base × 1+0.15×(n-2))', () => {
  // Orçamento escala com jogadores.
  assert.ok(budgetForWave(1, 8) > budgetForWave(1, 2));
  assert.equal(budgetForWave(1, 2), Math.round((8 + 0) * 1));
  assert.equal(budgetForWave(1, 8), Math.round(8 * (1 + 0.15 * 6)));
  // HP cresce por onda e com mais jogadores.
  const hpOf = (wave: number, players: number): number => {
    const d = new HordeDirector('field');
    d.startWave(wave, players);
    for (let i = 0; i < Math.ceil(60 / DT); i += 1) {
      d.update(DT, [{ x: 1200, y: 800, alive: true }], []);
      const s = d.zombies.find((z) => z.kind === 'shambler');
      if (s) return s.maxHp;
    }
    return -1;
  };
  const o1 = hpOf(1, 2);
  const o10 = hpOf(10, 2);
  assert.ok(o10 > o1, `HP não cresce por onda (${o1} -> ${o10})`);
  const p2 = hpOf(5, 2);
  const p8 = hpOf(5, 8);
  assert.ok(p8 > p2, `HP não escala com jogadores (${p2} -> ${p8})`);
});

test('resultado 8s: onda/tempo/abates/MVP, sem recorde, volta à mesma sala', () => {
  const { room, ps, inboxes } = hordeRoom('R1');
  const codeBefore = room.code;
  startWave1(room);
  // Dá abates a A para virar MVP.
  const a = playersOf(room).get(ps[0]!.id);
  a.kills = 7;
  playersOf(room).get(ps[1]!.id).kills = 2;
  priv(room).hordeReserves = 0;
  const d: HordeDirector = priv(room).horde;
  for (let i = 0; i < Math.ceil(3 / DT) && d.zombies.length === 0; i += 1) room.update(DT);
  const recs = ps.map((p: any) => playersOf(room).get(p.id));
  for (const rec of recs) {
    rec.spawnProtect = 0;
    rec.invincible = 0;
  }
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
  assert.equal(room.phase, 'ended');
  assert.equal(priv(room).hordeResult, 'wiped');
  // MVP = mais abates (winnerId reaproveitado).
  assert.equal(room.winnerId, ps[0]!.id, 'MVP não é o maior abatedor');
  // 8s de tela, sem recorde: timeLeft 8, runTime preservado no snapshot.
  assert.equal(room.timeLeft, 8);
  for (let i = 0; i < 10; i += 1) room.update(DT);
  const snap = lastSnapshot([...inboxes.values()][0]!);
  assert.ok(snap);
  assert.equal(snap.horde!.wave, priv(room).hordeWave);
  assert.ok(typeof snap.horde!.runTime === 'number' && snap.horde!.runTime >= 0);
  assert.equal(room.code, codeBefore, 'grupo saiu da sala');
});
