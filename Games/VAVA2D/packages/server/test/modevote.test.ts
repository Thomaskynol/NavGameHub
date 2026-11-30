// FASE 1 Horda — voto de modo (FFA x Horda): maioria da sala vence,
// abstenção conta como FFA, snapshot carrega mode, FFA sem regressão.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ServerMessage, Snapshot } from '@vava/shared';
import { Room } from '../src/room.js';

const noop = { send(): void {} };

function captureClient(inbox: ServerMessage[]) {
  return { send(message: ServerMessage): void { inbox.push(message); } };
}

function setupRoom(size = 2) {
  const room = new Room('HORDA');
  const inboxes: ServerMessage[][] = [];
  const players = [];
  for (let i = 0; i < size; i += 1) {
    const inbox: ServerMessage[] = [];
    inboxes.push(inbox);
    const p = room.addPlayer(captureClient(inbox), `P${i}`);
    assert.ok(p);
    players.push(p);
  }
  room.update(); // waiting: inicia a votação (mapa+modo)
  assert.equal(room.phase, 'waiting');
  return { room, players, inboxes };
}

function lastSnapshot(inbox: ServerMessage[]): Snapshot | null {
  for (let i = inbox.length - 1; i >= 0; i -= 1) {
    const message = inbox[i];
    if (message && message.t === 'snapshot') return message.snap;
  }
  return null;
}

test('snapshot carrega mode default ffa + modeVote durante a votação', () => {
  const { room, inboxes } = setupRoom(2);
  for (let i = 0; i < 5; i += 1) room.update();
  const voting = lastSnapshot(inboxes[0]!);
  assert.ok(voting, 'sem snapshot');
  assert.equal(voting.mode, 'ffa');
  assert.ok(voting.modeVote, 'snapshot sem modeVote durante a votação');
  assert.equal(voting.modeVote!.total, 2);
});

test('maioria horda vence e todos entram na mesma partida', () => {
  const { room, players, inboxes } = setupRoom(2);
  room.handleVoteMode(players[0]!.id, 'horde');
  room.handleVoteMode(players[1]!.id, 'horde');
  room.handleVoteMap(players[0]!.id, 'city');
  room.handleVoteMap(players[1]!.id, 'city');
  room.update();
  assert.equal(room.phase, 'playing');
  assert.equal(room.mode, 'horde');
  for (let i = 0; i < 10; i += 1) room.update();
  for (const inbox of inboxes) {
    const snap = lastSnapshot(inbox);
    assert.ok(snap);
    assert.equal(snap.mode, 'horde');
    assert.equal(snap.mapId, 'city');
    assert.equal(snap.phase, 'playing');
  }
});

test('abstenção conta como FFA: 1 horda em 3 não vence; 2 em 3 vence', () => {
  {
    const { room, players } = setupRoom(3);
    room.handleVoteMode(players[0]!.id, 'horde');
    // 2 abstenções
    room.handleVoteMap(players[0]!.id, 'field');
    room.handleVoteMap(players[1]!.id, 'field');
    room.handleVoteMap(players[2]!.id, 'field');
    for (let i = 0; i < 60 * 11; i += 1) room.update();
    assert.equal(room.phase, 'playing');
    assert.equal(room.mode, 'ffa');
  }
  {
    const { room, players } = setupRoom(3);
    room.handleVoteMode(players[0]!.id, 'horde');
    room.handleVoteMode(players[1]!.id, 'horde');
    room.handleVoteMap(players[0]!.id, 'field');
    room.handleVoteMap(players[1]!.id, 'field');
    room.handleVoteMap(players[2]!.id, 'field');
    room.update();
    assert.equal(room.phase, 'playing');
    assert.equal(room.mode, 'horde');
  }
});

test('voto inválido ignorado; FFA sem regressão (sem votos de modo)', () => {
  const { room, players, inboxes } = setupRoom(2);
  room.handleVoteMode(players[0]!.id, 'cooperativo'); // inválido
  room.handleVoteMode('p_fantasma', 'horde'); // estranho
  room.update();
  assert.equal(room.phase, 'waiting', 'voto inválido não resolve a votação');
  room.handleVoteMap(players[0]!.id, 'field');
  room.handleVoteMap(players[1]!.id, 'field');
  for (let i = 0; i < 60 * 11; i += 1) room.update();
  assert.equal(room.phase, 'playing');
  assert.equal(room.mode, 'ffa');
  const snap = lastSnapshot(inboxes[0]!);
  assert.ok(snap);
  assert.equal(snap.mode, 'ffa');
});

test('sala cheia 8 jogadores: maioria 5 vota horda', () => {
  const { room, players } = setupRoom(8);
  for (let i = 0; i < 5; i += 1) room.handleVoteMode(players[i]!.id, 'horde');
  for (const p of players) room.handleVoteMap(p.id, 'field');
  room.update();
  assert.equal(room.phase, 'playing');
  assert.equal(room.mode, 'horde');
});
void noop;
