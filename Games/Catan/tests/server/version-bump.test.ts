// Item 11 (borda servidor): cada comando aceito avança exatamente +1,
// erro do motor não avança, e STALE continua funcional.
// Vale antes e depois da remoção do bump duplicado no motor (trava de regressão).
import { afterEach, describe, expect, it } from 'vitest';
import { cmd, createRoom, hook, joinRoom, lobby, nextViewMatching, startHarness, type Harness } from './harness';
import * as realEngine from '../../src/engine';
import type { GameState } from '../../src/shared/types';

const engine = realEngine as unknown as Parameters<typeof startHarness>[0] extends { engine?: infer E } ? E : never;

describe('item 11 — versão +1 por comando (servidor)', () => {
  let h: Harness | null = null;
  afterEach(async () => {
    if (h) await h.close();
    h = null;
  });

  it('setup avança 0 -> 1 -> 2; STALE com base antiga segue rejeitado com a versão atual', async () => {
    h = await startHarness({ hooks: true, engine: engine as never });
    const host = await createRoom(h, 'Ana');
    const code = host.session.roomCode;
    const j1 = await joinRoom(h, code, 'Bia');
    const j2 = await joinRoom(h, code, 'Caio');
    const byId: Record<string, typeof host.socket> = {
      [host.session.playerId]: host.socket,
      [j1.session.playerId]: j1.socket,
      [j2.session.playerId]: j2.socket,
    };
    for (const s of [host.socket, j1.socket, j2.socket]) {
      expect((await lobby(s, { type: 'set_ready', ready: true })).ok).toBe(true);
    }
    expect((await hook(host.socket, { type: 'seed_rng', seed: 'v11-server' })).ok).toBe(true);
    const setupP = nextViewMatching(host.socket, (v) => v.phase === 'setup_settlement');
    expect((await lobby(host.socket, { type: 'start_game', boardSeed: 'v11-board' })).ok).toBe(true);
    const started = await setupP;
    expect(started.version).toBe(0);

    const load = (): GameState => {
      const room = (h as Harness).app.ctx.store.rooms.get(code);
      if (!room?.state) throw new Error('sem estado');
      return room.state as GameState;
    };
    // 1º comando: assentamento do ator -> versão 1 (nem 0, nem 2).
    const st0 = load();
    const actor0 = st0.setup.queue[st0.setup.pos];
    const hints0 = realEngine.legalBuildTargets(st0, actor0);
    const r1 = await cmd(byId[actor0], { type: 'setup_settlement', vertexId: hints0.setupVertices[0] }, { baseVersion: 0 });
    expect(r1.ok, JSON.stringify((r1 as { error?: unknown }).error)).toBe(true);
    if (r1.ok) expect(r1.version).toBe(1);
    expect(load().version).toBe(1);

    // 2º comando: estrada adjacente -> versão 2.
    const st1 = load();
    const actor1 = st1.setup.queue[st1.setup.pos];
    const hints1 = realEngine.legalBuildTargets(st1, actor1);
    const r2 = await cmd(byId[actor1], { type: 'setup_road', edgeId: hints1.setupEdges[0] }, { baseVersion: 1 });
    expect(r2.ok, JSON.stringify((r2 as { error?: unknown }).error)).toBe(true);
    if (r2.ok) expect(r2.version).toBe(2);

    // STALE funcional: base antiga rejeita e devolve a versão atual.
    const stale = await cmd(byId[actor1], { type: 'end_turn' }, { baseVersion: 1 });
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('STALE_VERSION');
      expect(stale.version).toBe(2);
    }
  });
});
