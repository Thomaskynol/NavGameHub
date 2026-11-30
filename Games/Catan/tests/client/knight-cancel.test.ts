// LOTE 3 item 7 RED: modo cavaleiro precisa de saída (botão/Esc) sem consumir carta.
// Pure helpers em Game.tsx: isKnightMode + cancelBuildMode.
// Falha esperada: funções ainda não existem (import error) ou retornam errado.
import { describe, expect, it } from 'vitest';
import { cancelBuildMode, isKnightMode } from '../../src/client/screens/Game';

describe('knight cancel (item 7)', () => {
  it('detecta modo cavaleiro', () => {
    expect(isKnightMode('knight')).toBe(true);
    expect(isKnightMode(null)).toBe(false);
    expect(isKnightMode('road')).toBe(false);
    expect(isKnightMode('robber' as never)).toBe(false);
  });

  it('cancelar cavaleiro volta ao normal (null) sem consumir carta', () => {
    // Cancelar nunca consome: só limpa o modo; o send de play_knight só ocorre no confirm.
    expect(cancelBuildMode('knight')).toBeNull();
    expect(cancelBuildMode('road')).toBeNull();
    expect(cancelBuildMode(null)).toBeNull();
  });

  it('free_road continua no modo até concluir (não sai no Esc)', () => {
    expect(cancelBuildMode('free_road')).toBe('free_road');
  });
});
