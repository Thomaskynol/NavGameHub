// LOTE 3 item 13 RED (server): create/join aceitam 5 e 6; rejeitam outros tamanhos.
// validate.ts hoje aceita 1..16 (4 chars passa) — deve tolerar só 5|6.
// Falha esperada: 'ABCD' (4) hoje passa, teste exige INVALID_PAYLOAD.
import { describe, expect, it } from 'vitest';
import { validateLobbyCommand } from '../../src/shared/validate';

describe('room code 5x6 (item 13 server)', () => {
  it('aceita 5 legado e 6 Hub no create_room', () => {
    expect(validateLobbyCommand({ type: 'create_room', nickname: 'Ana', roomCode: 'ABCDE' }).ok).toBe(true);
    expect(validateLobbyCommand({ type: 'create_room', nickname: 'Ana', roomCode: 'ABCDEF' }).ok).toBe(true);
  });

  it('aceita 5 e 6 no join_room', () => {
    expect(validateLobbyCommand({ type: 'join_room', code: 'ABCDE', nickname: 'Ana' }).ok).toBe(true);
    expect(validateLobbyCommand({ type: 'join_room', code: 'ABCDEF', nickname: 'Ana' }).ok).toBe(true);
  });

  it('rejeita tamanhos fora de 5|6', () => {
    expect(validateLobbyCommand({ type: 'create_room', nickname: 'Ana', roomCode: 'ABCD' }).ok).toBe(false);
    expect(validateLobbyCommand({ type: 'create_room', nickname: 'Ana', roomCode: 'ABCDEFG' }).ok).toBe(false);
    expect(validateLobbyCommand({ type: 'join_room', code: 'ABCD', nickname: 'Ana' }).ok).toBe(false);
  });
});
