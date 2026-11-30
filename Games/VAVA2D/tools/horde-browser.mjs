#!/usr/bin/env node
// FASE 4 Horda — navegador headless, 2 clientes jogando Horda.
// Servidor real (build de produção servido) + Chromium headless + 2 contextos
// isolados (perfis temporários do Playwright, nada do perfil pessoal).
// Fluxo: A cria sala via UI → B entra via UI → ambos votam mapa (clique) e
// Horda (clique) → O1 nasce → zumbis vivos no snapshot → movimento por tecla
// funciona → posições dos zumbis mudam (interpolação/render) → canvas
// redesenha → sem pageerror/falha de rede. Falha != 0.
// Uso: node tools/horde-browser.mjs [--port 3923] [--keep]
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const VAVA_ROOT = resolve(HERE, '..');
const SERVER_DIR = join(VAVA_ROOT, 'packages', 'server');
const TSX = join(VAVA_ROOT, 'node_modules', '.bin', 'tsx');

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i], process.argv[i + 1] ?? '');
}
const PORT = Number(args.get('--port') ?? '3923');
const KEEP = process.argv.includes('--keep');
const URL = `http://127.0.0.1:${PORT}/`;

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function resolveChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  for (const p of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable']) {
    if (existsSync(p)) return p;
  }
  const cache = join(homedir(), '.cache', 'ms-playwright');
  const entries = readdirSync(cache).filter((e) => e.startsWith('chromium-') || e.startsWith('chromium_headless_shell-'));
  entries.sort().reverse();
  for (const e of entries) {
    for (const sub of ['chrome-linux/chrome', 'chrome-linux/headless_shell']) {
      const p = join(cache, e, sub);
      if (existsSync(p)) return p;
    }
  }
  throw new Error('Chromium não encontrado (CHROMIUM_PATH, /usr/bin/chromium*, cache ms-playwright)');
}

const BENIGN = [/\/favicon\.ico(\?|$)/, /\.map(\?|$)/];
const benign = (u) => BENIGN.some((re) => re.test(u));

function watch(page, label, problems) {
  page.on('pageerror', (e) => problems.push(`${label} pageerror: ${String(e?.message ?? e).slice(0, 200)}`));
  page.on('requestfailed', (r) => {
    if (benign(r.url())) return;
    problems.push(`${label} requestfailed: ${r.url().slice(0, 160)} ${r.failure()?.errorText ?? ''}`);
  });
  page.on('response', (r) => {
    if (r.ok()) return;
    let sameHost = false;
    try {
      const u = new URL(r.url());
      sameHost = u.hostname === '127.0.0.1' && Number(u.port) === PORT;
    } catch { /* ignora */ }
    if (!sameHost || benign(r.url())) return;
    problems.push(`${label} http-${r.status()}: ${r.url().slice(0, 160)}`);
  });
}

const snapOf = (page) =>
  page.evaluate(() => {
    const g = window.__vava?.game;
    const s = g?.latest;
    if (!s) return null;
    return {
      phase: s.phase,
      mode: s.mode,
      wave: s.horde?.wave ?? null,
      waveState: s.horde?.waveState ?? null,
      remaining: s.horde?.remaining ?? null,
      you: s.you ? { x: s.you.x, y: s.you.y, alive: s.you.alive } : null,
      zombies: (s.zombies ?? []).map((z) => ({ id: z.id, x: z.x, y: z.y, health: z.health })),
    };
  });

async function waitFor(page, pred, timeout, label) {
  const t0 = Date.now();
  for (;;) {
    const s = await snapOf(page).catch(() => null);
    if (s && pred(s)) return s;
    if (Date.now() - t0 > timeout) throw new Error(`timeout esperando: ${label}`);
    await sleep(500);
  }
}

