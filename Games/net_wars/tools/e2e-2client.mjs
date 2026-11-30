// E2E permanente: 2 clientes headless (perfis isolados) + servidor real.
// Prova com asserts sobre ESTADO DO JOGO (não só ausência de pageerror):
//   mesma sala → voar (posição muda no snapshot autoritativo) →
//   atirar (laser aparece no snapshot) → placar (2 linhas segurando Tab).
// Uso: node tools/e2e-2client.mjs [--game-port=N] [--dbg-base=N] [--keep]
// Saída: linhas PASS/FAIL + medidas; exit 0 = tudo passou.
// Reuso do padrão comprovado de tests/e2e/run.mjs (flags chromium, CDP sobre
// `ws`, perfil fora de /tmp), sem importar aquele harness (script próprio).
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { WebSocket } from 'ws';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] ?? true] : ['_', a];
}));
const DBG_BASE = Number(args['dbg-base']) || 18222;
const KEEP = args.keep === true || args.keep === 'keep';
const GAME_PORT_ARG = Number(args['game-port']) || 0;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond, label, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
};

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
}

function startServer(port) {
  const child = spawn('node', ['server/main.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  return { child, get log() { return log; } };
}

async function ready(port, srv, tries = 100) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) return;
    } catch { /* subindo */ }
    if (srv.child.exitCode != null) throw new Error(`server morreu ao subir:\n${srv.log}`);
    await wait(100);
  }
  throw new Error('server não subiu (/health)');
}

async function dbgJson(dbgPort, path) {
  const r = await fetch(`http://127.0.0.1:${dbgPort}${path}`, { method: path.startsWith('/json/new') ? 'PUT' : 'GET' });
  if (!r.ok) throw new Error(`debugger ${path} → ${r.status}`);
  return r.json();
}

