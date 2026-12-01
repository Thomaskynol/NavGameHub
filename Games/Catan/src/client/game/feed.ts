// Avisos de game-feel: deriva toasts/sons do diff de views (offers/dev/history).
// Puro e sem contrato — nunca monta payload nem muda fase.
import type { DevCardKind, PlayerId } from '../../shared/constants';
import type { HistoryView, OfferView } from '../../shared/protocol';
import type { SfxName } from '../audio';
import { DEV_LABEL } from '../ui/icons';

export interface FeedNotice {
  text: string;
  sfx: SfxName | null;
}

/** Ofertas novas endereçadas a você (proposta ou contra-oferta: ambas criam oferta nova). */
export function incomingOffers(prev: OfferView[], next: OfferView[], youId: PlayerId): OfferView[] {
  const seen = new Set(prev.map((o) => o.id));
  return next.filter((o) => !seen.has(o.id) && o.toPlayerId === youId);
}

/** Sumiu alguma oferta em que você era parte (proponente ou destinatário)? */
export function offerGoneInvolvingMe(prev: OfferView[], next: OfferView[], youId: PlayerId): boolean {
  const ids = new Set(next.map((o) => o.id));
  return prev.some((o) => !ids.has(o.id) && (o.fromPlayerId === youId || o.toPlayerId === youId));
}

/** Kind de troca mais recente no histórico (só o que o servidor projeta: kind+seq+text). */
export function lastTradeKind(history: HistoryView[]): HistoryView | null {
  let best: HistoryView | null = null;
  for (const h of history) {
    if (h.kind !== 'trade_accepted' && h.kind !== 'trade_rejected' && h.kind !== 'trade_cancelled') continue;
    if (!best || h.seq > best.seq) best = h;
  }
  return best;
}

/**
 * Aviso do fim de uma oferta sua: o servidor só projeta kind+texto, então o
 * toast é genérico (o detalhe com nomes já está no Histórico). Nulo quando a
 * saída não foi causada por aceite/recusa/cancelamento conhecido.
 */
export function tradeEndNotice(kind: string | null): FeedNotice | null {
  if (kind === 'trade_accepted') return { text: 'Troca aceita! Confira sua mão.', sfx: 'trade' };
  if (kind === 'trade_rejected') return { text: 'A troca foi recusada.', sfx: 'deny' };
  if (kind === 'trade_cancelled') return { text: 'A proposta foi retirada.', sfx: 'deny' };
  return null;
}

/** Carta de desenvolvimento recém-comprada (diff por id) — revela o que veio. */
export function devBuyNotice(
  prevIds: Set<string>,
  devCards: { id: string; kind: DevCardKind }[],
): { text: string } | null {
  const fresh = devCards.find((c) => !prevIds.has(c.id));
  if (!fresh) return null;
  return { text: `Você comprou: ${DEV_LABEL[fresh.kind]}!` };
}

/** Rótulo específico do botão de confirmação (em vez do genérico "Confirmar jogada"). */
export function confirmLabelFor(ctx: {
  phase: string;
  setupTurn: boolean;
  buildMode: 'road' | 'settlement' | 'city' | 'free_road' | 'robber' | 'knight' | null;
  ownFreeRoad: boolean;
}): string {
  if (ctx.phase === 'setup_settlement' && ctx.setupTurn) return 'Colocar assentamento';
  if (ctx.phase === 'setup_road' && ctx.setupTurn) return 'Colocar estrada';
  if (ctx.buildMode === 'city') return 'Promover a cidade';
  if (ctx.buildMode === 'settlement') return 'Construir assentamento';
  if (ctx.buildMode === 'road' || ctx.buildMode === 'free_road' || ctx.ownFreeRoad) return 'Construir estrada';
  return 'Confirmar jogada';
}

/** Colocação no placar final ("1º", "2º", "3º", "4º"). */
export function rankLabel(i: number): string {
  return `${i + 1}º`;
}
