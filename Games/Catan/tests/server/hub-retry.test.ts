// LOTE 6 item 19: 404 livre x 409 bloqueado + htok dono; re-reserva após close
// libera; código de outro dono dá 409 sem apagar; retry do Hub com código novo.
// Não muda o contrato do Hub — só fixa o comportamento já implementado.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertChatRow, insertMember, insertRoom, persistRoomUpdate, tx } from '../../src/server/db';
import { lobby, startHarness, type Harness } from './harness';

const SECRET = 'hub-retry-secret';
const OLD: Record<string, string | undefined> = {};

function setHubEnv(): void {
  OLD.HUB_SECRET = process.env.HUB_SECRET;
  OLD.HUB_TEST_HOOKS = process.env.HUB_TEST_HOOKS;
  process.env.HUB_SECRET = SECRET;
  process.env.HUB_TEST_HOOKS = '1';
}

function restoreHubEnv(): void {
  if (OLD.HUB_SECRET === undefined) delete process.env.HUB_SECRET;
  else process.env.HUB_SECRET = OLD.HUB_SECRET;
  if (OLD.HUB_TEST_HOOKS === undefined) delete process.env.HUB_TEST_HOOKS;
  else process.env.HUB_TEST_HOOKS = OLD.HUB_TEST_HOOKS;
}

async function getState(h: Harness, code: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${h.url}/__hub/state?room=${encodeURIComponent(code)}`, {
    headers: { 'x-hub-secret': SECRET },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function postClose(h: Harness, code: string, htok?: string): Promise<{ status: number; body: any }> {
  const q = `room=${encodeURIComponent(code)}${htok ? `&htok=${encodeURIComponent(htok)}` : ''}`;
  const res = await fetch(`${h.url}/__hub/close?${q}`, { method: 'POST', headers: { 'x-hub-secret': SECRET } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

describe('hub retry: 404 livre x 409 bloqueado, dono e re-reserva', () => {
  let h: Harness;
  beforeEach(async () => {
    setHubEnv();
    h = await startHarness();
  });
  afterEach(async () => {
    await h.close();
    restoreHubEnv();
  });

  it('código nunca usado => state 404 NOT_FOUND (livre)', async () => {
    const { status, body } = await getState(h, 'NVLD01');
    expect(status).toBe(404);
    expect(body).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('resíduo histórico => state 409 + create CODE_TAKEN, sem apagar dados', async () => {
    const code = 'HSTR23';
    tx(h.app.ctx.db, () => {
      insertRoom(h.app.ctx.db, { code, name: 'antiga', hostPlayerId: 'p-old', phase: 'lobby', version: 0, boardSeed: 's', createdAt: 1 });
      insertMember(h.app.ctx.db, { roomCode: code, playerId: 'p-old', name: 'Zed', color: 'blue', recoveryHash: 'hash-retry-1', isHost: true, ready: false, joinedAt: 1 });
      insertChatRow(h.app.ctx.db, { id: 'hr-c1', roomCode: code, playerId: 'p-old', name: 'Zed', color: 'blue', text: 'adeus', at: 1 });
      persistRoomUpdate(h.app.ctx.db, { roomCode: code, closed: true, updatedAt: 2 });
    });
    const st = await getState(h, code);
    expect(st.status).toBe(409);
    expect(st.body).toEqual({ ok: false, error: 'CODE_TAKEN' });
    const s = await h.connect();
    const clash = await lobby(s, { type: 'create_room', nickname: 'Bia', roomCode: code, hubToken: 'dono-novo' });
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.error.code).toBe('CODE_TAKEN');
    // Nada apagado: membros/chat intactos.
    const db = h.app.ctx.db;
    expect((db.prepare('SELECT COUNT(*) AS n FROM members WHERE room_code = ?').get(code) as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM chat WHERE room_code = ?').get(code) as { n: number }).n).toBe(1);
  });

  it('close libera: mesmo código re-reservado por outro dono; tardio do antigo não atinge', async () => {
    const code = 'RLBC23';
    const s1 = await h.connect();
    expect(await lobby(s1, { type: 'create_room', nickname: 'Ana', roomCode: code, hubToken: 'dono-a' })).toMatchObject({ ok: true });
    expect((await postClose(h, code, 'dono-a')).status).toBe(200);
    expect((await getState(h, code)).status).toBe(404);
    const s2 = await h.connect();
    const reused = await lobby(s2, { type: 'create_room', nickname: 'Bia', roomCode: code, hubToken: 'dono-b' });
    expect(reused.ok).toBe(true);
    const back = await getState(h, code);
    expect(back.status).toBe(200);
    expect(back.body.room.hubOwner).toBe('dono-b');
    expect(back.body.room.players).toBe(1);
  });

  it('código de outro dono => 409 sem apagar; retry do Hub com código novo funciona', async () => {
    const code = 'QDDN23';
    const fresh = 'NWCD23';
    const s1 = await h.connect();
    expect(await lobby(s1, { type: 'create_room', nickname: 'Ana', roomCode: code, hubToken: 'dono-a' })).toMatchObject({ ok: true });
    // Retentativa legítima do mesmo dono entra (2 jogadores).
    const s2 = await h.connect();
    expect(await lobby(s2, { type: 'create_room', nickname: 'Bia', roomCode: code, hubToken: 'dono-a' })).toMatchObject({ ok: true });
    // Outro dono: 409 honesto, sem join cego e sem apagar.
    const s3 = await h.connect();
    const clash = await lobby(s3, { type: 'create_room', nickname: 'Caio', roomCode: code, hubToken: 'dono-b' });
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.error.code).toBe('CODE_TAKEN');
    const st = await getState(h, code);
    expect(st.status).toBe(200);
    expect(st.body.room.players).toBe(2);
    expect(st.body.room.hubOwner).toBe('dono-a');
    // Retry do Hub: código novo com o próprio dono cria sem travar.
    const s4 = await h.connect();
    const retry = await lobby(s4, { type: 'create_room', nickname: 'Caio', roomCode: fresh, hubToken: 'dono-b' });
    expect(retry.ok).toBe(true);
    expect((await getState(h, fresh)).status).toBe(200);
  });
});
