// Asfalto Vivo — RECONNECT_EXPIRED: resume com token inválido/expirado.
// Contrato: server/rooms.js (`if (msg.resume)` → token sem dono →
// `err RECONNECT_EXPIRED`), Docs/PRODUTO.md (reconexão por token).
// Nível protocolo/servidor com rooms real (sem navegador).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRooms } from '../server/rooms.js';

const TRACKS = {
  teste: {
    id: 'teste',
    name: 'Circuito Teste',
    points: [[0, 0], [100, 0], [100, 100], [0, 100]],
    widths: [10, 10, 10, 10],
  },
};

function makeConn(id) {
  return {
    id,
    inbox: [],
    closed: false,
    player: null,
    room: null,
    send(obj) { this.inbox.push(obj); },
    close() { this.closed = true; },
    last(t) { return [...this.inbox].reverse().find((m) => m.t === t); },
  };
}

function makeRooms() {
  return createRooms({
    tracks: TRACKS,
    timings: { reconnectMs: 20 },
    raceFactory() {
      return {
        onSt() {}, onReadyLoad() {}, onDisconnect() {}, onReconnect() {},
        onPlayerRemoved() {}, modeFor: () => 'lobby', snapshotState: () => ({}),
        dispose() {},
      };
    },
  });
}

test('RECONNECT_EXPIRED: resume com token inexistente falha sem criar intruso', () => {
  const rooms = makeRooms();
  try {
    const host = makeConn('host');
    rooms.handleMessage(host, { t: 'create', name: 'Host', color: '#e5484d' });
    const code = host.last('joined').room;
    const before = rooms.getRoom(code).players.length;

    const intruso = makeConn('intruso');
    rooms.handleMessage(intruso, {
      t: 'join', room: code, name: 'Intruso', resume: 'token-inexistente-xyz',
    });

    const err = intruso.last('err');
    assert.ok(err, 'resume inválido deve responder err');
    assert.equal(err.code, 'RECONNECT_EXPIRED');
    assert.equal(rooms.getRoom(code).players.length, before, 'nenhum player intruso criado');
    assert.equal(intruso.player, null, 'conexão intrusa sem vínculo de player');
    assert.equal(intruso.room, null, 'conexão intrusa sem vínculo de sala');
  } finally {
    rooms.destroy();
  }
});

test('RECONNECT_EXPIRED: resume com token expirado (away venceu) falha sem duplicar', async () => {
  const rooms = makeRooms();
  try {
    const host = makeConn('host');
    rooms.handleMessage(host, { t: 'create', name: 'Host', color: '#e5484d' });
    const code = host.last('joined').room;
    const guest = makeConn('guest');
    rooms.handleMessage(guest, { t: 'join', room: code, name: 'Guest', color: '#3b82f6' });
    const token = guest.last('joined').token;

    rooms.onClose(guest); // Guest em away (janela de 20 ms)
    await new Promise((r) => setTimeout(r, 80)); // away expira → removePlayer
    const during = rooms.getRoom(code);
    assert.ok(!during.players.some((p) => p.token === token), 'token expirado não está mais na sala');

    const before = during.players.length;
    const retry = makeConn('retry');
    rooms.handleMessage(retry, { t: 'join', room: code, name: 'Guest', resume: token });

    const err = retry.last('err');
    assert.ok(err, 'resume expirado deve responder err');
    assert.equal(err.code, 'RECONNECT_EXPIRED');
    assert.equal(rooms.getRoom(code).players.length, before, 'nenhum player intruso criado');
  } finally {
    rooms.destroy();
  }
});
