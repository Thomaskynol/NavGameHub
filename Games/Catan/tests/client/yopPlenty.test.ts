// Item 8 (LOTE 4): Fartura permite 2x o mesmo recurso.
// RED: toggle empilha até 2 (0→1→2→0); servidor já aceita [A,A] (commands 435-459).
import { describe, expect, it } from 'vitest';
import { yearOfPlentyToggle } from '../../src/client/game/modals';

describe('yearOfPlentyToggle (Fartura empilha par igual)', () => {
  it('1º clique seleciona', () => {
    expect(yearOfPlentyToggle([], 'lumber')).toEqual(['lumber']);
  });

  it('2º clique no MESMO recurso empilha [A,A] (servidor aceita)', () => {
    expect(yearOfPlentyToggle(['lumber'], 'lumber')).toEqual(['lumber', 'lumber']);
  });

  it('3º clique no mesmo recurso cheio (2x) zera', () => {
    expect(yearOfPlentyToggle(['lumber', 'lumber'], 'lumber')).toEqual([]);
  });

  it('recursos distintos acumulam até 2', () => {
    expect(yearOfPlentyToggle(['lumber'], 'brick')).toEqual(['lumber', 'brick']);
  });

  it('cheio com par distinto + novo troca o mais antigo', () => {
    expect(yearOfPlentyToggle(['lumber', 'brick'], 'grain')).toEqual(['brick', 'grain']);
  });

  it('cheio [A,B] + clique em A forma par [B,A]→[A,A] no seguinte', () => {
    expect(yearOfPlentyToggle(['lumber', 'brick'], 'lumber')).toEqual(['brick', 'lumber']);
    expect(yearOfPlentyToggle(['brick', 'lumber'], 'lumber')).toEqual(['lumber', 'lumber']);
  });

  it('par igual confirma: payload [ore,ore] válido (1 ou 2 cartas)', () => {
    const picked = yearOfPlentyToggle(yearOfPlentyToggle([], 'ore'), 'ore');
    expect(picked).toEqual(['ore', 'ore']);
    expect(picked.length).toBe(2);
  });
});
