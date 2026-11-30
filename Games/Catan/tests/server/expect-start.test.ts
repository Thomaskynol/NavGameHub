// Expect do Hub imposto no servidor: start_game bloqueia enquanto
// membros < hubExpect (NOT_READY) e libera ao atingir o expect.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { joinRoom, lobby, startHarness, type Harness } from './harness';

describe('hub expect no start_game', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await startHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  it('bloqueia com NOT_READY abaixo do expect e libera no expect', async () => {
    const s0 = await h.connect();
    const created = await lobby(s0, { type: 'create_room', nickname: 'Ana', hubExpect: 3 });
    expect(created.ok).toBe(true);
    if (!created.ok || !('session' in created)) throw new Error('create com hubExpect falhou');
    const code = created.session.roomCode;

    const j1 = await joinRoom(h, code, 'Bia');
    for (const s of [s0, j1.socket]) expect((await lobby(s, { type: 'set_ready', ready: true })).ok).toBe(true);

    const blocked = await lobby(s0, { type: 'start_game', boardSeed: 'expect-1' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('NOT_READY');

    const j2 = await joinRoom(h, code, 'Caio');
    expect((await lobby(j2.socket, { type: 'set_ready', ready: true })).ok).toBe(true);
    const go = await lobby(s0, { type: 'start_game', boardSeed: 'expect-2' });
    expect(go.ok, `start no expect falhou: ${JSON.stringify((go as { error?: unknown }).error)}`).toBe(true);
  });

  it('alias expect (Hub) vale como hubExpect', async () => {
    const s0 = await h.connect();
    const created = await lobby(s0, { type: 'create_room', nickname: 'Ana', expect: 2 } as never);
    expect(created.ok).toBe(true);
    if (!created.ok || !('session' in created)) throw new Error('create com expect falhou');
    const code = created.session.roomCode;

    const j1 = await joinRoom(h, code, 'Bia');
    for (const s of [s0, j1.socket]) expect((await lobby(s, { type: 'set_ready', ready: true })).ok).toBe(true);
    const go = await lobby(s0, { type: 'start_game', boardSeed: 'expect-alias' });
    expect(go.ok, `start no expect(alias) falhou: ${JSON.stringify((go as { error?: unknown }).error)}`).toBe(true);
  });

  it('hubExpect fora de 0..4 => INVALID_PAYLOAD; ausente segue legado', async () => {
    const s0 = await h.connect();
    const tooBig = await lobby(s0, { type: 'create_room', nickname: 'Ana', hubExpect: 5 });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) expect(tooBig.error.code).toBe('INVALID_PAYLOAD');

    const s1 = await h.connect();
    const neg = await lobby(s1, { type: 'create_room', nickname: 'Bia', hubExpect: -1 });
    expect(neg.ok).toBe(false);
    if (!neg.ok) expect(neg.error.code).toBe('INVALID_PAYLOAD');

    // Legado (sem expect): 2 prontos iniciam normalmente.
    const s2 = await h.connect();
    const plain = await lobby(s2, { type: 'create_room', nickname: 'Caio' });
    expect(plain.ok).toBe(true);
    if (!plain.ok || !('session' in plain)) throw new Error('create legado falhou');
    const j = await joinRoom(h, plain.session.roomCode, 'Davi');
    for (const s of [s2, j.socket]) expect((await lobby(s, { type: 'set_ready', ready: true })).ok).toBe(true);
    expect((await lobby(s2, { type: 'start_game', boardSeed: 'expect-legado' })).ok).toBe(true);
  });
});
