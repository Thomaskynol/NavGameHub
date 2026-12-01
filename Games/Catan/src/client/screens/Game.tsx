// Tela de partida: tabuleiro + mão + painéis + barra de turno + fluxos de dev cards.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DevCardKind, HexId, PlayerId, ResourceKind, EdgeId, VertexId } from '../../shared/constants';
import type { GameCommand, GameView, OfferView } from '../../shared/protocol';
import { useApp } from '../appContext';
import { playSfx } from '../audio';
import { confirmLabelFor, devBuyNotice, incomingOffers, lastTradeKind, offerGoneInvolvingMe, tradeEndNotice } from '../game/feed';
import Board, { type BoardMode, type BoardPick } from '../board/Board';
import { getGeometry, legalBuildTargets, legalKnightHexes, legalRobberHexes, robberVictims } from '../board/legalClient';
import type { LegalTargets } from '../board/legalClient';
import { parseHubParams } from '../session';
import HandPanel, { canEnterRoadMode } from '../game/HandPanel';
import PlayersTop from '../game/PlayersTop';
import ResultScreen from '../game/ResultScreen';
import { RewardToast } from '../game/RewardToast';
import SideTabs, { counterPresetFor } from '../game/SideTabs';
import Tutorial, { TUTORIAL_STEPS } from '../game/Tutorial';
import TurnBar from '../game/TurnBar';
import {
  BankTradeModal,
  DiscardModal,
  MonopolyModal,
  OfferTradeModal,
  VictimPicker,
  YearOfPlentyModal,
} from '../game/modals';

export type BuildMode = null | 'road' | 'settlement' | 'city' | 'free_road' | 'robber' | 'knight';

/** Gate do Confirm (item 10): fora de modo/ramo válido não há botão vivo. */
export interface ConfirmGate {
  selected: BoardPick | null;
  boardMode: BoardMode;
  buildMode: BuildMode;
  phase: string;
  setupTurn: boolean;
  roadGateOpen: boolean;
  ownFreeRoad: boolean;
}

/**
 * Sem ramo válido (buildMode null fora de setup/free_road da fase) o Confirm
 * não aparece — evita botão morto que seleciona mas nunca dispara comando.
 */
export function shouldShowConfirm(g: ConfirmGate): boolean {
  if (!g.selected) return false;
  if (g.phase === 'setup_settlement' && g.setupTurn) {
    return g.boardMode.kind === 'vertex' && g.selected.type === 'vertex';
  }
  if (g.phase === 'setup_road' && g.setupTurn) {
    return g.boardMode.kind === 'edge' && g.selected.type === 'edge';
  }
  if (g.buildMode === 'road') {
    return g.roadGateOpen && g.boardMode.kind === 'edge' && g.selected.type === 'edge';
  }
  if (g.buildMode === 'free_road' || g.ownFreeRoad) {
    return g.boardMode.kind === 'edge' && g.selected.type === 'edge';
  }
  if (g.buildMode === 'settlement') {
    return g.boardMode.kind === 'vertex' && g.selected.type === 'vertex';
  }
  if (g.buildMode === 'city') {
    return g.boardMode.kind === 'vertex' && g.selected.type === 'vertex';
  }
  return false;
}

/** Modo cavaleiro ativo (escolha do hex do ladrão, carta ainda não consumida). */
export function isKnightMode(mode: BuildMode): boolean {
  return mode === 'knight';
}

/**
 * Saída do modo de construção (botão/Esc): limpa o modo salvo o free_road,
 * que continua até concluir as estradas gratuitas. Nunca consome carta —
 * o consumo só ocorre no confirm (send de play_knight).
 */
export function cancelBuildMode(current: BuildMode): BuildMode {
  if (current === 'free_road') return current;
  return null;
}

/**
 * Barreira de highlights: o Board destaca/clica `legal.roadEdges` direto mesmo com
 * `mode={kind:'none'}` (Board.tsx), então o Game filtra o `legal` entregue a ele.
 * Gate fechado => sem arestas de estrada; setup/vértices passam intactos.
 */
export function gateRoadHighlights(legal: LegalTargets, canEnter: boolean): LegalTargets {
  if (canEnter) return legal;
  if (legal.roadEdges.length === 0 && legal.freeRoadEdges.length === 0) return legal;
  return { ...legal, roadEdges: [], freeRoadEdges: [] };
}

