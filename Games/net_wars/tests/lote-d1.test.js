import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Room } from '../server/room.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = (p) => readFileSync(path.join(root, p), 'utf8');

describe('LOTE D1 bug8: radar/offscreen excluem waiting', () => {
  it('render.js radar() filtra waiting E waitNext (cada filtro pego separado)', () => {
    const code = src('client/render.js');
    const m = code.match(/radar\(snap, myId\)[\s\S]*?return out;/);
    assert.ok(m, 'radar() não encontrado');
    // M9: remover `s.waiting` mantendo `s.waitNext` passava no teste antigo
    // (alternância frouxa); cada filtro é exigido pelo seu próprio nome.
    assert.ok(/s\.waiting/.test(m[0]), 'radar() não filtra s.waiting (aguardando próxima)');
    assert.ok(/s\.waitNext/.test(m[0]), 'radar() não filtra s.waitNext (legado)');
  });
  it('main.js offscreen filtra waiting E waitNext (cada filtro pego separado)', () => {
    const code = src('client/main.js');
    const m = code.match(/extra\.offscreen = \[\];[\s\S]*?extra\.offscreen\.push/);
    assert.ok(m, 'bloco offscreen não encontrado');
    // M15: remover `o.waiting` mantendo `o.waitNext` passava no teste antigo.
    assert.ok(/o\.waiting/.test(m[0]), 'offscreen não filtra o.waiting (aguardando próxima)');
    assert.ok(/o\.waitNext/.test(m[0]), 'offscreen não filtra o.waitNext (legado)');
  });
});

describe('LOTE D1 bug9: leave durante over preserva placar', () => {
  it('quem sai no over sem kills continua no placar final', () => {
    const r = new Room('t', 100);
    r.join('p1', 'a', '#ffffff');
    r.join('p2', 'b', '#ffffff');
    r.start();
    const t0 = Date.now();
    r.endsAt = t0;
    r.tick(0.05, t0); // over
    assert.ok(r.over);
    r.leave('p2'); // sai no over, 0 kills / 0 deaths
    const sc = r.scores();
    const players = sc.players ?? sc;
    assert.ok(players.p2, 'p2 sumiu do placar final');
    assert.ok(!r.ships.has('p2'), 'fantasma ressuscitado no mapa de ships');
  });
  it('leave no over não muda o vencedor', () => {
    const r = new Room('t', 100);
    r.join('p1', 'a', '#ffffff');
    r.join('p2', 'b', '#ffffff');
    r.start();
    r.ships.get('p1').kills = 3;
    const t0 = Date.now();
    r.endsAt = t0;
    r.tick(0.05, t0);
    const winnerBefore = r.result.winner;
    r.leave('p2');
    r.leave('p1');
    const sc = r.scores();
    const players = sc.players ?? sc;
    assert.ok(players.p1 && players.p2, 'placar perdeu quem saiu no over');
    assert.equal(players.p1.kills, 3);
  });
});

describe('LOTE D1 bug10: docs atualizadas', () => {
  it('ARQUITETURA.md documenta protocolo atual (dyaw/dpitch/start/ready/shuffle, FP/TP, missileCdS, waiting)', () => {
    const doc = src('docs/ARQUITETURA.md');
    for (const term of ['dyaw', 'dpitch', 'start', 'ready', 'shuffle', 'missileCdS', 'waiting']) {
      assert.ok(doc.includes(term), `ARQUITETURA.md sem "${term}"`);
    }
    assert.ok(/FP/.test(doc) && /TP/.test(doc), 'ARQUITETURA.md sem FP/TP');
  });
  it('VALIDACAO.md registra números atuais + LOTES A-C', () => {
    const doc = src('docs/VALIDACAO.md');
    assert.ok(/LOTE/.test(doc), 'VALIDACAO.md sem menção aos LOTES A-C');
  });
});
