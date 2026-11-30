// FASE 4 Horda — perf 8j/70 zumbis (sim 60Hz + snapshot 20Hz).
// Mede (e registra no log) tamanho do snapshot JSON, tempo do tick de
// simulação e tempo de buildSnapshot. Culling por interesse SÓ se a medição
// provar necessidade: o assert de tamanho é o teto real (WS_MAX_PAYLOAD).
import test from 'node:test';
import assert from 'node:assert/strict';
import { TICK_DT, WS_MAX_PAYLOAD, obstaclesFor } from '@vava/shared';
import type { ServerMessage } from '@vava/shared';
import { Room } from '../src/room.js';
import { activeCapFor } from '../src/horde.js';

const DT = TICK_DT;

function captureClient(inbox: ServerMessage[]): { send(message: ServerMessage): void } {
  return { send(message: ServerMessage): void { inbox.push(message); } };
}

function priv(room: Room): any {
  return room as unknown as any;
}

test('F4 perf: sim 60Hz + snapshot 20Hz com 8j e ~70 zumbis (sem culling)', () => {
  const room = new Room('PERF');
  const inboxes: ServerMessage[][] = [];
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const ps = names.map((name) => {
    const inbox: ServerMessage[] = [];
    inboxes.push(inbox);
    const p = room.addPlayer(captureClient(inbox), name)!;
    assert.ok(p, `${name} recusado`);
    return p;
  });
  room.update(); // waiting: abre votação
  for (const p of ps) {
    room.handleVoteMode(p.id, 'horde');
    room.handleVoteMap(p.id, 'field');
  }
  room.update(); // resolve: playing + preparing
  assert.equal(room.mode, 'horde');
  // Pula o preparing.
  for (let i = 0; i < Math.ceil(6 / DT) && priv(room).hordeState !== 'active'; i += 1) {
    room.update(DT);
  }
  assert.equal(priv(room).hordeState, 'active');
  // Enche o diretor até o cap (O20/8j = 70) com passos largos; depois mede
  // em DT real. Alvos = posições reais dos 8 jogadores.
  const director = priv(room).horde;
  const obstacles = obstaclesFor('field');
  const targetsOf = (): { x: number; y: number; alive: boolean }[] =>
    [...priv(room).players.values()].map((p: any) => ({
      x: p.physics.x,
      y: p.physics.y,
      alive: p.alive,
    }));
  director.startWave(20, 8);
  assert.equal(activeCapFor(20, 8), 70);
  for (let i = 0; i < 500 && director.zombies.length < 70; i += 1) {
    director.update(0.5, targetsOf(), obstacles);
  }
  assert.ok(
    director.zombies.length >= 65,
    `não encheu: ${director.zombies.length} zumbis`,
  );

  // Sim 60Hz: 600 ticks reais com 8j + ~70 zumbis.
  const simSamples: number[] = [];
  for (let i = 0; i < 600; i += 1) {
    const t0 = performance.now();
    room.update(DT);
    simSamples.push(performance.now() - t0);
  }
  simSamples.sort((a, b) => a - b);
  const simAvg = simSamples.reduce((a, b) => a + b, 0) / simSamples.length;
  const simP99 = simSamples[Math.floor(simSamples.length * 0.99)] ?? -1;

  // Snapshot 20Hz: build + JSON para 1 jogador (pior caso vale p/ todos).
  const viewer = [...priv(room).players.values()][0];
  const snapSamples: number[] = [];
  let snap: any = null;
  for (let i = 0; i < 20; i += 1) {
    const t0 = performance.now();
    snap = priv(room).buildSnapshot(viewer);
    snapSamples.push(performance.now() - t0);
  }
  const snapAvg = snapSamples.reduce((a, b) => a + b, 0) / snapSamples.length;
  const bytes = Buffer.byteLength(JSON.stringify(snap));
  const zombieCount = Array.isArray(snap.zombies) ? snap.zombies.length : -1;

  console.log(
    `[horde-perf] zombies=${zombieCount} snapshot=${bytes}B ` +
      `simAvg=${simAvg.toFixed(3)}ms simP99=${simP99.toFixed(3)}ms ` +
      `buildSnapAvg=${snapAvg.toFixed(3)}ms`,
  );

  // Teto real: tem que caber num frame WS (16KB). Sem culling enquanto couber.
  assert.ok(bytes < WS_MAX_PAYLOAD, `snapshot ${bytes}B >= WS_MAX_PAYLOAD ${WS_MAX_PAYLOAD}B: culling necessário`);
  // 60Hz = 16,6ms por tick; folga generosa p/ máquina lenta (média < 10ms).
  assert.ok(simAvg < 10, `sim tick médio ${simAvg.toFixed(2)}ms >= 10ms`);
  // 20Hz = 50ms por snapshot; build tem que ser fração disso.
  assert.ok(snapAvg < 10, `buildSnapshot médio ${snapAvg.toFixed(2)}ms >= 10ms`);
});
