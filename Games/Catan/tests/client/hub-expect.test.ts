// LOTE 3 item 12 RED: expect/slot do Hub (auto-ready, lobby mostra faltam N, start bloqueado).
// Helpers em session.ts: hubMissingPlayers, isHubExpectMet, hubExpectReason, shouldHubAutoReady.
// Falha esperada: funções ainda não existem.
import { describe, expect, it } from 'vitest';
import {
  hubExpectReason,
  hubMissingPlayers,
  isHubExpectMet,
  shouldHubAutoReady,
} from '../../src/client/session';

describe('hub expect/slot (item 12)', () => {
  it('expect=4 com 3 presentes => falta 1, não atingido, start bloqueado', () => {
    expect(hubMissingPlayers(3, 4)).toBe(1);
    expect(isHubExpectMet(3, 4)).toBe(false);
    expect(hubExpectReason(3, 4)).toMatch(/falta/i);
  });

  it('expect atingido (4/4) => falta 0, liberado, auto-ready', () => {
    expect(hubMissingPlayers(4, 4)).toBe(0);
    expect(isHubExpectMet(4, 4)).toBe(true);
    expect(hubExpectReason(4, 4)).toBe('');
    expect(shouldHubAutoReady(4)).toBe(true);
  });

  it('fluxo direto sem Hub (expect=0) => sem bloqueio, sem auto-ready', () => {
    expect(hubMissingPlayers(1, 0)).toBe(0);
    expect(isHubExpectMet(1, 0)).toBe(true);
    expect(hubExpectReason(1, 0)).toBe('');
    expect(shouldHubAutoReady(0)).toBe(false);
  });
});