const run = async () => {
  if (!existsSync(join(VAVA_ROOT, 'packages', 'client', 'dist', 'index.html'))) {
    throw new Error('sem build do cliente (rode npm run build em Games/VAVA2D)');
  }
  const srv = spawn(process.execPath, [TSX, 'src/index.ts'], {
    cwd: SERVER_DIR,
    // HOST do ambiente (ex.: nome da máquina) ligaria o servidor só na
    // interface LAN; o teste é localhost — força 127.0.0.1.
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const problems = [];
  srv.on('error', (e) => problems.push(`server spawn: ${String(e).slice(0, 160)}`));
  const dead = new Promise((resolve) => srv.on('exit', (code) => resolve(code)));
  try {
    // /health
    const t0 = Date.now();
    for (;;) {
      try {
        const r = await fetch(`${URL}health`);
        if (r.ok) break;
      } catch { /* subindo */ }
      if (Date.now() - t0 > 30_000) throw new Error('servidor não subiu (/health)');
      await sleep(300);
    }
    console.log(`servidor em ${URL}`);

    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({
      executablePath: resolveChromium(),
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    try {
      const ctxA = await browser.newContext();
      const ctxB = await browser.newContext();
      const A = await ctxA.newPage();
      const B = await ctxB.newPage();
      watch(A, 'A', problems);
      watch(B, 'B', problems);

      await A.goto(URL, { waitUntil: 'domcontentloaded' });
      await A.locator('#name-input').fill('Ana');
      await A.locator('#create-room').click();
      await A.locator('#hud-room-code').waitFor({ timeout: 15_000 });
      let code = (await A.locator('#hud-room-code').innerText()).trim().toUpperCase();
      ok(/^[A-HJ-NP-Z2-9]{4}$/.test(code), `sala criada via UI (código=${code})`);

      await B.goto(URL, { waitUntil: 'domcontentloaded' });
      await B.locator('#name-input').fill('Bia');
      await B.locator('#room-code-input').fill(code);
      await B.locator('#join-room').click();
      await B.locator('#hud-room-code').waitFor({ timeout: 15_000 });
      const codeB = (await B.locator('#hud-room-code').innerText()).trim().toUpperCase();
      ok(codeB === code, `B entrou na mesma sala via UI (${codeB})`);

      // Votação real via UI: mapa + modo Horda nos 2 contextos.
      for (const P of [A, B]) {
        await P.locator('#mapvote-overlay:not(.hidden)').waitFor({ timeout: 20_000 });
      }
      ok(true, 'overlay de votação visível (briefing)');
      for (const P of [A, B]) {
        // Modo antes do mapa: o briefing pode encerrar nos votos de mapa.
        // (O clique no mapa também carrega o modo atual; default FFA.)
        await P.locator('#modevote-horde').click();
        await P.locator('#mapvote-field').click();
      }
      ok(true, '2 contextos votaram mapa + Horda via UI');
      for (const P of [A, B]) {
        await P.locator('#mapvote-overlay').waitFor({ state: 'hidden', timeout: 20_000 });
      }

      const sA = await waitFor(A, (s) => s.phase === 'playing' && s.mode === 'horde', 30_000, 'playing/horde em A');
      const sB = await waitFor(B, (s) => s.phase === 'playing' && s.mode === 'horde', 30_000, 'playing/horde em B');
      ok(sA.mode === 'horde' && sB.mode === 'horde', 'modo Horda ativo nos 2 clientes');

      // O1 nasce: espera zumbis VIVOS (health>0, não só telegrafo).
      const live = await waitFor(A, (s) => s.zombies.some((z) => z.health > 0), 60_000, 'O1 nascer (zumbi vivo)');
      ok(true, `O1 nasceu (${live.zombies.filter((z) => z.health > 0).length} vivos de ${live.zombies.length} no snapshot)`);
      const timer = await A.locator('#hud-timer').innerText().catch(() => '');
      ok(/ONDA 1/.test(timer), `HUD mostra ONDA 1 ("${timer.trim().slice(0, 60)}")`);

      // Jogando: tecla move o jogador no modo Horda.
      const before = await snapOf(A);
      await A.keyboard.down('KeyW');
      await sleep(1000);
      await A.keyboard.up('KeyW');
      const after = await snapOf(A);
      const moved = Math.hypot(after.you.x - before.you.x, after.you.y - before.you.y);
      ok(moved > 20, `movimento por tecla na Horda (Δ ${moved.toFixed(0)}px)`);

      // Zumbis interpolam/andam: posições mudam entre amostras.
      const p1 = (await snapOf(A)).zombies;
      await sleep(600);
      const p2 = (await snapOf(A)).zombies;
      const sameIds = p1.filter((a) => p2.some((b) => b.id === a.id));
      let drift = 0;
      for (const a of sameIds) {
        const b = p2.find((x) => x.id === a.id);
        drift = Math.max(drift, Math.hypot(b.x - a.x, b.y - a.y));
      }
      ok(sameIds.length > 0 && drift > 1, `zumbis se movem/interpolam (${sameIds.length} acompanhados, drift ${drift.toFixed(1)}px)`);

      // Canvas redesenha de verdade (2 leituras com 600ms de diferença).
      const shot1 = await A.evaluate(() => document.getElementById('game-canvas').toDataURL());
      await sleep(600);
      const shot2 = await A.evaluate(() => document.getElementById('game-canvas').toDataURL());
      ok(shot1.length > 10_000 && shot1 !== shot2, 'canvas 2D redesenhando (frames diferentes)');

      ok(problems.length === 0, `sem pageerror/falha de rede (${problems.length})`);
      for (const p of problems.slice(0, 10)) console.log(`   [browser] ${p}`);

      await browser.close();
    } finally {
      try { await browser.close(); } catch { /* já fechado */ }
    }
  } finally {
    srv.kill('SIGTERM');
    if (!KEEP) await Promise.race([dead, sleep(3000)]);
  }
  console.log(failures === 0 ? '\nHORDE-BROWSER OK' : `\nHORDE-BROWSER FALHOU: ${failures} asserções`);
  if (problems.length > 0) {
    console.log('problemas acumulados:');
    for (const p of problems.slice(0, 15)) console.log(`   [acumulado] ${p}`);
  }
  process.exit(failures === 0 ? 0 : 1);
};

run().catch((err) => { console.error('ERRO:', err?.message ?? err); process.exit(1); });