async function launchChromium(dbgPort, tag) {
  // Perfil isolado por cliente (fora de /tmp: quota quebra o cache/GPU).
  const base = join(ROOT, 'tools', '.profiles');
  mkdirSync(base, { recursive: true });
  const profile = mkdtempSync(join(base, `${tag}-`));
  const child = spawn('chromium', [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--enable-unsafe-swiftshader',
    '--no-first-run',
    '--disable-crash-reporter',
    `--remote-debugging-port=${dbgPort}`,
    `--user-data-dir=${profile}`,
    `--disk-cache-dir=${join(profile, 'cache')}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const cleanup = () => {
    try { child.kill(); } catch {}
    if (!KEEP) { try { rmSync(profile, { recursive: true, force: true }); } catch {} }
  };
  let ok = false;
  for (let i = 0; i < 150; i++) {
    try { await dbgJson(dbgPort, '/json/version'); ok = true; break; }
    catch { /* subindo */ }
    if (child.exitCode != null) break;
    await wait(100);
  }
  if (!ok) { cleanup(); throw new Error(`chromium ${tag} sem debugging (exit=${child.exitCode}): ${err.slice(-1500)}`); }
  return { child, profile, cleanup, err: () => err };
}

// CDP mínimo sobre `ws` (mesmo padrão de tests/e2e/run.mjs).
class CDP {
  constructor(url, { timeoutMs = 20000 } = {}) {
    this.seq = 0;
    this.timeoutMs = timeoutMs;
    this.pending = new Map();
    this.events = [];
    this.ws = new WebSocket(url, { maxPayload: 64 * 1024 * 1024 });
    this.open = new Promise((res, rej) => {
      this.ws.once('open', res);
      this.ws.once('error', rej);
    });
    this.ws.on('message', (buf) => {
      let m;
      try { m = JSON.parse(String(buf)); } catch { return; }
      if (m.id != null && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) rej(new Error(`CDP ${m.error.code}: ${m.error.message}`));
        else res(m.result);
      } else if (m.method) this.events.push(m);
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rej(new Error(`CDP timeout (${this.timeoutMs}ms): ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, {
        res: (v) => { clearTimeout(timer); res(v); },
        rej: (e) => { clearTimeout(timer); rej(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }), (e) => { if (e) { clearTimeout(timer); this.pending.delete(id); rej(e); } });
    });
  }
  async evaluate(expr, { awaitPromise = false } = {}) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise, userGesture: true,
    });
    if (r.exceptionDetails) throw new Error(`evaluate lançou: ${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
    return r.result?.value;
  }
  async waitFor(expr, timeoutMs = 20000, stepMs = 200) {
    const t0 = Date.now();
    for (;;) {
      let v = null;
      try { v = await this.evaluate(`(() => { try { return (${expr}); } catch { return null; } })()`); } catch { /* tenta de novo */ }
      if (v) return v;
      if (Date.now() - t0 > timeoutMs) throw new Error(`waitFor expirou: ${expr}`);
      await wait(stepMs);
    }
  }
  pageErrors() { return this.events.filter((e) => e.method === 'Runtime.exceptionThrown'); }
  consoleErrors() {
    return this.events.filter((e) => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error');
  }
  httpFails() {
    return this.events.filter((e) =>
      (e.method === 'Network.responseReceived' && e.params?.response?.status >= 400 &&
        !/favicon\.ico/.test(e.params.response.url || '')) ||
      (e.method === 'Network.loadingFailed' && !/favicon\.ico/.test(e.params?.url || '')));
  }
  close() { try { this.ws.close(); } catch {} }
}

const SNAP_OF = `(window.__nw && window.__nw.snap)`;
const MYSHIP = `((() => { const n = window.__nw; const s = n && n.snap && n.snap.ships.find((x) => x.id === n.id); return s ? { x: s.x, y: s.y, z: s.z, alive: s.alive, waiting: !!s.waiting } : null; })())`;

async function main() {
  const gamePort = GAME_PORT_ARG || await freePort();
  const srv = startServer(gamePort);
  let cA = null, cB = null;
  try {
    await ready(gamePort, srv);
    console.log(`INFO  server em 127.0.0.1:${gamePort}`);

    cA = await launchChromium(DBG_BASE, 'a');
    cB = await launchChromium(DBG_BASE + 1, 'b');
    const attach = async (c) => {
      const t = await dbgJson(c.port, `/json/new?about:blank`).catch(() => null);
      void t;
      const list = await dbgJson(c.port, '/json/list');
      const page = list.find((x) => x.type === 'page' && /about:blank/.test(x.url)) || list.find((x) => x.type === 'page');
      if (!page) throw new Error('sem target page');
      const cdp = new CDP(page.webSocketDebuggerUrl);
      await cdp.open;
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Network.enable');
      return cdp;
    };
    cA.port = DBG_BASE; cB.port = DBG_BASE + 1;
    const a = await attach(cA);
    const b = await attach(cB);

    const room = `e2e${Math.floor(Math.random() * 36 ** 3).toString(36).padStart(3, '0')}`;
    const join = async (cdp, name) => {
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${gamePort}/` });
      await cdp.waitFor(`!!document.getElementById('m-name')`);
      // main.js é módulo: só clicar DEPOIS que wire() rodou (__nw só existe
      // no fim do módulo; sem isso o click cai no vazio e o snap nunca chega).
      await cdp.waitFor(`typeof window.__nw !== 'undefined'`, 20000);
      await cdp.evaluate(`{ document.getElementById('m-name').value = ${JSON.stringify(name)};
        document.getElementById('m-room').value = ${JSON.stringify(room)}; }`);
      await cdp.evaluate(`document.getElementById('btn-join').click()`);
      // l-code tem texto default (FFA1): espera o CÓDIGO REAL da sala.
      await cdp.waitFor(
        `(document.getElementById('l-code')||{}).textContent === ${JSON.stringify(room.toUpperCase())}`);
      await cdp.waitFor(`${SNAP_OF} !== null && ${SNAP_OF} !== undefined`);
    };
    await join(a, 'e2e-alfa');
    await join(b, 'e2e-bravo');
    const roomA = await a.evaluate(`window.__nw.room`);
    const roomB = await b.evaluate(`window.__nw.room`);
    check(roomA === room && roomB === room, 'mesma sala', `A=${roomA} B=${roomB} (esperada ${room})`);
    // B vê A no snapshot (coerência do observador) e vice-versa.
    await a.waitFor(`${SNAP_OF}.ships.filter((s) => !s.bot).length >= 2`);
    await b.waitFor(`${SNAP_OF}.ships.filter((s) => !s.bot).length >= 2`);

    // A (host) inicia; B entra depois que virar playing (gate anti-fantasma).
    await a.evaluate(`document.getElementById('l-ready').click()`); // prontidão não é exigida, só exercita o botão
    await a.evaluate(`document.getElementById('l-start').click()`);
    await a.waitFor(`${SNAP_OF}.state === 'playing'`, 20000);
    check(true, 'host iniciou (snapshot playing)');
    await b.waitFor(`${SNAP_OF}.state === 'playing'`, 20000);
    await b.evaluate(`document.getElementById('l-start').click()`);
    const hudExpr = `getComputedStyle(document.getElementById('hud')).display !== 'none'`;
    await a.waitFor(hudExpr, 20000);
    await b.waitFor(hudExpr, 20000);
    check(true, '2 clientes em partida (HUD visível)');
    // Sem lock real no headless: o fallback de mira livre precisa ligar.
    await a.waitFor(`(window.__nw.local && true) || true`, 1000).catch(() => {});
    await wait(2200); // graça do freeAim (500ms main/input + 1500ms enterMatch) + margem
    const freeA = await a.evaluate(`(window.__nw && window.__nw.local) ? true : false`);
    check(freeA === true, 'input local ativo no headless');

    // Voar: posição autoritativa muda segurando W (FP = empuxo momentâneo).
    const p0 = await a.evaluate(MYSHIP);
    await a.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    let p1 = null;
    const tFly = Date.now();
    while (Date.now() - tFly < 8000) {
      await wait(400);
      p1 = await a.evaluate(MYSHIP);
      if (p0 && p1 && Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) > 1) break;
    }
    await a.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
    const dist = (p0 && p1) ? Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) : 0;
    check(dist > 1, 'voar move a nave', `Δ=${dist.toFixed(1)}m`);

    // Atirar: botão segurado → laser aparece no snapshot (autoridade servidor).
    await a.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', x: 400, y: 300, clickCount: 1 });
    let lasers = 0;
    const tFire = Date.now();
    while (Date.now() - tFire < 6000) {
      await wait(200);
      lasers = await a.evaluate(`(${SNAP_OF}.lasers || []).length`);
      if (lasers > 0) break;
    }
    await a.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: 400, y: 300, clickCount: 1 });
    check(lasers > 0, 'atirar gera laser no snapshot', `lasers=${lasers}`);

    // Placar: segurar Tab mostra 2 linhas (alfa + bravo).
    await a.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Tab', key: 'Tab', windowsVirtualKeyCode: 9 });
    await wait(400);
    const score = await a.evaluate(`(() => ({ vis: getComputedStyle(document.getElementById('scoreboard')).display,
      rows: document.getElementById('score-rows').children.length,
      txt: document.getElementById('score-rows').textContent }))()`);
    await a.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Tab', key: 'Tab', windowsVirtualKeyCode: 9 });
    check(score && score.vis !== 'none' && score.rows >= 2, 'placar com 2 linhas (Tab)',
      `vis=${score && score.vis} rows=${score && score.rows}`);

    // Higiene: sem pageerror, sem console.error, sem request falhada.
    for (const [tag, cdp] of [['A', a], ['B', b]]) {
      check(cdp.pageErrors().length === 0, `sem pageerror (${tag})`,
        cdp.pageErrors().length ? JSON.stringify(cdp.pageErrors()[0]).slice(0, 200) : 'limpo');
      check(cdp.consoleErrors().length === 0, `sem console.error (${tag})`,
        cdp.consoleErrors().length ? JSON.stringify(cdp.consoleErrors()[0].params?.args).slice(0, 200) : 'limpo');
      check(cdp.httpFails().length === 0, `sem request falhada (${tag})`,
        cdp.httpFails().length ? JSON.stringify(cdp.httpFails()[0]).slice(0, 200) : 'limpo');
    }
    a.close(); b.close();
  } finally {
    try { cA?.cleanup(); } catch {}
    try { cB?.cleanup(); } catch {}
    try { srv.child.kill(); } catch {}
  }
  console.log(failures === 0 ? 'E2E-2CLIENT OK' : `E2E-2CLIENT FALHOU (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.log(`FAIL  e2e-2client exceção — ${e.message}`);
  process.exit(1);
});
