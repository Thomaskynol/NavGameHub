// Item 10 (LOTE 4): highlights por buildMode + sem Confirm morto.
// RED: fora de modo nada é alvo/clicável (sem Confirm morto); em modo só os
// highlights do modo aparecem.
import { describe, expect, it } from 'vitest';
import {
  edgeTargetsForMode,
  vertexTargetsForMode,
  type BoardMode,
} from '../../src/client/board/Board';
import type { LegalTargets } from '../../src/client/board/legalClient';
import { shouldShowConfirm } from '../../src/client/screens/Game';

const LEGAL: LegalTargets = {
  settlementVertices: ['set1'],
  cityVertices: ['city1'],
  roadEdges: ['e1', 'e2'],
  freeRoadEdges: ['e3'],
  setupVertices: ['s1'],
  setupEdges: ['se1'],
};

const NONE: BoardMode = { kind: 'none', label: '' };

describe('gates de highlight por BoardMode (Board)', () => {
  it('mode none => nenhum alvo (era tudo clicável: settlement/city/road/setup)', () => {
    expect(vertexTargetsForMode(NONE, LEGAL)).toEqual([]);
    expect(edgeTargetsForMode(NONE, LEGAL)).toEqual([]);
  });

  it('mode vertex => SÓ os vértices do modo (sem vazar city/setup)', () => {
    const mode: BoardMode = { kind: 'vertex', vertices: ['set1'], label: 'x' };
    expect(vertexTargetsForMode(mode, LEGAL)).toEqual(['set1']);
    expect(edgeTargetsForMode(mode, LEGAL)).toEqual([]);
  });

  it('mode edge => SÓ as arestas do modo (sem vazar free/setup)', () => {
    const mode: BoardMode = { kind: 'edge', edges: ['e1'], label: 'x' };
    expect(edgeTargetsForMode(mode, LEGAL)).toEqual(['e1']);
    expect(vertexTargetsForMode(mode, LEGAL)).toEqual([]);
  });

  it('setup usa o próprio mode (vertex/edge do setup), não fallback global', () => {
    const vMode: BoardMode = { kind: 'vertex', vertices: ['s1'], label: 'setup' };
    const eMode: BoardMode = { kind: 'edge', edges: ['se1'], label: 'setup' };
    expect(vertexTargetsForMode(vMode, LEGAL)).toEqual(['s1']);
    expect(edgeTargetsForMode(eMode, LEGAL)).toEqual(['se1']);
  });
});

describe('shouldShowConfirm (sem Confirm morto)', () => {
  const base = {
    phase: 'action',
    setupTurn: false,
    roadGateOpen: true,
    ownFreeRoad: false,
  };

  it('sem seleção => sem Confirm', () => {
    expect(
      shouldShowConfirm({ ...base, selected: null, boardMode: NONE, buildMode: null }),
    ).toBe(false);
  });

  it('fora de modo (boardMode none, buildMode null) com seleção => sem Confirm morto', () => {
    expect(
      shouldShowConfirm({ ...base, selected: { type: 'vertex', id: 'set1' }, boardMode: NONE, buildMode: null }),
    ).toBe(false);
    expect(
      shouldShowConfirm({ ...base, selected: { type: 'edge', id: 'e1' }, boardMode: NONE, buildMode: null }),
    ).toBe(false);
  });

  it('em modo settlement/edge com seleção compatível => Confirm vivo', () => {
    expect(
      shouldShowConfirm({
        ...base,
        selected: { type: 'vertex', id: 'set1' },
        boardMode: { kind: 'vertex', vertices: ['set1'], label: 'x' },
        buildMode: 'settlement',
      }),
    ).toBe(true);
    expect(
      shouldShowConfirm({
        ...base,
        selected: { type: 'edge', id: 'e1' },
        boardMode: { kind: 'edge', edges: ['e1'], label: 'x' },
        buildMode: 'road',
      }),
    ).toBe(true);
  });

  it('road sem custo (gate fechado) => sem Confirm', () => {
    expect(
      shouldShowConfirm({
        ...base,
        roadGateOpen: false,
        selected: { type: 'edge', id: 'e1' },
        boardMode: { kind: 'edge', edges: ['e1'], label: 'x' },
        buildMode: 'road',
      }),
    ).toBe(false);
  });

  it('setup com a vez => Confirm vivo mesmo com buildMode null', () => {
    expect(
      shouldShowConfirm({
        ...base,
        phase: 'setup_settlement',
        setupTurn: true,
        selected: { type: 'vertex', id: 's1' },
        boardMode: { kind: 'vertex', vertices: ['s1'], label: 'x' },
        buildMode: null,
      }),
    ).toBe(true);
  });

  it('free_road da fase (pós-send/reload, buildMode null) => Confirm vivo', () => {
    expect(
      shouldShowConfirm({
        ...base,
        ownFreeRoad: true,
        selected: { type: 'edge', id: 'e3' },
        boardMode: { kind: 'edge', edges: ['e3'], label: 'x' },
        buildMode: null,
      }),
    ).toBe(true);
  });
});
