// Item 14: rematch direto — após game_over o anfitrião reinicia na mesma sala
// (start_game liberado só nesse caso), sem duplicar jogador e sem expulsar.
// RED: hoje start_game pós game_over responde ALREADY_STARTED.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cmd, lobby, nextViewMatching, startedRoom, startHarness, type Harness } from './harness';

function forceGameOver(h: Harness, code: string, winnerId: string): void {
  const room = h.app.ctx.store.rooms.get(code);
  if (!room?.state) throw new Error('sem estado para forçar game_over');
  room.state = { ...room.state, phase: 'game_over', winnerId, pending: null, returnPhase: null };
  room.phase = 'game_over';
}

describe('item 14 — rematch direto pós game_over', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await startHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('anfitrião reinicia na mesma sala: setup novo, mesmos jogadores, sem duplicar', async () => {
    const { code, sockets, sessions } = await startedRoom(h, 3);
    const hostId = sessions[0].playerId;
    forceGameOver(h, code, hostId);

    const viewP = nextViewMatching(sockets[1], (v) => v.phase === 'setup_settlement' && v.winnerId === null);
    const again = await lobby(sockets[0], { type: 'start_game', boardSeed: 'rematch-1' });
    expect(again.ok, again.ok ? '' : JSON.stringify((again as { error?: unknown }).error)).toBe(true);
    const view = await viewP;
    expect(view.phase).toBe('setup_settlement');
    expect(view.winnerId).toBeNull();
    expect(view.players.map((p) => p.id).sort()).toEqual(sessions.map((s) => s.playerId).sort());
    expect(view.players.length).toBe(3);
    expect(view.board.buildings.length).toBe(0);
    // Mesa jogável de novo: o 1º do setup age com a versão zerada (STALE funcional).
    const first = await cmd(sockets[0], { type: 'roll_dice' }, { baseVersion: 99 });
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.code).toBe('STALE_VERSION');
  });

  it('não-anfitrião não reinicia (NOT_HOST) e jogo em curso segue ALREADY_STARTED', async () => {
    const { code, sockets, sessions } = await startedRoom(h, 3);
    const mid = await lobby(sockets[0], { type: 'start_game' });
    expect(mid.ok).toBe(false);
    if (!mid.ok) expect(mid.error.code).toBe('ALREADY_STARTED');

    forceGameOver(h, code, sessions[0].playerId);
    const denied = await lobby(sockets[1], { type: 'start_game' });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('NOT_HOST');
  });
});
