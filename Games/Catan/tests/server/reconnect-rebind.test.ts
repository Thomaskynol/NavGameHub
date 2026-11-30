// Reconnect com re-bind: após disconnect, um novo socket retoma a sessão com o
// recoveryCode guardado — sem AUTH_REQUIRED nos comandos seguintes e sem
// duplicar o jogador na sala.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cmd, createRoom, lobby, lobbyAckOk, nextViewMatching, startedRoom, type Harness, startHarness } from './harness';

describe('reconnect com re-bind', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await startHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('lobby: resume após disconnect retoma sem AUTH_REQUIRED e sem duplicar', async () => {
    const host = await createRoom(h, 'Ana');
    host.socket.disconnect();
    const socket2 = await h.connect();
    const back = await lobby(socket2, {
      type: 'bind_session',
      code: host.session.roomCode,
      recoveryCode: host.session.recoveryCode,
      mode: 'resume',
    });
    lobbyAckOk(back);
    expect(back.session.playerId).toBe(host.session.playerId);
    const ready = await lobby(socket2, { type: 'set_ready', ready: true });
    expect(ready.ok).toBe(true);
  });

  it('em partida: resume após disconnect retoma e o jogo continua jogável', async () => {
    const { sockets, sessions } = await startedRoom(h, 3);
    sockets[0].disconnect();
    const socket2 = await h.connect();
    const back = await lobby(socket2, {
      type: 'bind_session',
      code: sessions[0].roomCode,
      recoveryCode: sessions[0].recoveryCode,
      mode: 'resume',
    });
    lobbyAckOk(back);
    expect(back.session.playerId).toBe(sessions[0].playerId);
    if (!back.view) throw new Error('bind_sem view após resume em partida');
    expect(back.view.players.length).toBe(3);
    // Sem AUTH_REQUIRED: comando de jogo do retomado é aceito (na versão da view do bind).
    const bindVersion = back.view.version;
    const viewP = nextViewMatching(sockets[1], (v) => v.version === bindVersion + 1);
    const roll = await cmd(socket2, { type: 'roll_dice' }, { baseVersion: bindVersion });
    expect(roll.ok).toBe(true);
    const view = await viewP;
    expect(view.players.length).toBe(3);
  });
});
