'use strict';
// LOTE 1 — bugs 1-4 (RED→GREEN por bug; ver decisão em cada seção).
// Bug 1: skill (frost-beam, faixa/área) vs __monster__ gastava sem dano:
//   canal guardava `target: d.id` (undefined p/ monstro) e o tick cancelava.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sim = require('../lib/sim');

function frostBuild(over = {}) {
  return {
    weapon: 'frost', q: 'frostbite', w: 'frost-beam', e: 'freezing-wind',
    weaponPassive: 'frost', offhand: 'shield',
    head: 'mercenary-hood', headActive: 'cleanse', headPassive: 'swiftness',
    chest: 'mercenary-jacket', chestActive: 'bloodlust', chestPassive: 'swiftness',
    boots: 'mercenary-shoes', bootsActive: 'dodge', bootsPassive: 'swiftness',
    cape: 'bridgewatch',
    ...over,
  };
}
function ctxPVE(build) {
  const m = sim.createMatch('T', { mode: 'pve' });
  sim.joinPlayer(m, 'p1', 'Solo', build);
  sim.setReady(m, 'p1', true);
  const p1 = m.players.get('p1');
  p1.x = 10; p1.y = 10;
  m.monster.x = 15; m.monster.y = 10; // alcance 12 do beam, sem parede no caminho
  sim.tick(m, 1000);
  p1.energy = 9999;
  return { m, p1 };
}

// ---------- BUG 1 ----------
test('lote1-bug1: frost-beam no __monster__ causa dano (não gasta sem dano)', () => {
  const { m, p1 } = ctxPVE(frostBuild());
  const hp0 = m.monster.hp;
  const e0 = p1.energy;
  const r = sim.useSkill(m, 'p1', 'W', '__monster__');
  assert.ok(r.ok, `beam aceito no monstro: ${r.error || ''}`);
  assert.ok(p1.energy < e0, 'gastou energia');
  assert.equal(p1.channel && p1.channel.target, '__monster__', 'canal preserva identidade do monstro');
  sim.tick(m, 400); // 1º tick do canal (+300ms)
  assert.ok(m.monster.hp < hp0, `monstro sofreu dano do beam (${hp0} -> ${m.monster.hp})`);
});

// ---------- BUG 2 ----------
test('lote1-bug2: snapshot expõe monster.effects (lista, tolerável vazia)', () => {
  const m = sim.createMatch('T', { mode: 'pve' });
  const axe = {
    weapon: 'battleaxe', q: 'rending-strike', w: 'deadly-chop', e: 'blood-bandit',
    weaponPassive: 'deep-cuts', offhand: 'shield',
    head: 'mercenary-hood', headActive: 'cleanse', headPassive: 'swiftness',
    chest: 'mercenary-jacket', chestActive: 'bloodlust', chestPassive: 'swiftness',
    boots: 'mercenary-shoes', bootsActive: 'dodge', bootsPassive: 'swiftness',
    cape: 'bridgewatch',
  };
  sim.joinPlayer(m, 'p1', 'Solo', axe);
  sim.setReady(m, 'p1', true);
  const p1 = m.players.get('p1');
  p1.x = 10; p1.y = 10; m.monster.x = 12; m.monster.y = 10;
  sim.tick(m, 1000); p1.energy = 9999;
  const r = sim.useSkill(m, 'p1', 'Q', '__monster__');
  assert.ok(r.ok, `strike no monstro: ${r.error || ''}`);
  const snap = sim.snapshot(m);
  assert.ok(Array.isArray(snap.monster.effects), 'monster.effects é lista');
  assert.ok(snap.monster.effects.length > 0, 'sangramento do monstro aparece no snapshot');
  assert.ok(Array.isArray(snap.monster.efeitos), 'alias PT-BR monster.efeitos existe');
});

test('lote1-bug2: snapshot expõe finish em curso + finisher na vítima', () => {
  const m = sim.createMatch('T', { mode: 'ffa', durationSec: 300 });
  const b = frostBuild({ weapon: 'battleaxe', q: 'rending-strike', w: 'deadly-chop', e: 'blood-bandit', weaponPassive: 'deep-cuts' });
  sim.joinPlayer(m, 'p1', 'Ana', b);
  sim.joinPlayer(m, 'p2', 'Beto', b);
  sim.setReady(m, 'p1', true); sim.setReady(m, 'p2', true);
  const p1 = m.players.get('p1'), p2 = m.players.get('p2');
  p1.x = 10; p1.y = 10; p2.x = 11; p2.y = 10;
  sim.tick(m, 4000);
  // Caído manual (PvP mata direto; caído só via monstro/ambiente — estado válido §10).
  p2.knocked = true; p2.knockedUntil = m.time + 15000; p2.gettingUpUntil = 0; p2.hp = 1;
  const r = sim.useSkill(m, 'p1', 'FINISH', 'p2');
  assert.ok(r.ok, `finish inicia: ${r.error || ''}`);
  const snap = sim.snapshot(m);
  const s1 = snap.players.find((p) => p.id === 'p1');
  const s2 = snap.players.find((p) => p.id === 'p2');
  assert.ok(s1.finish && s1.finish.target === 'p2', 'atacante expõe finish com alvo');
  assert.ok(Number.isFinite(s1.finish.msLeft) && s1.finish.msLeft > 0 && s1.finish.msLeft <= 5000, 'finish expõe progresso em ms');
  assert.equal(s2.finisher, 'p1', 'vítima expõe finisher');
});