/**
 * Fase gratuita da Construção de Estradas como fonte da verdade (R2).
 * O `buildMode` local é zerado pelo `send` após a 1ª free_road e se perde no
 * reload — sem este gate o `boardMode` cai p/ none e a 2ª aresta não clica.
 * O dono da pendência (quando exposto) evita abrir o modo p/ o adversário.
 */
export function isOwnFreeRoadPhase(view: Pick<GameView, 'phase' | 'pending'>, youId: string): boolean {
  if (view.phase !== 'dev_road_building') return false;
  const owner = view.pending?.playerId;
  return owner === youId;
}

/** Ganhos da produção por delta da própria mão (só incrementos; gasto é ignorado). */
export function productionGains(
  before: Record<ResourceKind, number>,
  after: Record<ResourceKind, number>,
): { resource: string; count: number }[] {
  return (Object.keys(after) as ResourceKind[])
    .filter((k) => (after[k] ?? 0) > (before[k] ?? 0))
    .map((k) => ({ resource: k, count: (after[k] ?? 0) - (before[k] ?? 0) }));
}

/** Maior seq do kind no histórico (0 quando ausente); gatilho do toast de produção. */
export function latestKindSeq(history: { seq: number; kind: string }[], kind: string): number {
  let max = 0;
  for (const h of history) if (h.kind === kind && h.seq > max) max = h.seq;
  return max;
}

/**
 * Contagem jogável por tipo p/ a TurnBar — espelha o servidor autoritativo
 * (consumeDevCard: carta nova por id + 1 ação por turno) e a referência
 * HandPanel.devCardState. Carta nova (boughtThisTurn) nunca conta; com carta
 * antiga do mesmo tipo, só a antiga conta (×1); após 1 ação, nada conta.
 * Motor (rules.md §2.4): carta de ação também é permitida antes dos dados.
 */
export function playableDevCounts(
  view: Pick<GameView, 'phase' | 'activePlayerId' | 'you'>,
  youId: string,
): { kind: DevCardKind; n: number }[] {
  if (view.activePlayerId !== youId) return [];
  if (view.phase !== 'action' && view.phase !== 'pre_roll') return [];
  if (view.you.playedActionCardThisTurn) return [];
  const bought = new Set(view.you.boughtThisTurn);
  const counts = new Map<DevCardKind, number>();
  for (const c of view.you.devCards) {
    if (c.kind === 'victoryPoint') continue;
    if (bought.has(c.id)) continue;
    counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
  }
  return [...counts.entries()].map(([kind, n]) => ({ kind, n }));
}

interface TutorialFlow {
  step: number; // -1 desligado
}

