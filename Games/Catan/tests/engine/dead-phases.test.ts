// Item 15: fases mortas dev_monopoly/dev_year_of_plenty nunca travam a mesa.
// O motor resolve monopólio/fartura de forma atômica; se um estado legado
// contiver essas fases, o comando deve seguir (volta ao returnPhase) em vez
// de travar tudo com WRONG_PHASE.
// RED: hoje o motor responde WRONG_PHASE nessas fases.
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../src/engine';
import { finishSetup, makeRng, newGame } from './helpers';

function legacyPhase(s: Parameters<typeof applyCommand>[0], phase: string, pending: Parameters<typeof applyCommand>[0]['pending']) {
  const n = structuredClone(s);
  (n as { phase: unknown }).phase = phase;
  n.pending = pending;
  return n;
}

describe('item 15 — fases de resolução mortas não travam', () => {
  it('estado legado dev_monopoly aceita comando (volta ao action)', () => {
    let s = finishSetup(newGame(3, 'dead15'), makeRng('dead15'));
    // pre_roll -> action via dados não-7
    const rolled = applyCommand(s, s.players[s.activeIndex].id, { type: 'roll_dice' }, { rng: { next: () => 0.1 } });
    if (rolled.ok) s = rolled.state;
    const actor = s.players[s.activeIndex].id;
    const legacy = legacyPhase(s, 'dev_monopoly', { type: 'monopoly', playerId: actor });
    const res = applyCommand(legacy, actor, { type: 'end_turn' }, { rng: makeRng('dead15b') });
    expect(res.ok, res.ok ? '' : `${res.error.code}: ${res.error.message}`).toBe(true);
  });

  it('estado legado dev_year_of_plenty aceita comando (volta ao action)', () => {
    let s = finishSetup(newGame(3, 'dead15c'), makeRng('dead15c'));
    const rolled = applyCommand(s, s.players[s.activeIndex].id, { type: 'roll_dice' }, { rng: { next: () => 0.1 } });
    if (rolled.ok) s = rolled.state;
    const actor = s.players[s.activeIndex].id;
    const legacy = legacyPhase(s, 'dev_year_of_plenty', { type: 'year_of_plenty', playerId: actor });
    const res = applyCommand(legacy, actor, { type: 'end_turn' }, { rng: makeRng('dead15d') });
    expect(res.ok, res.ok ? '' : `${res.error.code}: ${res.error.message}`).toBe(true);
  });
});
