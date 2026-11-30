// Fila de lobby: create/join/bind serializados na mesma fila das mutações.
// Concorrência (joins simultâneos, 5º join, cor duplicada, join x start) deve
// ser rejeitada corretamente: ROOM_FULL / ALREADY_STARTED / sem cor repetida.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRoom, joinRoom, lobby, nextView, startHarness, type Harness } from './harness';

describe('fila de lobby (create/join/bind)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await startHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('2 joins simultâneos pela última vaga: 1 entra, outro ROOM_FULL', async () => {
    const host = await createRoom(h, 'Ana');
    const code = host.session.roomCode;
    await joinRoom(h, code, 'Bia');
    await joinRoom(h, code, 'Caio'); // 3 membros; resta 1 vaga (MAX=4)
    const a = await h.connect();
    const b = await h.connect();
    const [ra, rb] = await Promise.all([
      lobby(a, { type: 'join_room', code, nickname: 'Davi' }),
      lobby(b, { type: 'join_room', code, nickname: 'Eva' }),
    ]);
    const oks = [ra, rb].filter((r) => r.ok);
    const fulls = [ra, rb].filter((r) => !r.ok);
    expect(oks.length).toBe(1);
    expect(fulls.length).toBe(1);
    if (!fulls[0].ok) expect(fulls[0].error.code).toBe('ROOM_FULL');
  });

  it('5º join => ROOM_FULL; sala mantém 4 membros com cores únicas', async () => {
    const host = await createRoom(h, 'Ana');
    const code = host.session.roomCode;
    await joinRoom(h, code, 'Bia');
    await joinRoom(h, code, 'Caio');
    await joinRoom(h, code, 'Davi'); // 4 = MAX_PLAYERS
    const extra = await h.connect();
    const res = await lobby(extra, { type: 'join_room', code, nickname: 'Eva' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('ROOM_FULL');
    // Estado canônico: exatamente 4 jogadores, sem cor duplicada.
    const viewP = nextView(host.socket);
    await lobby(host.socket, { type: 'set_ready', ready: true });
    const view = await viewP;
    expect(view.players.length).toBe(4);
    expect(new Set(view.players.map((p) => p.color)).size).toBe(4);
  });

  it('3 joins simultâneos: todos entram com cores distintas (sem cor duplicada)', async () => {
    const host = await createRoom(h, 'Ana');
    const code = host.session.roomCode;
    const socks = [await h.connect(), await h.connect(), await h.connect()];
    const results = await Promise.all(
      socks.map((s, i) => lobby(s, { type: 'join_room', code, nickname: `P${i}` })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    const viewP = nextView(host.socket);
    await lobby(host.socket, { type: 'set_ready', ready: true });
    const view = await viewP;
    expect(view.players.length).toBe(4);
    expect(new Set(view.players.map((p) => p.color)).size).toBe(4);
  });

  it('join concorrente com start_game: sem membro pós-início, sem INTERNAL', async () => {
    const host = await createRoom(h, 'Ana');
    const code = host.session.roomCode;
    const j1 = await joinRoom(h, code, 'Bia');
    await lobby(host.socket, { type: 'set_ready', ready: true });
    await lobby(j1.socket, { type: 'set_ready', ready: true });
    const late = await h.connect();
    const [rs, rj] = await Promise.all([
      lobby(host.socket, { type: 'start_game', boardSeed: 's' }),
      lobby(late, { type: 'join_room', code, nickname: 'Caio' }),
    ]);
    // Exatamente um vence; o outro recebe o erro honesto do estado final.
    expect(rs.ok !== rj.ok).toBe(true);
    for (const r of [rs, rj]) {
      if (!r.ok) {
        expect(['ALREADY_STARTED', 'NOT_READY'].includes(r.error.code)).toBe(true);
        expect(r.error.code).not.toBe('INTERNAL');
      }
    }
    if (rs.ok) {
      if (!rj.ok) expect(rj.error.code).toBe('ALREADY_STARTED');
    } else {
      expect(rj.ok).toBe(true);
    }
  });

  it('2 creates simultâneos com mesmo código: 1 ok, outro CODE_TAKEN', async () => {
    const a = await h.connect();
    const b = await h.connect();
    const [ra, rb] = await Promise.all([
      lobby(a, { type: 'create_room', nickname: 'Ana', roomCode: 'QQQ22' }),
      lobby(b, { type: 'create_room', nickname: 'Bia', roomCode: 'QQQ22' }),
    ]);
    const oks = [ra, rb].filter((r) => r.ok);
    const takens = [ra, rb].filter((r) => !r.ok);
    expect(oks.length).toBe(1);
    expect(takens.length).toBe(1);
    if (!takens[0].ok) expect(takens[0].error.code).toBe('CODE_TAKEN');
  });
});