export default function Game({ mock = false }: { mock?: boolean }) {
  const app = useApp();
  const { view, session, prefs, updatePrefs, openSessionModal, openRules } = app;
  const youId = session?.playerId ?? view?.you.id ?? '';
  const [busy, setBusy] = useState(false);
  const [buildMode, setBuildMode] = useState<BuildMode>(null);
  const [selected, setSelected] = useState<BoardPick | null>(null);
  const [victimFor, setVictimFor] = useState<{ hexId: HexId; knight: boolean } | null>(null);
  const [modal, setModal] = useState<'bank' | 'offer' | 'monopoly' | 'yop' | null>(null);
  const [tab, setTab] = useState<'history' | 'chat' | 'offers'>('history');
  const [drawer, setDrawer] = useState<null | 'left' | 'right'>(null);
  const [tut, setTut] = useState<TutorialFlow>({ step: prefs.tutorialSeen ? -1 : 0 });
  const [offerPreset, setOfferPreset] = useState<{ toPlayerId: PlayerId; give: Partial<Record<ResourceKind, number>>; want: Partial<Record<ResourceKind, number>> } | undefined>();
  const [counterOfferId, setCounterOfferId] = useState<string | null>(null);
  const [reward, setReward] = useState<{ seq: number; gains: { resource: string; count: number }[] } | null>(null);
  // Aviso genérico de game-feel (troca/dev): só percepção, some sozinho, nunca trava input.
  const [notice, setNotice] = useState<{ key: number; text: string } | null>(null);
  const feedRef = useRef<{ offers: OfferView[]; devIds: Set<string>; tradeSeq: number } | null>(null);
  // Guarda anti-duplo-envio: cliques repetidos antes do re-render não disparam 2x.
  const inflightRef = useRef(false);
  const prodSeenRef = useRef<{ roll: number; res: Record<ResourceKind, number> } | null>(null);

  // Saída do modo cavaleiro via Esc: fecha o picker de vítima primeiro,
  // senão sai do modo sem consumir a carta (restaura as interações).
  useEffect(() => {
    if (buildMode !== 'knight') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (victimFor) setVictimFor(null);
      else {
        setSelected(null);
        setBuildMode(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [buildMode, victimFor]);

  const geo = useMemo(() => (view ? getGeometry(view) : null), [view]);
  const legal = useMemo(
    () => (view && geo ? legalBuildTargets(view, geo, youId) : null),
    [view, geo, youId],
  );

  // Inicia tutorial na primeira partida.
  useEffect(() => {
    if (!prefs.tutorialSeen && tut.step === -1) setTut({ step: 0 });
  }, []);

  const advanceTutorial = useCallback(
    (action: string) => {
      setTut((t) => {
        if (t.step < 0) return t;
        const expected = ['roll', 'build', 'bank', 'dev'][t.step];
        if (expected && action !== expected) return t;
        const next = t.step + 1;
        if (next >= TUTORIAL_STEPS.length) {
          updatePrefs({ tutorialSeen: true });
          return { step: -1 };
        }
        return { step: next };
      });
    },
    [updatePrefs],
  );

  const finishTutorial = () => {
    setTut({ step: -1 });
    updatePrefs({ tutorialSeen: true });
  };

  const send = useCallback(
    async (payload: GameCommand, sfxName?: Parameters<typeof playSfx>[0], tutorialAction?: string) => {
      if (inflightRef.current) return false;
      inflightRef.current = true;
      setBusy(true);
      try {
        const ok = mock && app.sendMockGame ? await app.sendMockGame(payload) : await app.sendGame(payload);
        if (ok) {
          if (sfxName) playSfx(sfxName);
          setBuildMode(null);
          setSelected(null);
          if (tutorialAction) advanceTutorial(tutorialAction);
        }
        return ok;
      } finally {
        inflightRef.current = false;
        setBusy(false);
      }
    },
    [app, mock, advanceTutorial],
  );

  if (!view || !geo || !legal) {
    return (
      <div className="home-wrap">
        <p style={{ color: 'var(--parchment)', fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>
          Carregando a ilha…
        </p>
      </div>
    );
  }

  // Modo Hub: fim de partida volta para a sala do Hub (link direto, sem navegação manual).
  const hubUrl = useMemo(() => parseHubParams(window.location.search)?.hubUrl || null, []);

  const winner = view.winnerId != null;

  // Gate da estrada paga: custo (1 tijolo + 1 madeira) ou estrada gratuita da carta.
  // O Board destaca `legal.*` direto mesmo com mode none, então o legal entregue
  // a ele também é filtrado (boardLegal) — o gate do boardMode sozinho não segura.
  const freeRoadsLeft = view.pending?.type === 'road_building' ? view.pending.roadsLeft ?? 0 : 0;
  const roadGateOpen = canEnterRoadMode(view.you.resources, freeRoadsLeft);
  const boardLegal = useMemo(() => {
    if (buildMode === 'free_road' || view.phase === 'dev_road_building') return legal;
    if (view.phase === 'setup_road' && view.setupCurrentPlayerId === youId) return legal;
    return gateRoadHighlights(legal, roadGateOpen);
  }, [legal, buildMode, view.phase, view.pending, view.setupCurrentPlayerId, view.you.resources, youId]);

  // ----- modo do tabuleiro -----
  const robberHexes = useMemo(() => legalRobberHexes(view, youId), [view, youId]);
  const knightHexes = useMemo(() => (buildMode === 'knight' ? legalKnightHexes(view, youId) : []), [view, youId, buildMode]);
  const boardMode: BoardMode = useMemo(() => {
    if (winner) return { kind: 'none', label: '' };
    if (view.phase === 'robber' && view.activePlayerId === youId) return { kind: 'robber', hexes: robberHexes, label: 'Escolha o novo hex do ladrão' };
    if (buildMode === 'knight') return { kind: 'robber', hexes: knightHexes, label: 'Cavaleiro: escolha o hex' };
    if (view.phase === 'setup_settlement' && view.setupCurrentPlayerId === youId) {
      return { kind: 'vertex', vertices: legal.setupVertices, label: 'Coloque um assentamento' };
    }
    if (view.phase === 'setup_road' && view.setupCurrentPlayerId === youId) {
      return { kind: 'edge', edges: legal.setupEdges, label: 'Coloque a estrada ao lado' };
    }
    if (buildMode === 'road') {
      // Gate de custo: sem 1 tijolo + 1 madeira (e sem estrada gratuita), não há placement nem destaques.
      if (!roadGateOpen) return { kind: 'none', label: '' };
      return { kind: 'edge', edges: legal.roadEdges, label: 'Escolha a aresta da estrada' };
    }
    if (buildMode === 'free_road') return { kind: 'edge', edges: legal.freeRoadEdges.length ? legal.freeRoadEdges : legal.roadEdges, label: 'Estrada gratuita' };
    // R2: sobrevive ao send (que zera o buildMode) e ao reload — a fase da view decide.
    if (isOwnFreeRoadPhase(view, youId)) return { kind: 'edge', edges: legal.freeRoadEdges.length ? legal.freeRoadEdges : legal.roadEdges, label: 'Estrada gratuita' };
    if (buildMode === 'settlement') return { kind: 'vertex', vertices: legal.settlementVertices, label: 'Escolha o local do assentamento' };
    if (buildMode === 'city') return { kind: 'vertex', vertices: legal.cityVertices, label: 'Escolha a casa para promover a cidade' };
    return { kind: 'none', label: '' };
  }, [winner, view, youId, buildMode, robberHexes, knightHexes, legal]);

  // ----- interação com o tabuleiro -----
  const handlePick = async (pick: BoardPick) => {
    if (boardMode.kind === 'robber' || buildMode === 'knight') {
      if (pick.type !== 'hex') return;
      const knight = buildMode === 'knight';
      const victims = robberVictims(view, geo, pick.id, youId);
      if (victims.length === 0) {
        await send({ type: knight ? 'play_knight' : 'move_robber', hexId: pick.id }, 'thunk');
        return;
      }
      if (victims.length === 1) {
        await send({ type: knight ? 'play_knight' : 'move_robber', hexId: pick.id, victimId: victims[0] }, 'thunk');
        return;
      }
      setVictimFor({ hexId: pick.id, knight });
      return;
    }
    // Defesa em profundidade: fora de um modo de aresta não há seleção de estrada
    // (o Board filtra pelo legal, mas o gate aqui impede o balão de confirmação).
    if (pick.type === 'edge' && boardMode.kind !== 'edge') return;
    setSelected(pick);
    playSfx('select');
  };

  const cancelSelection = () => {
    setSelected(null);
    setBuildMode((m) => cancelBuildMode(m));
  };

  const confirmSelection = async () => {
    if (!selected) return;
    if (view.phase === 'setup_settlement' && view.setupCurrentPlayerId === youId) {
      await send({ type: 'setup_settlement', vertexId: selected.id as VertexId }, 'place');
      return;
    }
    if (view.phase === 'setup_road' && view.setupCurrentPlayerId === youId) {
      await send({ type: 'setup_road', edgeId: selected.id as EdgeId }, 'place');
      return;
    }
    // Sem ramo válido (buildMode null fora da free_road da fase): nunca dispara.
    if (buildMode == null && !isOwnFreeRoadPhase(view, youId)) return;
    if (buildMode === 'road') {
      // Defesa em profundidade: sem custo e sem estrada gratuita, nunca dispara comando.
      if (!roadGateOpen || boardMode.kind !== 'edge') return;
      await send({ type: 'build_road', edgeId: selected.id as EdgeId }, 'place', 'build');
    }
    if (buildMode === 'free_road' || isOwnFreeRoadPhase(view, youId)) await send({ type: 'place_free_road', edgeId: selected.id as EdgeId }, 'place');
    if (buildMode === 'settlement') await send({ type: 'build_settlement', vertexId: selected.id as VertexId }, 'place', 'build');
    if (buildMode === 'city') await send({ type: 'build_city', vertexId: selected.id as VertexId }, 'thunk', 'build');
  };

  const startBuild = (kind: 'road' | 'settlement' | 'city') => {
    // TurnBar desabilita o botão sem recurso (tooltip "Falta …"); defesa em profundidade aqui.
    if (kind === 'road' && !roadGateOpen) return;
    setSelected(null);
    setBuildMode(kind);
    setDrawer(null);
    playSfx('select');
  };

  // ----- dev cards (TurnBar espelha servidor + HandPanel; jogada vai pelo send) -----
  const playableDevs = useMemo(
    () => playableDevCounts(view, youId),
    [view.you.devCards, view.you.boughtThisTurn, view.you.playedActionCardThisTurn, view.phase, view.activePlayerId, youId],
  );

  const playDev = async (kind: DevCardKind) => {
    if (kind === 'knight') {
      setBuildMode('knight');
      return;
    }
    if (kind === 'monopoly') {
      setModal('monopoly');
      return;
    }
    if (kind === 'yearOfPlenty') {
      setModal('yop');
      return;
    }
    if (kind === 'roadBuilding') {
      const ok = await send({ type: 'play_road_building' }, 'coins');
      if (ok) setBuildMode('free_road');
    }
  };

  // ----- ofertas -----
  const respondOffer = (offerId: string, response: 'accept' | 'reject') => {
    void send({ type: 'respond_trade', offerId, response }, response === 'accept' ? 'trade' : 'deny');
  };
  const cancelOffer = (offerId: string) => {
    void send({ type: 'cancel_trade', offerId }, 'deny');
  };
  // Contra-oferta do destinatário: modal pré-preenchido invertido; o confirm
  // envia `counter_offer {offerId,give,want}` em vez de `propose_trade`.
  const openCounter = (offer: OfferView) => {
    setOfferPreset(counterPresetFor(offer));
    setCounterOfferId(offer.id);
    setModal('offer');
  };
  const closeOfferModal = () => {
    setModal(null);
    setOfferPreset(undefined);
    setCounterOfferId(null);
  };
  const sendChat = (text: string) => {
    if (mock) return;
    void app.sendLobby({ type: 'chat', text }).then(() => playSfx('chat'));
  };

  // ----- toast de produção: o que EU ganhei na rodada -----
  // O GameView não projeta o byResource da produção (server/views.ts rende só texto);
  // o ganho próprio sai do delta da mão entre a rolagem anterior e a atual.
  useEffect(() => {
    const roll = Math.max(latestKindSeq(view.history, 'dice'), latestKindSeq(view.history, 'production'));
    const prev = prodSeenRef.current;
    prodSeenRef.current = { roll, res: { ...view.you.resources } };
    if (prev === null) return; // baseline ao abrir a sala: não toasta o histórico
    if (roll > prev.roll) {
      const gains = productionGains(prev.res, view.you.resources);
      if (gains.length > 0) setReward({ seq: roll, gains });
    }
  }, [view]);

  // Auto-dismiss ~3s (só visual; nunca trava input).
  useEffect(() => {
    if (!reward) return;
    const t = setTimeout(() => setReward(null), 3000);
    return () => clearTimeout(t);
  }, [reward]);

  // ----- avisos de game-feel: trocas e compra de dev (diff de ofertas/mão + kind do histórico) -----
  // Sem mudança de contrato: lê só view.offers, view.you.devCards e history.{seq,kind}.
  useEffect(() => {
    const prev = feedRef.current;
    if (!prev) {
      const last = lastTradeKind(view.history);
      feedRef.current = {
        offers: view.offers,
        devIds: new Set(view.you.devCards.map((c) => c.id)),
        tradeSeq: last?.seq ?? 0,
      };
      return; // baseline ao abrir a sala: não toasta o estado atual
    }
    const buy = devBuyNotice(prev.devIds, view.you.devCards);
    if (buy) {
      setNotice({ key: Date.now(), text: buy.text });
      playSfx('dev');
    }
    if (offerGoneInvolvingMe(prev.offers, view.offers, youId)) {
      const last = view.history
        .filter((h) => h.seq > prev.tradeSeq && (h.kind === 'trade_accepted' || h.kind === 'trade_rejected' || h.kind === 'trade_cancelled'))
        .reduce<null | (typeof view.history)[number]>((best, h) => (!best || h.seq > best.seq ? h : best), null);
      const n = tradeEndNotice(last?.kind ?? null);
      if (last && n) {
        prev.tradeSeq = last.seq;
        setNotice({ key: last.seq, text: n.text });
        if (n.sfx) playSfx(n.sfx);
      }
    }
    const incoming = incomingOffers(prev.offers, view.offers, youId);
    if (incoming.length > 0) {
      const from = view.players.find((p) => p.id === incoming[0].fromPlayerId)?.name ?? 'Um jogador';
      setNotice({ key: Date.now(), text: `${from} propôs uma troca para você — abra Ofertas.` });
      playSfx('trade');
      setTab('offers');
    }
    prev.offers = view.offers;
    prev.devIds = new Set(view.you.devCards.map((c) => c.id));
  }, [view, youId]);

  // Auto-dismiss ~3.5s (só visual; nunca trava input).
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // descarte obrigatório
  const discardPending = view.pending?.type === 'discard' && view.pending.yourAction;

  const phaseInstruction =
    view.phase === 'robber' && view.activePlayerId === youId
      ? 'Mova o ladrão para outro hex da ilha.'
      : view.phase === 'setup_settlement' && view.setupCurrentPlayerId === youId
        ? 'Escolha um local para o assentamento (destaque no tabuleiro).'
        : view.phase === 'setup_road' && view.setupCurrentPlayerId === youId
          ? 'Coloque a estrada ao lado do assentamento recém-colocado.'
          : buildMode === 'road' || buildMode === 'settlement' || buildMode === 'city'
            ? 'Clique na posição destacada no tabuleiro e confirme.'
            : buildMode === 'free_road' || isOwnFreeRoadPhase(view, youId)
              ? 'Estradas gratuitas: clique nas arestas destacadas.'
              : buildMode === 'knight'
                ? 'Cavaleiro: escolha o hex do ladrão.'
                : null;

  const confirmAlive =
    selected != null &&
    shouldShowConfirm({
      selected,
      boardMode,
      buildMode,
      phase: view.phase,
      setupTurn: view.setupCurrentPlayerId === youId,
      roadGateOpen,
      ownFreeRoad: isOwnFreeRoadPhase(view, youId),
    });

  return (
    <div className="game-root">
      <div className="area-players">
        <PlayersTop view={view} youId={youId} />
      </div>

      {drawer && <div className="drawer-scrim" onClick={() => setDrawer(null)} />}
      <div className={`area-hand drawer-left${drawer === 'left' ? ' open' : ''}`}>
        <HandPanel view={view} youId={youId} />
      </div>

      <div className="area-main">
        <div className="board-stage" style={{ position: 'absolute', inset: 0 }}>
          <Board
            view={view}
            geo={geo}
            legal={boardLegal}
            mode={boardMode}
            selected={selected}
            onPick={(p) => void handlePick(p)}
            youId={youId}
          />
        </div>

        <div className="board-toolbar mobile-only" style={{ left: 10, right: 'auto' }}>
          <button type="button" aria-label="Abrir sua mão" onClick={() => setDrawer(drawer === 'left' ? null : 'left')}>
            🎴
          </button>
          <button type="button" aria-label="Abrir painéis" onClick={() => setDrawer(drawer === 'right' ? null : 'right')}>
            📋
          </button>
        </div>

        {phaseInstruction && !selected && !isKnightMode(buildMode) && (
          <div className="confirm-float" style={{ pointerEvents: 'none' }}>
            <span style={{ fontWeight: 700 }}>{phaseInstruction}</span>
          </div>
        )}

        {reward && (
          <div className="confirm-float" style={{ pointerEvents: 'none' }}>
            <RewardToast gains={reward.gains} />
          </div>
        )}

        {notice && !confirmAlive && (
          <div className="confirm-float notice-float" role="status" style={{ pointerEvents: 'none' }}>
            <span style={{ fontWeight: 700 }}>{notice.text}</span>
          </div>
        )}

        {confirmAlive && (
          <div className="confirm-float" role="region" aria-label="Confirmação da jogada">
            <span style={{ fontWeight: 700 }}>
              {boardMode.label || 'Confirmar posição'}
            </span>
            <button type="button" className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void confirmSelection()}>
              {busy ? 'Enviando…' : confirmLabelFor({
                phase: view.phase,
                setupTurn: view.setupCurrentPlayerId === youId,
                buildMode,
                ownFreeRoad: isOwnFreeRoadPhase(view, youId),
              })}
            </button>
            <button type="button" className="btn btn-ghost" style={{ color: 'var(--ink)', borderColor: 'var(--parchment-shadow)' }} onClick={cancelSelection}>
              Cancelar
            </button>
          </div>
        )}

        {isKnightMode(buildMode) && !selected && !victimFor && (
          <div className="confirm-float" role="region" aria-label="Cancelar cavaleiro">
            <span style={{ fontWeight: 700 }}>{boardMode.label || 'Cavaleiro: escolha o hex'}</span>
            <button type="button" className="btn btn-ghost" style={{ color: 'var(--ink)', borderColor: 'var(--parchment-shadow)' }} onClick={cancelSelection}>
              Cancelar cavaleiro (Esc)
            </button>
          </div>
        )}
      </div>

      <div className={`area-side drawer-right${drawer === 'right' ? ' open' : ''}`}>
        <SideTabs
          view={view}
          youId={youId}
          activeTab={tab}
          onTab={setTab}
          onRespond={respondOffer}
          onCancel={cancelOffer}
          onCounter={openCounter}
          onSendChat={sendChat}
        />
      </div>

      <TurnBar
        view={view}
        youId={youId}
        busy={busy}
        rollSeq={Math.max(latestKindSeq(view.history, 'dice'), 0)}
        onRoll={() => void send({ type: 'roll_dice' }, 'dice', 'roll')}
        onBuild={startBuild}
        onBuyDev={() => void send({ type: 'buy_dev_card' }, undefined, 'dev')}
        onBankTrade={() => setModal('bank')}
        onOfferTrade={() => {
          setOfferPreset(undefined);
          setCounterOfferId(null);
          setModal('offer');
        }}
        onEndTurn={() => void send({ type: 'end_turn' })}
        onFinishFreeRoads={() => void send({ type: 'finish_road_building' })}
        onHelp={openRules}
        onSession={openSessionModal}
        playableDevs={playableDevs}
        onPlayDev={(k) => void playDev(k)}
      />

      {/* modais */}
      {modal === 'bank' && (
        <BankTradeModal
          view={view}
          onClose={() => setModal(null)}
          onConfirm={(give, want) => {
            setModal(null);
            void send({ type: 'bank_trade', give, want }, 'coins');
          }}
        />
      )}
      {modal === 'offer' && (
        <OfferTradeModal
          view={view}
          youId={youId}
          preset={offerPreset}
          onClose={closeOfferModal}
          onConfirm={(toPlayerId, give, want) => {
            const target = counterOfferId;
            closeOfferModal();
            if (target) void send({ type: 'counter_offer', offerId: target, give, want }, 'trade');
            else void send({ type: 'propose_trade', toPlayerId, give, want }, 'trade');
          }}
        />
      )}
      {modal === 'monopoly' && (
        <MonopolyModal
          onClose={() => setModal(null)}
          onPick={(r) => {
            setModal(null);
            void send({ type: 'play_monopoly', resource: r }, 'coins');
          }}
        />
      )}
      {modal === 'yop' && (
        <YearOfPlentyModal
          onClose={() => setModal(null)}
          onPick={(resources) => {
            setModal(null);
            void send({ type: 'play_year_of_plenty', resources }, 'coins');
          }}
        />
      )}
      {discardPending && (
        <DiscardModal
          view={view}
          onConfirm={(cards) => {
            void send({ type: 'discard', cards });
          }}
        />
      )}
      {victimFor && (
        <VictimPicker
          view={view}
          victimIds={robberVictims(view, geo, victimFor.hexId, youId)}
          onCancel={() => setVictimFor(null)}
          onPick={(victimId) => {
            const v = victimFor;
            setVictimFor(null);
            void send({ type: v.knight ? 'play_knight' : 'move_robber', hexId: v.hexId, victimId }, 'thunk');
          }}
        />
      )}

      {tut.step >= 0 && !winner && (
        <Tutorial step={tut.step} onNext={() => setTut((t) => ({ step: Math.min(t.step + 1, TUTORIAL_STEPS.length - 1) }))} onSkip={finishTutorial} onFinish={finishTutorial} />
      )}

      {winner && (
        <ResultScreen
          view={view}
          youId={youId}
          onHome={app.leaveRoom}
          hubUrl={hubUrl}
          isHost={view.players.some((p) => p.id === youId && p.isHost)}
          onRematch={() => void app.sendLobby({ type: 'start_game' })}
        />
      )}
    </div>
  );
}
