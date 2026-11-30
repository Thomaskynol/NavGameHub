// Auditoria: gaps descobertos por mutação (M13, M25).
// - M13: resumeToken previsível ('tok-'+Math.random) passava em review-fix
//   (só testava fluxo do resume, nunca entropia) — aqui trava o contrato:
//   imprevisível, único por nave, 24 bytes em base64url (32 chars).
// - M25: remover o guarda de proteção em damage() passava em arena
//   (o laser tem guarda próprio no targeting) — aqui trava o guarda do
//   damage(), que cobre as vias diretas (impacto em obstáculo chama
//   damage() sem passar pelo targeting de projétil).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { SHIP_HP } from '../shared/constants.js';

describe('auditoria M13: resumeToken imprevisível (segredo de sessão)', () => {
  it('tokens únicos por nave, 24 bytes base64url (nada de Math.random)', () => {
    const r = new Room('tok', 300);
    r.join('p1', 'a', '#ffffff');
    r.join('p2', 'b', '#ffffff');
    const t1 = r.ships.get('p1').resumeToken;
    const t2 = r.ships.get('p2').resumeToken;
    assert.ok(typeof t1 === 'string' && t1.length === 32, `token tem 32 chars base64url (veio ${JSON.stringify(t1)})`);
    assert.ok(/^[A-Za-z0-9_-]{32}$/.test(t1), `token é base64url sem prefixo adivinhável (veio ${t1})`);
    assert.notEqual(t1, t2, 'tokens únicos por nave (sem colisão/sequência)');
  });
});

describe('auditoria M25: damage() respeita proteção pós-respawn', () => {
  it('vítima protegida não perde hp; sem proteção perde', () => {
    const r = new Room('prot', 300);
    r.join('a', 'a', '#ffffff');
    r.join('v', 'v', '#ffffff');
    r.start();
    const t0 = Date.now();
    const v = r.ships.get('v');
    Object.assign(v, { x: 0, y: 0, z: 0, hp: SHIP_HP, alive: true, protectUntil: t0 + 2000 });
    r.damage(v, 10, 'a', t0, []);
    assert.equal(v.hp, SHIP_HP, 'protegida: dano do impact path bloqueado');
    assert.equal(v.alive, true, 'protegida: continua viva');
    v.protectUntil = 0;
    r.damage(v, 10, 'a', t0, []);
    assert.equal(v.hp, SHIP_HP - 10, 'sem proteção: dano aplica');
  });
});
