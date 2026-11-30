'use strict';
// HUD — asserts de VALOR (não presença) no snapshot que o cliente renderiza.
// Cada teste replica a fórmula exata de public/client.js e exige que ela MUDE
// com evento real de jogo (dano/cura/efeito/finish/pve). Verde = HUD exibe
// dado vivo; mutação (valor congelado/mockado) = vermelho (verificado abaixo).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sim = require('../lib/sim');

function B(weapon, q, w, e, extra = {}) {
  return { weapon, q, w, e, offhand: 'torch', head: 'mercenary-hood', chest: 'mercenary-jacket', boots: 'mercenary-shoes', cape: 'bridgewatch', ...extra };
}
function mk(b1, mode = 'ffa') {
  const m = sim.createMatch('T', { mode, durationSec: 300 });
  sim.joinPlayer(m, 'p1', 'Ana', b1);
  if (mode !== 'pve') sim.joinPlayer(m, 'p2', 'Beto', B('battleaxe', 'rending-strike', 'deadly-chop', 'blood-bandit'));
  sim.setReady(m, 'p1', true);
  if (mode !== 'pve') sim.setReady(m, 'p2', true);
  m.players.get('p1').x = 10; m.players.get('p1').y = 10;
  m.players.get('p1').energy = 9999;
  if (mode !== 'pve') { m.players.get('p2').x = 11; m.players.get('p2').y = 10; m.players.get('p2').energy = 9999; }
  return m;
}
const psnap = (m, id) => sim.snapshot(m).players.find((p) => p.id === id);
// client.js:1830 — largura da barra HP da fileira/painel.
const barW = (s) => 100 * s.hp / Math.max(1, s.maxHp);
// client.js:1941 — countdown exibido (decorrido 0→5s a partir do restante).
const dtShow = (msLeft) => (5000 - msLeft) / 1000;

test('HUD (a): barra HP cai com dano real e sobe com cura real', () => {
  const m = mk(B('holy', 'generous-heal', 'sacred-pulse', 'desperate-prayer'));
  const w0 = barW(psnap(m, 'p1'));
  assert.equal(w0, 100, 'cheia antes do dano');
  const r = sim.useSkill(m, 'p2', 'Q', 'p1'); // rending-strike: dano real
  assert.ok(r.ok, `strike aceito: ${r.error || ''}`);
  const s1 = psnap(m, 'p1');
  const w1 = barW(s1);
  assert.ok(w1 <= w0 - 1, `barra caiu ≥1pp com dano real (${w0}% → ${w1}%)`);
  const h = sim.useSkill(m, 'p1', 'Q', 'p1'); // generous-heal em si (FFA: só si)
  assert.ok(h.ok || h.casting, `cura lançada: ${h.error || ''}`);
  sim.tick(m, 600); // cast 500ms conclui
  const s2 = psnap(m, 'p1');
  const w2 = barW(s2);
  assert.ok(s2.hp > s1.hp, `hp subiu com cura real (${s1.hp} → ${s2.hp})`);
  assert.ok(w2 > w1, `barra subiu com cura real (${w1}% → ${w2}%)`);
});

test('HUD (b): countdown finish decresce (restante) e avança (0→5s)', () => {
  const m = mk(B('battleaxe', 'rending-strike', 'deadly-chop', 'blood-bandit'));
  sim.tick(m, 1000);
  const p2 = m.players.get('p2');
  p2.knocked = true; p2.knockedUntil = m.time + 15000; p2.gettingUpUntil = 0; p2.hp = 1;
  const r = sim.useSkill(m, 'p1', 'FINISH', 'p2');
  assert.ok(r.ok, `finish inicia: ${r.error || ''}`);
  const f1 = psnap(m, 'p1').finish;
  assert.ok(f1 && f1.target === 'p2', 'finish expõe alvo');
  assert.ok(f1.msLeft > 0 && f1.msLeft <= 5000, `restante inicial válido (${f1.msLeft})`);
  sim.tick(m, 1000);
  const f2 = psnap(m, 'p1').finish;
  assert.ok(f2 && f2.msLeft < f1.msLeft, `restante decresce (${f1.msLeft} → ${f2.msLeft})`);
  assert.ok(dtShow(f2.msLeft) > dtShow(f1.msLeft), `decorrido avança 0→5s (${dtShow(f1.msLeft).toFixed(1)} → ${dtShow(f2.msLeft).toFixed(1)})`);
  sim.tick(m, 4500); // conclui (5s)
  const s1 = psnap(m, 'p1'), s2 = psnap(m, 'p2');
  assert.ok(!s2.alive && !s2.knocked, 'vítima morta ao fim do countdown');
  assert.ok(s1.kills >= 1, 'kill creditado ao finalizador');
});

