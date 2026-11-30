// Saída em partida sem fantasma: quem sai (leave explícito ou disconnect) e era
// o dono do turno não trava a mesa — o turno avança, ninguém é expulso e o
// recovery fica válido para voltar.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cmd, lobby, lobbyAckOk, nextViewMatching, startedRoom, type Harness, startHarness } from './harness';

describe('saída em partida sem fantasma', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await startHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('dono do turno sai (leave_room): turno avança, mesa continua, ninguém é expulso', async () => {
    const { sockets, sessions } = await startedRoom(h, 3);
    const leaver = sessions[0].playerId;
    const next = sessions[1].playerId;
    const viewP = nextViewMatching(sockets[1], (v) => v.setupCurrentPlayerId !== leaver, 1500);
    const res = await lobby(sockets[0], { type: 'leave_room' });
    expect(res.ok).toBe(true);
    const view = await viewP;
    expect(view.setupCurrentPlayerId).toBe(next);
    expect(view.players.length).toBe(3);
    expect(view.players.find((p) => p.id === leaver)?.connected).toBe(false);
    // Mesa continua: o próximo age sem erro.
    const acted = await cmd(sockets[1], { type: 'roll_dice' }, { baseVersion: view.version });
    expect(acted.ok).toBe(true);
  });

  it('desconexão do dono do turno: turno avança (sem fantasma)', async () => {
    const { sockets, sessions } = await startedRoom(h, 3);
    const leaver = sessions[0].playerId;
    const viewP = nextViewMatching(sockets[1], (v) => v.setupCurrentPlayerId !== leaver, 2000);
    sockets[0].disconnect();
    const view = await viewP;
    expect(view.setupCurrentPlayerId).toBe(sessions[1].playerId);
    expect(view.players.length).toBe(3);
  });

  it('saída em partida preserva recovery: re-bind retoma sem duplicar jogador', async () => {
    const { sockets, sessions } = await startedRoom(h, 3);
    const left = await lobby(sockets[0], { type: 'leave_room' });
    expect(left.ok).toBe(true);
    const socket2 = await h.connect();
    const back = await lobby(socket2, {
      type: 'bind_session',
      code: sessions[0].roomCode,
      recoveryCode: sessions[0].recoveryCode,
      mode: 'resume',
    });
    lobbyAckOk(back);
    expect(back.session.playerId).toBe(sessions[0].playerId);
    if (!back.view) throw new Error('bind sem view após leave em partida');
    expect(back.view.players.length).toBe(3);
  });
});
