'use strict';
// S8 — §10(6): Hub lado-jogo. Endpoints HTTP com HUB_SECRET (state/close) + UI ?hub=1.
// Contrato real: INTEGRACAO_GAME_HUB.md + lib/hub.js (state aninhado em `room`,
// 404 NOT_FOUND livre, close idempotente closed:false). Servidor próprio com
// HUB_SECRET (sem depender de servidor ambiente). Browsers isolados (contextos
// efêmeros, nunca perfil pessoal).
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const http = require('node:http');
const H = require('./h.cjs');

const OUT = process.env.E2E_LOG || '/tmp/opencode';
const SECRET = 'e2e-hub-test';
let PW;
try { PW = require('playwright'); }
catch {
  const dirs = fs.readdirSync(process.env.HOME + '/.npm/_npx');
  let best = null, bestV = '';
  for (const d of dirs) {
    const p = `${process.env.HOME}/.npm/_npx/${d}/node_modules/playwright`;
    try { const v = require(p + '/package.json').version; if (v > bestV) { bestV = v; best = p; } } catch {}
  }
  if (!best) throw new Error('playwright ausente');
  PW = require(best);
}
const ts = () => new Date().toISOString();
let PASS = 0, FAIL = 0;
function check(n, c, e = '') { if (c) { PASS++; console.log(ts(), '  OK  ', n, e); } else { FAIL++; console.log(ts(), '  FAIL', n, e); } }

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

let HTTP, WSURL, server;

async function get(p) {
  const r = await fetch(HTTP + p);
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function post(p, secret) {
  const r = await fetch(HTTP + p, { method: 'POST', headers: secret ? { 'x-hub-secret': secret } : {} });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

(async () => {
  const PORT = await freePort();
  server = spawn('node', ['server.js'], {
    cwd: __dirname + '/../..',
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', HUB_SECRET: SECRET },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});
  await waitHttp200(PORT);
  HTTP = `http://127.0.0.1:${PORT}`;
  WSURL = `ws://127.0.0.1:${PORT}`;
  // h.cjs lê E2E_WS no load: recarrega após definir (bust cache, sem tocar h.cjs)
  process.env.E2E_WS = WSURL;
  delete require.cache[require.resolve('./h.cjs')];
  // eslint-disable-next-line no-unused-vars
  const H2 = require('./h.cjs');

  // state sala inexistente → 404 NOT_FOUND (contrato real, sem `free:true`)
  const s0 = await get('/__hub/state?room=ZZZ9');
  check('state sala livre → 404 NOT_FOUND', s0.status === 404 && s0.body.error === 'NOT_FOUND', JSON.stringify(s0.body));

  // sala real em lobby
  const A = new H2.Bot('E2E-HubA');
  const code = await H2.createRoom(A);
  const s1 = await get(`/__hub/state?room=${code}`);
  check('state sala lobby → 200 room.phase lobby', s1.status === 200 && s1.body.ok === true && s1.body.room && s1.body.room.phase === 'lobby', JSON.stringify(s1.body));
  check('state expõe players/capacity/mode/joinable', s1.body.room && s1.body.room.players === 1 && s1.body.room.capacity === 12 && s1.body.room.mode === 'ffa' && s1.body.room.joinable === true,
    JSON.stringify(s1.body.room && { p: s1.body.room.players, c: s1.body.room.capacity, m: s1.body.room.mode, j: s1.body.room.joinable }));

  // close sem segredo → 403; segredo errado → 403
  const c0 = await post(`/__hub/close?room=${code}&htok=H1`, '');
  check('close sem segredo → 403', c0.status === 403, JSON.stringify(c0.body));
  const c1 = await post(`/__hub/close?room=${code}&htok=H1`, 'errado');
  check('close segredo errado → 403', c1.status === 403, JSON.stringify(c1.body));

  // sala standalone (sem dono): close COM htok preserva → 403; fecha SEM htok → closed:true
  const c2 = await post(`/__hub/close?room=${code}&htok=H1`, SECRET);
  check('close standalone com htok preserva → 403', c2.status === 403, JSON.stringify(c2.body));
  const c2b = await post(`/__hub/close?room=${code}`, SECRET);
  check('close com segredo fecha sala viva', c2b.status === 200 && c2b.body.closed === true, JSON.stringify(c2b.body));
  await H2.sleep(500);
  check('sala fechada some (join rejeitado)', await (async () => {
    const Z = new H2.Bot('E2E-HubZ');
    await Z.connect();
    Z.send({ type: 'join', nick: 'E2E-HubZ', room: code, build: {} });
    await H2.sleep(700);
    const bad = Z.errors.some((e) => /não encontrada/.test(e));
    Z.close();
    return bad;
  })());

  // idempotente: fechar de novo → closed:false
  const c3 = await post(`/__hub/close?room=${code}&htok=H1`, SECRET);
  check('close idempotente (já livre) → closed:false', c3.status === 200 && c3.body.closed === false, JSON.stringify(c3.body));

  // UI ?hub=1: contrato exige ?room= (código da reserva do Hub) — sem código o
  // cliente mostra erro honesto em vez de sala própria (parseHub). Fluxo real:
  // o Hub reserva o código (join com room+htok cria com dono) e o cliente entra
  // com o MESMO htok (divergente => CODE_TAKEN, sem join cego).
  const HTOK = 'H1e2';
  const ucode = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  const R = new H2.Bot('E2E-Reserva');
  await R.connect();
  R.send({ type: 'join', nick: 'E2E-Reserva', room: ucode, htok: HTOK, build: {} });
  await R.waitFor(() => R.joined, 8000);
  await R.waitFor(() => R.last, 8000);
  const chrom = await PW.chromium.launch({ headless: true });
  const page = await (await chrom.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(HTTP + `/?hub=1&room=${ucode}&name=HubJog&create=0&htok=${HTOK}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#tela-lobby:not(.oculto), #tela-jogo:not(.oculto)', { timeout: 12000 });
  const av = await page.textContent('#hub-aviso');
  check('?hub=1 auto-entrou (aviso Hub)', /Modo Hub ativo/.test(av), av.slice(0, 90));
  const hubCode = (await page.textContent('#lobby-codigo')).trim();
  check('sala Hub é o código da reserva (sem gerar outro)', hubCode === ucode, hubCode);
  await page.screenshot({ path: path.join(OUT, 's8-hub-auto.png') });
  const st = await get(`/__hub/state?room=${ucode}`);
  check('sala Hub visível no state', st.status === 200 && st.body.room && st.body.room.players >= 1, JSON.stringify(st.body));
  await page.goto(HTTP + `/?hub=1&room=${ucode}&name=X&create=0&hubUrl=http%3A%2F%2Fhub.local%2F`, { waitUntil: 'networkidle' });
  await H2.sleep(800);
  const back = await page.locator('#btn-hub-voltar:not(.oculto)').count();
  check('hubUrl exibe voltar ao Hub', back === 1);
  check('UI Hub sem erros console', errs.length === 0, errs.slice(0, 3).join(' | '));
  await chrom.close();

  try { A.close(); } catch {}
  try { R.close(); } catch {}
  server.kill('SIGTERM');
  console.log(ts(), `== S8-HUB: PASS=${PASS} FAIL=${FAIL}`);
  process.exit(FAIL ? 1 : 0);
})().catch((e) => { console.error('S8 ERRO:', e); try { server && server.kill('SIGTERM'); } catch {} process.exit(2); });
