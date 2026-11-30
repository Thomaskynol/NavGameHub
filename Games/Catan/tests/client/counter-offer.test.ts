// Contra-oferta (UI do destinatário): preset invertido, payload válido e mock 1-por-1.
// RED: `counterPresetFor`/`onCounter` não existiam — sem eles, contrapor falha
// (nenhum botão/handler montava `counter_offer {offerId,give,want}`).
// GREEN: preset inverte give/want p/ o proponente original; mock troca 1-por-1
// sem mover recursos; aceitar/recusar seguem funcionando.
import { describe, expect, it } from 'vitest';
import { counterPresetFor } from '../../src/client/game/SideTabs';
import { applyMockCommand, createMockView } from '../../src/client/dev/mockView';
import { validateGameCommand } from '../../src/shared/validate';
import type { OfferView } from '../../src/shared/protocol';

const OFFER: OfferView = {
  id: 'of1',
  fromPlayerId: 'p2',
  toPlayerId: 'p1',
  give: { ore: 1 },
  want: { grain: 2 },
};

describe('counterPresetFor (modal pré-preenchido invertido)', () => {
  it('inverte give/want da oferta recebida', () => {
    const preset = counterPresetFor(OFFER);
    expect(preset.give).toEqual({ grain: 2 });
    expect(preset.want).toEqual({ ore: 1 });
  });

  it('endereça a contra-oferta ao proponente original', () => {
    expect(counterPresetFor(OFFER).toPlayerId).toBe('p2');
  });

  it('copia os mapas (editar o preset não muta a oferta original)', () => {
    const preset = counterPresetFor(OFFER);
    (preset.give as Record<string, number>).grain = 9;
    expect(OFFER.want).toEqual({ grain: 2 });
  });

  it('monta o payload exato que a UI envia e o contrato aceita', () => {
    const preset = counterPresetFor(OFFER);
    const payload = { type: 'counter_offer' as const, offerId: OFFER.id, give: preset.give, want: preset.want };
    const res = validateGameCommand(payload);
    expect(res.ok).toBe(true);
  });
});

describe('mock: counter_offer troca 1-por-1', () => {
  it('substitui a oferta recebida por uma nova em direção contrária, sem mover recursos', () => {
    const view = createMockView();
    const before = { ...view.you.resources };
    const next = applyMockCommand(view, { type: 'counter_offer', offerId: 'of1', give: { grain: 1 }, want: { ore: 1 } });
    expect(next.offers.length).toBe(1);
    expect(next.offers.map((o) => o.id)).not.toContain('of1');
    expect(next.offers[0]).toMatchObject({ fromPlayerId: 'p1', toPlayerId: 'p2', give: { grain: 1 }, want: { ore: 1 } });
    expect(next.you.resources).toEqual(before);
  });

  it('offerId desconhecido: sem efeito colateral', () => {
    const view = createMockView();
    const snapshot = JSON.stringify(view);
    const next = applyMockCommand(view, { type: 'counter_offer', offerId: 'of-inexistente', give: { grain: 1 }, want: { ore: 1 } });
    expect(JSON.stringify(next)).toBe(snapshot);
  });

  it('sem mão p/ o give: recusa sem efeito colateral (espelha INSUFFICIENT_RESOURCES)', () => {
    const view = createMockView();
    const snapshot = JSON.stringify(view);
    const next = applyMockCommand(view, { type: 'counter_offer', offerId: 'of1', give: { ore: 99 }, want: { brick: 1 } });
    expect(JSON.stringify(next)).toBe(snapshot);
  });

  it('aceitar/recusar seguem funcionando após a mudança', () => {
    const accept = applyMockCommand(createMockView(), { type: 'respond_trade', offerId: 'of1', response: 'accept' });
    expect(accept.offers).toEqual([]);
    // of1 dá 1 ore e pede 2 grain: aceitar soma ore e subtrai grain.
    expect(accept.you.resources.ore).toBe(createMockView().you.resources.ore + 1);
    expect(accept.you.resources.grain).toBe(createMockView().you.resources.grain - 2);

    const reject = applyMockCommand(createMockView(), { type: 'respond_trade', offerId: 'of1', response: 'reject' });
    expect(reject.offers).toEqual([]);
    expect(reject.you.resources).toEqual(createMockView().you.resources);
  });
});
