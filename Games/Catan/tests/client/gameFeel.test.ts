// Game-feel: helpers puros do feed de avisos (sem contrato, sem DOM).
import { describe, expect, it } from 'vitest';
import {
  confirmLabelFor,
  devBuyNotice,
  incomingOffers,
  lastTradeKind,
  offerGoneInvolvingMe,
  rankLabel,
  tradeEndNotice,
} from '../../src/client/game/feed';
import type { HistoryView, OfferView } from '../../src/shared/protocol';

const OFFER_AB: OfferView = { id: 'o1', fromPlayerId: 'a', toPlayerId: 'b', give: { lumber: 1 }, want: { brick: 1 } };
const OFFER_BA: OfferView = { id: 'o2', fromPlayerId: 'b', toPlayerId: 'a', give: { brick: 1 }, want: { lumber: 1 } };

describe('incomingOffers', () => {
  it('só lista ofertas novas endereçadas a você', () => {
    expect(incomingOffers([], [OFFER_AB, OFFER_BA], 'b')).toEqual([OFFER_AB]);
    expect(incomingOffers([OFFER_AB], [OFFER_AB, OFFER_BA], 'b')).toEqual([]);
    expect(incomingOffers([], [OFFER_AB], 'a')).toEqual([]);
  });
});

describe('offerGoneInvolvingMe', () => {
  it('detecta saída de oferta em que você é parte', () => {
    expect(offerGoneInvolvingMe([OFFER_AB], [], 'b')).toBe(true);
    expect(offerGoneInvolvingMe([OFFER_AB], [], 'a')).toBe(true);
    expect(offerGoneInvolvingMe([OFFER_AB], [], 'c')).toBe(false);
    expect(offerGoneInvolvingMe([OFFER_AB], [OFFER_AB], 'b')).toBe(false);
  });
});

function hist(kind: string, seq: number): HistoryView {
  return { seq, kind, text: kind, private: false };
}

describe('lastTradeKind', () => {
  it('pega o evento de troca mais recente, ignora o resto', () => {
    const h = [hist('dice', 1), hist('trade_proposed', 2), hist('trade_rejected', 3), hist('built', 4)];
    expect(lastTradeKind(h)?.kind).toBe('trade_rejected');
    expect(lastTradeKind([hist('dice', 1)])).toBeNull();
    expect(lastTradeKind([])).toBeNull();
  });
});

describe('tradeEndNotice', () => {
  it('mapeia aceite/recusa/retirada p/ texto+som (aceite usa trade, nunca coins)', () => {
    expect(tradeEndNotice('trade_accepted')).toMatchObject({ sfx: 'trade' });
    expect(tradeEndNotice('trade_rejected')).toMatchObject({ sfx: 'deny' });
    expect(tradeEndNotice('trade_cancelled')).toMatchObject({ sfx: 'deny' });
    expect(tradeEndNotice(null)).toBeNull();
    expect(tradeEndNotice('trade_proposed')).toBeNull();
  });
});

describe('devBuyNotice', () => {
  it('revela a carta nova pelo diff de ids', () => {
    const prev = new Set(['c1']);
    const n = devBuyNotice(prev, [
      { id: 'c1', kind: 'knight' },
      { id: 'c9', kind: 'monopoly' },
    ]);
    expect(n?.text).toContain('Monopólio');
    expect(devBuyNotice(new Set(['c1']), [{ id: 'c1', kind: 'knight' }])).toBeNull();
  });
});

describe('confirmLabelFor', () => {
  it('rótulo específico por modo/fase, genérico fora de ramo', () => {
    const base = { setupTurn: false, ownFreeRoad: false };
    expect(confirmLabelFor({ ...base, phase: 'setup_settlement', setupTurn: true, buildMode: null })).toBe('Colocar assentamento');
    expect(confirmLabelFor({ ...base, phase: 'setup_road', setupTurn: true, buildMode: null })).toBe('Colocar estrada');
    expect(confirmLabelFor({ ...base, phase: 'action', buildMode: 'road' })).toBe('Construir estrada');
    expect(confirmLabelFor({ ...base, phase: 'action', buildMode: 'free_road' })).toBe('Construir estrada');
    expect(confirmLabelFor({ ...base, phase: 'dev_road_building', buildMode: null, ownFreeRoad: true })).toBe('Construir estrada');
    expect(confirmLabelFor({ ...base, phase: 'action', buildMode: 'settlement' })).toBe('Construir assentamento');
    expect(confirmLabelFor({ ...base, phase: 'action', buildMode: 'city' })).toBe('Promover a cidade');
    expect(confirmLabelFor({ ...base, phase: 'action', buildMode: null })).toBe('Confirmar jogada');
  });
});

describe('rankLabel', () => {
  it('1º/2º/3º/4º', () => {
    expect([0, 1, 2, 3].map(rankLabel)).toEqual(['1º', '2º', '3º', '4º']);
  });
});
