// Contra-oferta atômica via protocolo (socket real + motor real, sem fake):
// falha total não muta offers/recursos/versão; sucesso troca 1-por-1
// (remove a antiga, adiciona a nova em direção contrária, sem mover recursos).
import { afterEach, describe, expect, it } from 'vitest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { cmd, createRoom, hook, joinRoom, lobby, nextViewMatching, startHarness, type Harness } from './harness';
import * as realEngine from '../../src/engine';
import type { GameState } from '../../src/shared/types';

const engine = realEngine as unknown as Parameters<typeof startHarness>[0] extends { engine?: infer E } ? E : never;

function loadState(h: Harness, code: string): GameState {
  const room = h.app.ctx.store.rooms.get(code);
  if (!room?.state) throw new Error('estado do jogo não carregado');
  return room.state as GameState;
}

async function setupStep(h: Harness, sockets: Record<string, ClientSocket>, code: string, versionRef: { v: number }): Promise<void> {
  const state = loadState(h, code);
  const actor = state.setup.queue[state.setup.pos];
  const hints = realEngine.legalBuildTargets(state, actor);
  const sock = sockets[actor];
  if (state.phase === 'setup_settlement') {
    const res = await cmd(sock, { type: 'setup_settlement', vertexId: hints.setupVertices[0] }, { baseVersion: versionRef.v });
    expect(res.ok, `setup_settlement falhou: ${JSON.stringify((res as { error?: unknown }).error)}`).toBe(true);
  } else {
    const res = await cmd(sock, { type: 'setup_road', edgeId: hints.setupEdges[0] }, { baseVersion: versionRef.v });
    expect(res.ok, `setup_road falhou: ${JSON.stringify((res as { error?: unknown }).error)}`).toBe(true);
  }
  versionRef.v += 1;
}

