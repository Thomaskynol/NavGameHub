// Item 9 (LOTE 4): banco multilote/misto na UI.
// RED: UI agrega N lotes (1 lote = rate(entrega):1) no formato que o servidor
// já aceita (commands doBankTrade: lotes homogêneos por recurso, total = pedido).
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../src/engine';
import { ERROR_CODES } from '../../src/shared/protocol';
import { aggregateBankLots, type BankLot } from '../../src/client/game/modals';
import {
  act,
  addBuilding,
  expectErr,
  finishSetup,
  giveCards,
  makeRng,
  newGame,
  resetBoard,
  toAction,
} from '../engine/helpers';
import type { GameState } from '../../src/shared/types';

function tradeScenario(): GameState {
  return resetBoard(toAction(finishSetup(newGame(3, 'banklots'), makeRng('banklots'))));
}

const rate4 = () => 4;

describe('aggregateBankLots (UI monta multilote)', () => {
  it('8 madeira 4:1 → 2 cartas: 2 lotes iguais agregam give {lumber:8}', () => {
    const lots: BankLot[] = [
      { give: 'lumber', want: 'brick' },
      { give: 'lumber', want: 'grain' },
    ];
    expect(aggregateBankLots(lots, rate4)).toEqual({
      give: { lumber: 8 },
      want: { brick: 1, grain: 1 },
    });
  });

  it('misto: grão 2:1 + minério 4:1 → give {grain:2, ore:4} want {wool:2}', () => {
    const lots: BankLot[] = [
      { give: 'grain', want: 'wool' },
      { give: 'ore', want: 'wool' },
    ];
    const rates = (r: 'grain' | 'ore' | 'brick' | 'lumber' | 'wool') => (r === 'grain' ? 2 : 4);
    expect(aggregateBankLots(lots, rates)).toEqual({
      give: { grain: 2, ore: 4 },
      want: { wool: 2 },
    });
  });

  it('vazio agrega vazio', () => {
    expect(aggregateBankLots([], rate4)).toEqual({ give: {}, want: {} });
  });
});

describe('multilote ponta a ponta (payload da UI aceito pelo servidor, sem mudar protocolo)', () => {
  it('8 madeira 4:1 → 2 cartas em 1 comando', () => {
    let s = tradeScenario();
    giveCards(s, 'p0', { lumber: 8 });
    const { give, want } = aggregateBankLots(
      [
        { give: 'lumber', want: 'brick' },
        { give: 'lumber', want: 'grain' },
      ],
      rate4,
    );
    s = act(s, { type: 'bank_trade', give, want }, makeRng('x'));
    const p0 = s.players.find((p) => p.id === 'p0')!;
    expect(p0.resources.lumber).toBe(0);
    expect(p0.resources.brick).toBe(1);
    expect(p0.resources.grain).toBe(1);
  });

  it('misto 2 grãos (porto 2:1) + 4 minérios (4:1) → 2 lãs', () => {
    let s = tradeScenario();
    const grainPort = s.board.ports.find((p) => p.kind === 'grain')!;
    addBuilding(s, 'p0', grainPort.vertexIds[0], 'settlement');
    giveCards(s, 'p0', { grain: 2, ore: 4 });
    const { give, want } = aggregateBankLots(
      [
        { give: 'grain', want: 'wool' },
        { give: 'ore', want: 'wool' },
      ],
      (r) => (r === 'grain' ? 2 : 4),
    );
    s = act(s, { type: 'bank_trade', give, want }, makeRng('x'));
    const p0 = s.players.find((p) => p.id === 'p0')!;
    expect(p0.resources.wool).toBe(2);
    expect(p0.resources.grain).toBe(0);
    expect(p0.resources.ore).toBe(0);
  });

  it('lotes ≠ pedido segue rejeitado (contrato inalterado)', () => {
    const s = tradeScenario();
    giveCards(s, 'p0', { lumber: 4 });
    expectErr(
      applyCommand(s, 'p0', { type: 'bank_trade', give: { lumber: 4 }, want: { brick: 2 } }, { rng: makeRng('x') }),
      ERROR_CODES.INVALID_TRADE,
    );
  });
});
