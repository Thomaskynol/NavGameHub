// LOTE 3 item 13 RED (client): validação aceita 5 (legado) e 6 (Hub).
// Helper em shared/constants.ts: isValidRoomCode.
// Falha esperada: função ainda não existe.
import { describe, expect, it } from 'vitest';
import { isValidRoomCode } from '../../src/shared/constants';

describe('room code 5x6 (item 13 client)', () => {
  it('aceita 5 legado', () => {
    expect(isValidRoomCode('ABCDE')).toBe(true);
  });

  it('aceita 6 do Hub', () => {
    expect(isValidRoomCode('ABCDEF')).toBe(true);
  });

  it('rejeita curto/longo/inválido', () => {
    expect(isValidRoomCode('ABCD')).toBe(false);
    expect(isValidRoomCode('ABCDEF7')).toBe(false);
    expect(isValidRoomCode('AB!!E')).toBe(false);
    expect(isValidRoomCode('')).toBe(false);
  });
});
