const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const WebSocket = require('ws');

// Stall de broadcast com 2 salas (s6 DIAG: t-congelado, hp parado, sem erro).
// Causa: tickN GLOBAL incrementado por sala — com N par de salas tickando,
// as salas em posicao impar nunca veem tickN par e ficam sem broadcast
// periodico (so comandos/mudanca de estado). t congela no cliente enquanto
// o servidor segue saudavel (acks diretos continuam ok).
let server;
let PORT;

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
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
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
    const c = { ws, last: null, joined: null, states: 0 };
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.type === 'state') { c.last = m.snap; c.states += 1; }
      else if (m.type === 'joined') c.joined = m;
    });
    ws.on('open', () => resolve(c));
    ws.on('error', reject);
  });
}

function waitFor(fn, ms, poll = 50) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      let v = null;
      try { v = fn(); } catch { /* tenta de novo */ }
      if (v) return resolve(v);
      if (Date.now() - t0 > ms) return reject(new Error('timeout'));
      setTimeout(tick, poll);
    };
    tick();
  });
}

test('2 salas playing: ambas recebem snapshots e t avanca (sem starvation)', async () => {
  const a = await connect();
  a.ws.send(JSON.stringify({ type: 'join', nick: 'Sala1A', room: '' }));
  await waitFor(() => a.joined, 8000);
  const b = await connect();
  b.ws.send(JSON.stringify({ type: 'join', nick: 'Sala1B', room: a.joined.code }));
  await waitFor(() => b.joined, 8000);
  a.ws.send(JSON.stringify({ type: 'ready', ready: true }));
  b.ws.send(JSON.stringify({ type: 'ready', ready: true }));
  await waitFor(() => a.last && a.last.state === 'playing', 15000);

  const f = await connect();
  f.ws.send(JSON.stringify({ type: 'join', nick: 'Sala2F', room: '' }));
  await waitFor(() => f.joined, 8000);
  const v = await connect();
  v.ws.send(JSON.stringify({ type: 'join', nick: 'Sala2V', room: f.joined.code }));
  await waitFor(() => v.joined, 8000);
  f.ws.send(JSON.stringify({ type: 'ready', ready: true }));
  v.ws.send(JSON.stringify({ type: 'ready', ready: true }));
  await waitFor(() => f.last && f.last.state === 'playing', 15000);

  // Amostra 6s de parede com as duas salas idle em playing.
  for (const c of [a, b, f, v]) c.states = 0;
  const tA0 = a.last.time, tF0 = f.last.time;
  await new Promise((r) => setTimeout(r, 6000));
  const advA = a.last.time - tA0, advF = f.last.time - tF0;
  assert.ok(a.states >= 18, `sala1 recebe ~10Hz (recebeu ${a.states}/6s)`);
  assert.ok(f.states >= 18, `sala2 recebe ~10Hz (recebeu ${f.states}/6s)`);
  assert.ok(advA >= 2000, `t da sala1 avanca no cliente (${tA0} -> ${a.last.time})`);
  assert.ok(advF >= 2000, `t da sala2 avanca no cliente (${tF0} -> ${f.last.time})`);
  for (const c of [a, b, f, v]) c.ws.close();
});
