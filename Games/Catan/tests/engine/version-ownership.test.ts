// Item 11: autoridade única da versão — o motor NÃO altera `version`
// (o +1/comando vive só na borda de persistência do servidor).
// RED: applyCommand hoje faz state.version + 1.
import { describe, expect, it } from 'vitest';
import { applyCommand, legalBuildTargets } from '../../src/engine';
import { activeId, makeRng, newGame, okState } from './helpers';

describe('item 11 — motor preserva version', () => {
  it('applyCommand bem-sucedido não altera version (servidor dá o +1)', () => {
    const s = newGame(3, 'v11');
    expect(s.version).toBe(0);
    const actor = activeId(s);
    const hints = legalBuildTargets(s, actor);
    const res = applyCommand(s, actor, { type: 'setup_settlement', vertexId: hints.setupVertices[0] }, { rng: makeRng('v11') });
    expect(okState(res).version).toBe(s.version);
  });

  it('sequência de comandos no motor mantém version estável', () => {
    let s = newGame(2, 'v11-seq');
    for (let i = 0; i < 4; i += 1) {
      const actor = activeId(s);
      const hints = legalBuildTargets(s, actor);
      const cmd =
        s.phase === 'setup_settlement'
          ? ({ type: 'setup_settlement', vertexId: hints.setupVertices[0] } as const)
          : ({ type: 'setup_road', edgeId: hints.setupEdges[0] } as const);
      s = okState(applyCommand(s, actor, cmd, { rng: makeRng(`v11-${i}`) }));
      expect(s.version).toBe(0);
    }
  });
});
