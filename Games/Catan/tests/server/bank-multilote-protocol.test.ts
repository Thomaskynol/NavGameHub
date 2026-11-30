// Multilote misto via PROTOCOLO (socket real + motor real, sem fake): a soma
// agregada pela UI (give = rate por recurso entregue, want = 1 por lote) é
// aceita em 1 comando bank_trade, com débitos/créditos exatos no banco e na mão.
import { afterEach, describe, expect, it } from 'vitest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { cmd, createRoom, hook, joinRoom, lobby, nextViewMatching, startHarness, type Harness } from './harness';
import * as realEngine from '../../src/engine';
import type { GameState } from '../../src/shared/types';
import type { ResourceKind } from '../../src/shared/constants';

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

describe('banco multilote via protocolo', () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it('2 lotes mistos em 1 bank_trade: débitos por taxa de entrega, 1 carta por lote', async () => {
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
    expect((await hook(sockets[ids[0]], { type: 'seed_rng', seed: 'multilote-proto' })).ok).toBe(true);
    const setupP = nextViewMatching(sockets[ids[0]], (v) => v.phase === 'setup_settlement');
    expect((await lobby(sockets[ids[0]], { type: 'start_game', boardSeed: 'multilote-board' })).ok).toBe(true);
    await setupP;
    const versionRef = { v: 0 };
    const snake: string[] = [...ids, ...[...ids].reverse()];
    for (let i = 0; i < snake.length * 2; i += 1) await setupStep(h, sockets, code, versionRef);

    // p0 em pre_roll: rola número comum e chega ao action.
    const me = ids[0];
    const sockMe = sockets[me];
    expect((await hook(sockMe, { type: 'force_next_dice', d1: 3, d2: 3 })).ok).toBe(true);
    const actionP = nextViewMatching(sockMe, (v) => v.phase === 'action');
    expect((await cmd(sockMe, { type: 'roll_dice' }, { baseVersion: versionRef.v })).ok).toBe(true);
    versionRef.v += 1;
    await actionP;

    // Fixture near-win: mão exata {3,3,4,4,3} em action; taxas lidas do motor real.
    expect((await hook(sockMe, { type: 'load_near_win_fixture' })).ok).toBe(true);
    const st = loadState(h, code);
    versionRef.v = st.version;
    const hand = st.players.find((x) => x.id === me)!.resources;
    expect(hand).toEqual({ brick: 3, lumber: 3, wool: 4, grain: 4, ore: 3 });

    // Monta 2 lotes com recursos distintos que a mão cobre na taxa real.
    const cands: ResourceKind[] = ['wool', 'grain', 'brick', 'lumber', 'ore'];
    const gives = cands.filter((r) => hand[r] >= realEngine.bestBankRate(st, me, r)).slice(0, 2);
    expect(gives.length).toBe(2);
    const wants: ResourceKind[] = ['brick', 'lumber'].filter((w) => !(gives as string[]).includes(w)) as ResourceKind[];
    expect(wants.length).toBe(2);
    const give: Partial<Record<ResourceKind, number>> = {};
    const want: Partial<Record<ResourceKind, number>> = {};
    for (let i = 0; i < 2; i += 1) {
      give[gives[i]] = realEngine.bestBankRate(st, me, gives[i]);
      want[wants[i]] = 1;
    }

    const bankBefore = { ...st.bank };
    const handBefore = { ...hand };
    const tradeP = nextViewMatching(sockMe, (v) => v.version === versionRef.v + 1);
    const bt = await cmd(sockMe, { type: 'bank_trade', give, want }, { baseVersion: versionRef.v });
    expect(bt.ok, `bank_trade multilote falhou: ${JSON.stringify((bt as { error?: unknown }).error)}`).toBe(true);
    await tradeP;
    const after = loadState(h, code);
    const handAfter = after.players.find((x) => x.id === me)!.resources;
    for (let i = 0; i < 2; i += 1) {
      expect(handAfter[gives[i]]).toBe(handBefore[gives[i]] - (give[gives[i]] as number));
      expect(handAfter[wants[i]]).toBe(handBefore[wants[i]] + 1);
      expect(after.bank[gives[i]]).toBe(bankBefore[gives[i]] + (give[gives[i]] as number));
      expect(after.bank[wants[i]]).toBe(bankBefore[wants[i]] - 1);
    }
  });
});
