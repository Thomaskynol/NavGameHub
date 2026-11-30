import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GAME_MANIFEST,
  connectClient,
  startFakeGame,
  startTestHub,
  waitForRoom,
} from './helpers.mjs';

// Guarda hub/server.js (handleCreateRoom): create_room com capacity acima do
// máximo do jogo deve ser recusado com CAPACITY_GT_MAX e nenhuma sala pode
// ser criada (Docs/PRODUTO.md §6.3/capacidade).
test('create_room recusa capacity acima do máximo (CAPACITY_GT_MAX)', async (t) => {
  const gameId = 'catan';
  const max = GAME_MANIFEST.games.find((game) => game.id === gameId).maxPlayers;
  assert.ok(Number.isInteger(max), 'manifesto deve informar maxPlayers de catan');

  const fake = await startFakeGame({ id: gameId });
  const { hub, port } = await startTestHub({ ports: { [gameId]: fake.port } });
  const clients = [];
  t.after(async () => {
    for (const client of clients) {
      try {
        await client.close();
      } catch {
        // já encerrado
      }
    }
    await hub.close();
    await fake.close();
  });

  const client = await connectClient(port);
  clients.push(client);
  await client.hello({ nick: 'ZoeGuard' });

  client.send({ t: 'create_room', gameId, capacity: max + 1 });
  const refused = await client.next(
    (message) => message.t === 'error' && message.code === 'CAPACITY_GT_MAX',
  );
  assert.equal(refused.code, 'CAPACITY_GT_MAX');

  // Prova de que nenhuma sala foi criada: uma criação válida em seguida
  // precisa funcionar (se a guarda não existisse, a primeira criação teria
  // ocupado o cliente e esta cairia em ALREADY_IN_MATCH).
  client.send({ t: 'create_room', gameId, capacity: max });
  const room = await waitForRoom(client, 'lobby');
  assert.equal(room.room.gameId, gameId);
  assert.equal(room.room.capacity, max);
});