// ---------- BUG 3 ----------
test('lote1-bug3: pveReset heal:true zera SÓ cura (dano/DPS reais preservados)', () => {
  const { m } = ctxPVE(frostBuild());
  const r1 = sim.hitMonster(m, 'p1', 200, m.time);
  assert.ok(r1.ok && m.pve.dmgTotal > 0, 'dano real acumulado');
  const rh = sim.healDummy(m, 'p1', 213, m.time); // holy-flash 213
  assert.ok(rh.ok && m.pve.healTotal > 0, 'cura real acumulada');
  const dmgAntes = m.pve.dmgTotal, winAntes = m.pve.dmgWindow.length;
  sim.pveResetStats(m, true);
  assert.equal(m.pve.healTotal, 0, 'heal:true zera cura');
  assert.equal(m.pve.dmgTotal, dmgAntes, 'heal:true NÃO arrasta dano junto');
  assert.equal(m.pve.dmgWindow.length, winAntes, 'DPS preservado no reset de cura');
  // Segunda metade com cura NÃO-zero: sem heal deve zerar dano/DPS e PRESERVAR a cura
  // (com healTotal 0 o assert abaixo não discriminaria limpeza indevida).
  const rh2 = sim.healDummy(m, 'p1', 213, m.time);
  assert.ok(rh2.ok && m.pve.healTotal > 0, 'cura semeada de novo antes do reset de dano');
  const healAntes = m.pve.healTotal;
  sim.pveResetStats(m, false);
  assert.equal(m.pve.dmgTotal, 0, 'sem heal zera dano');
  assert.deepEqual(m.pve.dmgWindow, [], 'sem heal zera janela do DPS');
  assert.equal(m.pve.healTotal, healAntes, 'sem heal PRESERVA a cura');
});

// ---------- BUG 4 ----------
// DECISÃO lote1-bug4 (registrada também no código, sim.js rending-rage): os
// "2,5s" do catálogo são a JANELA de reset do combo (confirmada D.2), não o CD
// por etapa; valores por etapa irrecuperáveis → hipótese CD 1,2s/etapa
// (equipment.json rending-rage approx, catálogo cd 1.2). Este teste trava o
// comportamento decidido: etapas cabem na janela, CD bloqueia etapa imediata,
// janela expirada reinicia o combo sem salto.
function ctxRage() {
  const m = sim.createMatch('T', { mode: 'pve' });
  const axe = frostBuild({ weapon: 'battleaxe', q: 'rending-rage', w: 'deadly-chop', e: 'blood-bandit', weaponPassive: 'deep-cuts' });
  sim.joinPlayer(m, 'p1', 'Solo', axe);
  sim.setReady(m, 'p1', true);
  const p1 = m.players.get('p1');
  p1.x = 10; p1.y = 10; m.monster.x = 11; m.monster.y = 10;
  sim.tick(m, 1000);
  p1.energy = 9999;
  return { m, p1 };
}
test('lote1-bug4: rending-rage CD 1,2s/etapa cabe na janela combo 2,5s', () => {
  const { m, p1 } = ctxRage();
  const hp0 = m.monster.hp;
  const r1 = sim.useSkill(m, 'p1', 'Q', '__monster__');
  assert.ok(r1.ok, `etapa 1: ${r1.error || ''}`);
  assert.equal(p1.cd.q - m.time, 1200, 'CD 1,2s por etapa (catálogo cd 1.2)');
  assert.equal(p1.searingStage, 1, 'etapa 1 arma combo');
  const rFast = sim.useSkill(m, 'p1', 'Q', '__monster__');
  assert.ok(!rFast.ok, 'etapa imediata bloqueada pelo CD da etapa');
  sim.tick(m, 1300); p1.energy = 9999; // expira CD, dentro da janela 2,5s
  const r2 = sim.useSkill(m, 'p1', 'Q', '__monster__');
  assert.ok(r2.ok, `etapa 2 dentro da janela: ${r2.error || ''}`);
  assert.equal(p1.searingStage, 2, 'etapa 2 avança combo');
  assert.ok(m.monster.hp < hp0, 'etapas 1-2 causam dano');
  sim.tick(m, 1300); p1.energy = 9999; // CD expirado, ainda dentro da janela da etapa 2
  const x0 = p1.x;
  const r3 = sim.useSkill(m, 'p1', 'Q', '__monster__', { x: 15, y: 10 });
  assert.ok(r3.ok, `etapa 3 (salto) dentro da janela: ${r3.error || ''}`);
  assert.ok(Math.abs(p1.x - x0) > 0.5, '3ª etapa salta ao ponto dentro da janela');
  assert.equal(p1.searingStage, 0, 'combo reinicia após a 3ª etapa');
});
test('lote1-bug4: janela expirada reinicia combo sem salto', () => {
  const { m, p1 } = ctxRage();
  assert.ok(sim.useSkill(m, 'p1', 'Q', '__monster__').ok, 'etapa 1');
  sim.tick(m, 1300); p1.energy = 9999;
  assert.ok(sim.useSkill(m, 'p1', 'Q', '__monster__').ok, 'etapa 2');
  sim.tick(m, 2600); p1.energy = 9999; // além da janela 2,5s da etapa 2
  const hpAntes = m.monster.hp, x0 = p1.x;
  const r = sim.useSkill(m, 'p1', 'Q', '__monster__', { x: 12, y: 10 });
  assert.ok(r.ok, `Q após janela: ${r.error || ''}`);
  assert.equal(p1.searingStage, 1, 'combo recomeça da etapa 1');
  assert.equal(p1.x, x0, 'sem salto fora da janela');
  assert.ok(m.monster.hp < hpAntes, 'etapa 1 (cone) ainda causa dano');
});