test('HUD (c): effects do snapshot tem nome real e expira', () => {
  const m = mk(B('battleaxe', 'rending-strike', 'deadly-chop', 'blood-bandit'), 'pve');
  sim.tick(m, 1000);
  m.players.get('p1').energy = 9999;
  m.monster.x = 12; m.monster.y = 10;
  const r = sim.useSkill(m, 'p1', 'Q', '__monster__');
  assert.ok(r.ok, `strike no monstro: ${r.error || ''}`);
  const nomes = () => sim.snapshot(m).monster.effects.map((e) => e.nome || e.id);
  assert.ok(nomes().includes('sangramento'), `nome real no snapshot (não placeholder): ${nomes().join(',')}`);
  // client.js:1806-1808 — texto do painel = nomes ou 'sem efeitos'.
  const texto = () => { const n = nomes(); return n.length ? n.join(', ') : 'sem efeitos'; };
  assert.ok(/sangramento/i.test(texto()), `painel exibe nome real: "${texto()}"`);
  const rest0 = sim.snapshot(m).monster.effects.find((e) => (e.nome || e.id) === 'sangramento').restante;
  assert.ok(Number.isFinite(rest0) && rest0 > 0, `restante real (${rest0}ms)`);
  sim.tick(m, 1000);
  const rest1 = sim.snapshot(m).monster.effects.find((e) => (e.nome || e.id) === 'sangramento').restante;
  assert.ok(rest1 < rest0, `restante decresce (${rest0} → ${rest1})`);
  let fim = false; // sangramento dura 6s: expira de verdade
  for (let i = 0; i < 10 && !fim; i++) { sim.tick(m, 1000); fim = !nomes().includes('sangramento'); }
  assert.ok(fim, 'efeito expira e some do snapshot');
  assert.equal(texto(), 'sem efeitos', 'painel volta a "sem efeitos"');
});

test('HUD (d): painel treino reflete dano/cura/DPS reais do snapshot', () => {
  const m = mk(B('holy', 'smite', 'sacred-pulse', 'desperate-prayer'), 'pve');
  sim.tick(m, 1000);
  const p1 = m.players.get('p1');
  p1.energy = 9999;
  m.monster.x = 12; m.monster.y = 10; // smite: alcance 13
  m.dummy.x = 10; m.dummy.y = 14; // desperate-E: alcance 13
  const q = sim.useSkill(m, 'p1', 'Q', '__monster__');
  assert.ok(q.ok || q.casting, `smite lançado: ${q.error || ''}`);
  sim.tick(m, 600); sim.tick(m, 400); // cast 500ms + timer 250ms
  let pv = sim.snapshot(m).pve;
  assert.ok(pv.dmgTotal > 0, `dano real acumulado (${pv.dmgTotal})`);
  assert.ok(pv.dps5 > 0, `DPS real na janela 5s (${pv.dps5})`);
  // client.js:1802-1803 — #tr-dano/#tr-dps.
  assert.ok(Math.round(pv.dmgTotal) > 0, '#tr-dano exibiria valor >0');
  assert.ok(Number(Number(pv.dps5).toFixed(1)) > 0, '#tr-dps exibiria valor >0');
  p1.energy = 9999; p1.cd.e = 0;
  const e = sim.useSkill(m, 'p1', 'E', '__dummy__');
  assert.ok(e.ok, `desperate-E no boneco: ${e.error || ''}`);
  pv = sim.snapshot(m).pve;
  assert.ok(pv.healTotal > 0, `cura real acumulada (${pv.healTotal})`);
  assert.ok(Math.round(pv.healTotal) > 0, '#tr-cura exibiria valor >0');
  // zerar independentes, lidos do mesmo snapshot do painel.
  const dmgAntes = pv.dmgTotal, curaAntes = pv.healTotal;
  sim.pveResetStats(m, false);
  pv = sim.snapshot(m).pve;
  assert.equal(pv.dmgTotal, 0, 'zerar-dano zera dano');
  assert.equal(pv.healTotal, curaAntes, 'zerar-dano preserva cura');
  assert.ok(dmgAntes > 0 && curaAntes > 0, 'pré-condição: dano e cura não-zero');
  sim.pveResetStats(m, true);
  pv = sim.snapshot(m).pve;
  assert.equal(pv.healTotal, 0, 'zerar-cura zera cura');
});
