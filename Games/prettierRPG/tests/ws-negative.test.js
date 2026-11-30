'use strict';
// LOTE 2 item 5 — WS negativos: build inválida, CODE_TAKEN, reconexão 30s.
// TDD: RED antes (expiry falha sem gancho RECONNECT_MS), GREEN depois.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const WebSocket = require('ws');

let server;
let PORT;
// Janela curta só p/ expiry (produção segue 30s quando sem env).
const RECONNECT_MS = Number(process.env.WS_NEG_RECONNECT_MS || 700);

function freePort() {
  return new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function waitHttp200(port, tries = 60) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => {
      http.get({ host: '127.0.0.1', port, path: '/', timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve(true);
        if (n <= 0) return reject(new Error('sem 200, status=' + res.statusCode));
        setTimeout(() => attempt(n - 1), 200);
      }).on('error', () => {
        if (n <= 0) return reject(new Error('servidor não subiu'));
        setTimeout(() => attempt(n - 1), 200);
      });
    };
    attempt(tries);
  });
}

before(async () => {
  PORT = await freePort();
  server = spawn('node', ['server.js'], {
    cwd: __dirname + '/..',
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', RECONNECT_MS: String(RECONNECT_MS) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});
  await waitHttp200(PORT);
});

after(() => { if (server) server.kill('SIGTERM'); });

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    const queue = [];
    const c = { ws, queue, lastState: null };
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'state') c.lastState = m.snap;
      queue.push(m);
    });
    ws.on('open', () => resolve(c));
    ws.on('error', reject);
  });
}

function send(c, obj) { c.ws.send(JSON.stringify(obj)); }

function waitFor(c, pred, label, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const poll = () => {
      const i = c.queue.findIndex(pred);
      if (i >= 0) return resolve(c.queue.splice(i, 1)[0]);
      if (Date.now() - t0 > timeout) return reject(new Error('timeout esperando: ' + label));
      setTimeout(poll, 50);
    };
    poll();
  });
}

const isJoined = (m) => m.type === 'joined';
const isErr = (m) => m.type === 'error';

test('negativo: join com build inválida é recusado', async () => {
  const c = await connect();
  send(c, { type: 'join', nick: 'Ruim', build: { weapon: 'espada-laser', q: 'golpe-inexistente' } });
  const e = await waitFor(c, isErr, 'erro build inválida');
  assert.match(e.msg, /Build inválida/i);
  c.ws.close();
});

test('negativo: CODE_TAKEN em sala standalone com htok divergente', async () => {
  const a = await connect();
  send(a, { type: 'join', nick: 'Dono' });
  const j = await waitFor(a, isJoined, 'joined dono');
  assert.match(j.code, /^[A-Z0-9]{4}$/);
  const b = await connect();
  send(b, { type: 'join', nick: 'Intruso', room: j.code, htok: 'tok-outro-launch' });
  const e = await waitFor(b, isErr, 'erro CODE_TAKEN');
  assert.match(e.msg, /CODE_TAKEN/);
  // Sala original intacta: dono segue na sala, sem intruso.
  await new Promise((r) => setTimeout(r, 400));
  const names = (a.lastState ? a.lastState.players : []).map((p) => p.nick);
  assert.ok(names.includes('Dono'), 'dono preservado após CODE_TAKEN');
  assert.ok(!names.includes('Intruso'), 'intruso não entra na sala');
  a.ws.close(); b.ws.close();
});

test('negativo: reconexão dentro da janela recupera a vaga', async () => {
  const a = await connect();
  send(a, { type: 'join', nick: 'CaiDentro' });
  const j = await waitFor(a, isJoined, 'joined dentro');
  // Inicia partida p/ cair em jogo (reserva 30s/RECONNECT_MS).
  const b = await connect();
  send(b, { type: 'join', nick: 'FicaDentro', room: j.code });
  await waitFor(b, isJoined, 'joined fica');
  send(a, { type: 'ready', ready: true });
  send(b, { type: 'ready', ready: true });
  await waitFor(a, (m) => m.type === 'state' && m.snap.state === 'playing', 'início', 15000);
  a.ws.close(); // queda involuntária
  await new Promise((r) => setTimeout(r, 200));
  const c = await connect();
  send(c, { type: 'join', nick: 'CaiDentro', room: j.code, secret: j.secret });
  const jr = await waitFor(c, isJoined, 'rejoin dentro');
  assert.equal(jr.reconnected, true, 'dentro da janela reconecta');
  assert.equal(jr.id, j.id, 'mesma vaga recuperada');
  b.ws.close(); c.ws.close();
});

test('negativo: reconexão fora da janela expira (vaga liberada)', async () => {
  const a = await connect();
  send(a, { type: 'join', nick: 'CaiFora' });
  const j = await waitFor(a, isJoined, 'joined fora');
  const b = await connect();
  send(b, { type: 'join', nick: 'FicaFora', room: j.code });
  await waitFor(b, isJoined, 'joined fica fora');
  send(a, { type: 'ready', ready: true });
  send(b, { type: 'ready', ready: true });
  await waitFor(a, (m) => m.type === 'state' && m.snap.state === 'playing', 'início fora', 15000);
  a.ws.close(); // queda; vaga expira após RECONNECT_MS
  await new Promise((r) => setTimeout(r, RECONNECT_MS + 1200));
  const c = await connect();
  send(c, { type: 'join', nick: 'CaiFora', room: j.code, secret: j.secret });
  // Fora da janela o segredo expirou: mesmo nick é recusado de forma
  // determinística (fantasma left=true bloqueia reuse; sem reconnected).
  const e = await waitFor(c, isErr, 'erro fora');
  assert.match(e.msg, /já usado/i, 'fora da janela segredo expirado não reabre a vaga');
  // Nick diferente prova a sala segue íntegra e a vaga foi liberada: o
  // expirado virou fantasma (left=true, só ele bloqueado) e a partida FFA
  // com 1 contender encerrou — a sala aceita o novo entrante normalmente.
  const d = await connect();
  send(d, { type: 'join', nick: 'NovoFora', room: j.code });
  const jd = await waitFor(d, isJoined, 'join nick novo após expiração');
  assert.equal(jd.code, j.code, 'mesma sala aceita novo entrante');
  assert.notEqual(jd.reconnected, true, 'novo entrante não é reconnect');
  b.ws.close(); c.ws.close(); d.ws.close();
});