describe('contra-oferta atômica via protocolo', () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it('falha não muta offers/recursos/versão; sucesso troca 1-por-1 sem mover recursos', async () => {
    const h = await startHarness({ hooks: true, engine: engine as never });
    cleanups.push(() => h.close({ keepDb: true }));

    const host = await createRoom(h, 'Ana');
    const code = host.session.roomCode;
    const sockets: Record<string, ClientSocket> = { [host.session.playerId]: host.socket };
    const ids: string[] = [host.session.playerId];
    for (const name of ['Bia', 'Caio']) {
      const j = await joinRoom(h, code, name);
      sockets[j.session.playerId] = j.socket;
      ids.push(j.session.playerId);
    }
    for (const pid of ids) expect((await lobby(sockets[pid], { type: 'set_ready', ready: true })).ok).toBe(true);
    expect((await hook(sockets[ids[0]], { type: 'seed_rng', seed: 'counter-proto' })).ok).toBe(true);
    const setupP = nextViewMatching(sockets[ids[0]], (v) => v.phase === 'setup_settlement');
    expect((await lobby(sockets[ids[0]], { type: 'start_game', boardSeed: 'counter-board' })).ok).toBe(true);
    await setupP;
    const versionRef = { v: 0 };
    const snake: string[] = [...ids, ...[...ids].reverse()];
    for (let i = 0; i < snake.length * 2; i += 1) await setupStep(h, sockets, code, versionRef);

    // me (ids[0]) chega ao action e recebe a fixture; end_turn passa ao peer (ids[1]),
    // que rola até o action. Só UMA fixture: a segunda coroaria alguém (setup 2
    // + fixture 6 + maior estrada 2 = 10) e o propose declararia vitória.
    const me = ids[0];
    const peer = ids[1];
    const sockMe = sockets[me];
    const sockPeer = sockets[peer];
    expect((await hook(sockMe, { type: 'force_next_dice', d1: 3, d2: 3 })).ok).toBe(true);
    const actionP = nextViewMatching(sockMe, (v) => v.phase === 'action');
    expect((await cmd(sockMe, { type: 'roll_dice' }, { baseVersion: versionRef.v })).ok).toBe(true);
    await actionP;
    expect((await hook(sockMe, { type: 'load_near_win_fixture' })).ok).toBe(true);
    expect((await cmd(sockMe, { type: 'end_turn' }, { baseVersion: loadState(h, code).version })).ok).toBe(true);
    expect(loadState(h, code).players[loadState(h, code).activeIndex].id).toBe(peer);
    // Peer rola para sair do pre_roll e chegar ao action antes da fixture/proposta.
    expect((await hook(sockPeer, { type: 'force_next_dice', d1: 4, d2: 4 })).ok).toBe(true);
    const peerActionP = nextViewMatching(sockPeer, (v) => v.phase === 'action');
    expect((await cmd(sockPeer, { type: 'roll_dice' }, { baseVersion: loadState(h, code).version })).ok).toBe(true);
    await peerActionP;
    // Peer propõe com o que tem na mão (sobras do setup/produção); me tem a fixture.

    // Peer (com recursos do setup/produção) propõe para me.
    const peerHand = loadState(h, code).players.find((p) => p.id === peer)!.resources;
    const peerGive = (Object.keys(peerHand) as (keyof typeof peerHand)[]).find((k) => peerHand[k] >= 1);
    expect(peerGive, 'peer deveria ter ao menos 1 recurso do setup/produção').toBeDefined();
    const propose = await cmd(
      sockPeer,
      { type: 'propose_trade', toPlayerId: me, give: { [peerGive as string]: 1 }, want: { wool: 1 } },
      { baseVersion: loadState(h, code).version },
    );
    expect(propose.ok, `propose_trade falhou: ${JSON.stringify((propose as { error?: unknown }).error)}`).toBe(true);
    const before = loadState(h, code);
    expect(before.phase).toBe('action');
    const offerId = before.offers[0].id;
    expect(before.offers.length).toBe(1);

    // FALHA: me tenta contrapropor 99 minérios (tem 3) => sem efeito colateral.
    const snapOffers = JSON.stringify(before.offers);
    const snapMe = JSON.stringify(before.players.find((p) => p.id === me)!.resources);
    const snapPeer = JSON.stringify(before.players.find((p) => p.id === peer)!.resources);
    const snapVersion = before.version;
    const bad = await cmd(
      sockMe,
      { type: 'counter_offer', offerId, give: { ore: 99 }, want: { brick: 1 } },
      { baseVersion: snapVersion },
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('INSUFFICIENT_RESOURCES');
    const afterFail = loadState(h, code);
    expect(JSON.stringify(afterFail.offers)).toBe(snapOffers);
    expect(JSON.stringify(afterFail.players.find((p) => p.id === me)!.resources)).toBe(snapMe);
    expect(JSON.stringify(afterFail.players.find((p) => p.id === peer)!.resources)).toBe(snapPeer);
    expect(afterFail.version).toBe(snapVersion);
    expect(afterFail.offers.map((o) => o.id)).toEqual([offerId]);

    // SUCESSO: contra-oferta válida troca 1-por-1 em direção contrária, sem mover recursos.
    const good = await cmd(
      sockMe,
      { type: 'counter_offer', offerId, give: { wool: 2 }, want: { brick: 2 } },
      { baseVersion: snapVersion },
    );
    expect(good.ok, `counter_offer falhou: ${JSON.stringify((good as { error?: unknown }).error)}`).toBe(true);
    const after = loadState(h, code);
    expect(after.version).toBe(snapVersion + 1);
    expect(after.offers.length).toBe(1);
    expect(after.offers.map((o) => o.id)).not.toContain(offerId);
    expect(after.offers[0]).toMatchObject({ fromPlayerId: me, toPlayerId: peer, give: { wool: 2 }, want: { brick: 2 } });
    expect(JSON.stringify(after.players.find((p) => p.id === me)!.resources)).toBe(snapMe);
    expect(JSON.stringify(after.players.find((p) => p.id === peer)!.resources)).toBe(snapPeer);
  });
});
