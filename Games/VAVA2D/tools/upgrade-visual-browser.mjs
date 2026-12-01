#!/usr/bin/env node
// UPGRADE VISUAL VAVA2D — passe visual (só apresentação): navegador headless, 2 clientes
// em Horda real (servidor real + build de produção + Chromium headless +
// 2 contextos isolados, perfis temporários — nada do perfil pessoal).
// Prova: 1) onda ativa + HUD ONDA; 2) dano real com flash/número/barra;
// 3) barra de vida sobre zumbi danificado (pixels no canvas); 4) chefe
// (boss-bar + portal COLOSSO — estado forçado via hook, SÓ apresentação,
// mesmos campos que o servidor envia; rotulado no relatório).
// Screenshots em /tmp/opencode. Falha != 0.
// Uso: node tools/polish-browser.mjs [--port 3927]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const VAVA_ROOT = resolve(HERE, '..');
const SERVER_DIR = join(VAVA_ROOT, 'packages', 'server');
const TSX = join(VAVA_ROOT, 'node_modules', '.bin', 'tsx');
const SHOTS = '/tmp/opencode';
mkdirSync(SHOTS, { recursive: true });

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i], process.argv[i + 1] ?? '');
}
const PORT = Number(args.get('--port') ?? '3927');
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
  throw new Error('Chromium não encontrado');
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
      tick: s.tick,
      wave: s.horde?.wave ?? null,
      waveState: s.horde?.waveState ?? null,
      remaining: s.horde?.remaining ?? null,
      you: s.you ? { x: s.you.x, y: s.you.y, alive: s.you.alive, health: s.you.health } : null,
      zombies: (s.zombies ?? []).map((z) => ({ id: z.id, kind: z.kind, x: z.x, y: z.y, health: z.health, maxHealth: z.maxHealth ?? null })),
    };
  });

const screenOf = (page, wx, wy) =>
  page.evaluate(([x, y]) => {
    const g = window.__vava?.game;
    const cam = g?.camera;
    const ren = g?.renderer;
    if (!g || !cam || !ren || !ren.width || !ren.height) return null;
    return {
      x: (x - cam.x) * cam.scale + ren.width / 2,
      y: (y - cam.y) * cam.scale + ren.height / 2,
    };
  }, [wx, wy]);

// Conta pixels próximos das cores-alvo num recorte do canvas ao redor de (sx, sy).
const countPixels = (page, sx, sy, half, targets, tol = 48) =>
  page.evaluate(([x, y, h, tg, t]) => {
    const cv = document.getElementById('game-canvas');
    if (!(cv instanceof HTMLCanvasElement)) return { ok: false, frac: 0 };
    const ctx = cv.getContext('2d');
    if (!ctx) return { ok: false, frac: 0 };
    const x0 = Math.max(0, Math.floor(x - h));
    const y0 = Math.max(0, Math.floor(y - h));
    const w = Math.min(cv.width - x0, h * 2);
    const hh = Math.min(cv.height - y0, h * 2);
    if (w <= 0 || hh <= 0) return { ok: false, frac: 0 };
    const d = ctx.getImageData(x0, y0, w, hh).data;
    const rgb = tg.map((c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);
    let hit = 0;
    const n = w * hh;
    for (let i = 0; i < n; i += 1) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      for (const [tr, tg2, tb] of rgb) {
        if (Math.abs(r - tr) <= t && Math.abs(g - tg2) <= t && Math.abs(b - tb) <= t) { hit += 1; break; }
      }
    }
    return { ok: true, frac: hit / n };
  }, [sx, sy, half, targets, tol]);

async function waitFor(page, pred, timeout, label) {
  const t0 = Date.now();
  for (;;) {
    const s = await snapOf(page).catch(() => null);
    if (s && pred(s)) return s;
    if (Date.now() - t0 > timeout) throw new Error(`timeout esperando: ${label}`);
    await sleep(400);
  }
}

const run = async () => {
  if (!existsSync(join(VAVA_ROOT, 'packages', 'client', 'dist', 'index.html'))) {
    throw new Error('sem build do cliente (rode npm run build em Games/VAVA2D)');
  }
  const srv = spawn(process.execPath, [TSX, 'src/index.ts'], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const problems = [];
  srv.on('error', (e) => problems.push(`server spawn: ${String(e).slice(0, 160)}`));
  const dead = new Promise((resolve) => srv.on('exit', (code) => resolve(code)));
  try {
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
      const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const A = await ctxA.newPage();
      const B = await ctxB.newPage();
      watch(A, 'A', problems);
      watch(B, 'B', problems);

      await A.goto(URL, { waitUntil: 'domcontentloaded' });
      await A.locator('#name-input').fill('Ana');
      await A.locator('#create-room').click();
      await A.locator('#hud-room-code').waitFor({ timeout: 15_000 });
      const code = (await A.locator('#hud-room-code').innerText()).trim().toUpperCase();
      ok(/^[A-HJ-NP-Z2-9]{4}$/.test(code), `sala criada via UI (código=${code})`);

      await B.goto(URL, { waitUntil: 'domcontentloaded' });
      await B.locator('#name-input').fill('Bia');
      await B.locator('#room-code-input').fill(code);
      await B.locator('#join-room').click();
      await B.locator('#hud-room-code').waitFor({ timeout: 15_000 });

      const tV0 = Date.now();
      for (const [lbl, P] of [['A', A], ['B', B]]) {
        await P.locator('#mapvote-overlay:not(.hidden)').waitFor({ timeout: 20_000 });
        await P.locator('#modevote-horde').click({ timeout: 12_000 });
        await P.locator('#mapvote-field').click({ timeout: 12_000 });
        console.log(`   [voto] ${lbl} votou horde+field t+${((Date.now() - tV0) / 1000).toFixed(1)}s`);
      }
      for (const [lbl, P] of [['A', A], ['B', B]]) {
        await P.locator('#mapvote-overlay').waitFor({ state: 'hidden', timeout: 25_000 });
      }
      ok(true, '2 contextos votaram mapa + Horda via UI');

      await waitFor(A, (s) => s.phase === 'playing' && s.mode === 'horde', 30_000, 'playing/horde em A');
      const live = await waitFor(A, (s) => s.zombies.some((z) => z.health > 0), 60_000, 'O1 nascer');
      ok(live.wave === 1 && live.waveState === 'active', `O1 ativa (wave=${live.wave}/${live.waveState})`);
      const timer = await A.locator('#hud-timer').innerText().catch(() => '');
      ok(/ONDA 1/.test(timer), `HUD mostra ONDA 1 ("${timer.trim().slice(0, 70)}")`);
      await sleep(1200);
      await A.screenshot({ path: join(SHOTS, 'vava-visual-wave.png') });
      ok(true, 'screenshot onda ativa: vava-visual-wave.png');

      // Fluidez: tecla move o jogador (apresentação/câmera acompanham).
      const mvBefore = await snapOf(A);
      await A.keyboard.down('KeyW');
      await sleep(1000);
      await A.keyboard.up('KeyW');
      const mvAfter = await snapOf(A);
      const moved = mvBefore?.you && mvAfter?.you
        ? Math.hypot(mvAfter.you.x - mvBefore.you.x, mvAfter.you.y - mvBefore.you.y)
        : 0;
      ok(moved > 20, `movimento por tecla na Horda (Δ ${moved.toFixed(0)}px)`);

      // DANO REAL (anti-flake): bala para em obstáculo — colisão real do
      // servidor via segmentCircleHit sobre obstaclesFor (correto no jogo).
      // Mira exige linha de tiro livre: caça até ≤320px, rajada curta,
      // confere dano no snapshot; sem dano, re-seleciona outro alvo DISTINTO
      // (até 6 tentativas). Dano>0 prova a linha livre. Screenshot DURANTE
      // a rajada que fere (flash 140ms + número 0.75s + partículas + barra).
      const hpSum = (s) => s.zombies.reduce((acc, z) => acc + z.health, 0);
      const triedIds = new Set();
      const held = new Set();
      const setKeys = async (want) => {
        for (const k of [...held].filter((k) => !want.includes(k))) { await A.keyboard.up(k); held.delete(k); }
        for (const k of want.filter((k) => !held.has(k))) { await A.keyboard.down(k); held.add(k); }
      };
      const ensureAliveA = async () =>
        waitFor(A, (s) => s.you?.alive === true, 45_000, 'respawn de A p/ atirar');
      // Anda até o alvo id ficar a maxDist (o zumbi se move; re-mira a cada
      // amostra). Retorna o alvo fresco ou null (timeout/morreu/caiu).
      const walkTo = async (id, maxDist, timeoutMs) => {
        const t0 = Date.now();
        try {
          for (;;) {
            const s = await snapOf(A).catch(() => null);
            const me = s?.you;
            const z = s?.zombies.find((c) => c.id === id && c.health > 0);
            if (!z || !me) return null;
            if (!me.alive) return null;
            if (Math.hypot(z.x - me.x, z.y - me.y) <= maxDist) return z;
            const want = [];
            if (z.y < me.y - 30) want.push('KeyW');
            else if (z.y > me.y + 30) want.push('KeyS');
            if (z.x < me.x - 30) want.push('KeyA');
            else if (z.x > me.x + 30) want.push('KeyD');
            await setKeys(want);
            if (Date.now() - t0 > timeoutMs) return null;
            await sleep(350);
          }
        } finally {
          await setKeys([]);
        }
      };
      // Uma tentativa num alvo distinto: caça até perto, recarrega, rajada
      // curta com re-mira. Retorna a prova de dano por-alvo (imune a spawns
      // da onda, que somem HP no total): { hurt, shot, id, hpBefore, hpAfter }.
      const tryTarget = async (id, burstMs) => {
        await ensureAliveA();
        const z = await walkTo(id, 320, 25_000);
        if (!z) return { hurt: false };
        triedIds.add(id);
        const snapBefore = await snapOf(A);
        const hpMapBefore = new Map((snapBefore?.zombies ?? []).map((c) => [c.id, c.health]));
        const hpBefore = z.health;
        const pt = await screenOf(A, z.x, z.y);
        if (!pt) return { hurt: false };
        // Pente cheio antes da rajada (recarga manual — "R · recarregar").
        await A.keyboard.press('KeyR');
        await sleep(1500);
        await ensureAliveA();
        await A.mouse.move(pt.x, pt.y);
        await A.mouse.down();
        let hurt = false;
        let shot = false;
        let proofId = id;
        let proofAfter = hpBefore;
        try {
          const t0 = Date.now();
          while (Date.now() - t0 < burstMs) {
            await sleep(300);
            const s = await snapOf(A).catch(() => null);
            if (!s?.you?.alive) break;
            const p = s.zombies.find((c) => c.id === id);
            if (p && p.health > 0) {
              const q = await screenOf(A, p.x, p.y);
              if (q) await A.mouse.move(q.x, q.y);
              if (p.health < hpBefore) {
                hurt = true;
                proofAfter = p.health;
                await A.screenshot({ path: join(SHOTS, 'vava-visual-damage.png') });
                shot = true;
                break;
              }
            } else {
              hurt = true; // morreu = sofreu dano
              proofAfter = 0;
              break;
            }
          }
          if (!hurt) {
            // Acerto em OUTRO zumbi (rajada varreu): diff por id, à prova
            // de spawn (spawn só adiciona HP, nunca reduz).
            const sEnd = await snapOf(A).catch(() => null);
            for (const c of sEnd?.zombies ?? []) {
              const before = hpMapBefore.get(c.id);
              if (before !== undefined && c.health < before) {
                hurt = true;
                proofId = c.id;
                proofAfter = c.health;
                break;
              }
            }
            if (!hurt) {
              for (const [cid, hpb] of hpMapBefore) {
                const still = (sEnd?.zombies ?? []).find((c) => c.id === cid);
                if ((!still || still.health <= 0) && hpb > 0) {
                  hurt = true;
                  proofId = cid;
                  proofAfter = 0;
                  break;
                }
              }
            }
          }
        } finally {
          await A.mouse.up();
        }
        return { hurt, shot, id: proofId, hpBefore: hpMapBefore.get(proofId) ?? hpBefore, hpAfter: proofAfter };
      };
      let proof = null;
      for (let attempt = 0; attempt < 6 && !proof; attempt += 1) {
        const sPick = await snapOf(A).catch(() => null);
        const next = sPick?.zombies
          .filter((z) => z.health > 0 && !triedIds.has(z.id))
          .map((z) => ({ z, d: Math.hypot(z.x - sPick.you.x, z.y - sPick.you.y) }))
          .sort((a, b) => a.d - b.d)[0]?.z ?? null;
        if (!next) break;
        console.log(`   [mira] tentativa ${attempt + 1}: alvo z_${next.id} (${next.kind})`);
        const r = await tryTarget(next.id, 2500);
        if (r.hurt) {
          proof = { id: r.id, hpBefore: r.hpBefore, hpAfter: r.hpAfter };
          if (!r.shot) {
            await A.screenshot({ path: join(SHOTS, 'vava-visual-damage.png') });
          }
        }
      }
      const sAfter = await snapOf(A).catch(() => null);
      if (!proof) {
        ok(false, 'flash/partícula de dano: sem dano em 6 alvos distintos (linhas bloqueadas?)');
        ok(false, `dano real no snapshot: nenhum alvo perdeu HP em 6 tentativas (total ${sAfter ? hpSum(sAfter) : '?'})`);
      } else {
        const pMid = sAfter?.zombies.find((z) => z.id === proof.id);
        if (pMid && pMid.health > 0) {
          const q = await screenOf(A, pMid.x, pMid.y);
          if (q) {
            // Flash branco (#ffffff) ou partícula de hit no recorte do alvo.
            const flash = await countPixels(A, q.x, q.y, 30, ['#ffffff', '#ffcf7a', '#d98545']);
            console.log(`   [dano] alvo hp ${proof.hpBefore} -> ${pMid.health}/${pMid.maxHealth ?? '?'} px-hit-frac=${flash.frac.toFixed(4)}`);
            ok(flash.ok && flash.frac > 0.001, `flash/partícula de dano visível no alvo (frac=${flash.frac.toFixed(4)})`);
          } else {
            ok(false, 'sem coordenadas de tela p/ flash do alvo ferido');
          }
        } else {
          console.log('   [dano] alvo morreu na rajada (dano comprovado pelo abate)');
          ok(true, 'alvo abatido na rajada (dano comprovado)');
        }
        ok(proof.hpAfter < proof.hpBefore, `dano real no snapshot (alvo z_${proof.id} hp ${proof.hpBefore} -> ${proof.hpAfter})`);
      }

      // BARRA DE VIDA: precisa de um zumbi vivo DANIFICADO. Reusa a rotina
      // anti-flake (alvos distintos, linha livre provada por dano>0); cada
      // tentativa deixa rastro de HP — o primeiro ferido vivo serve.
      let wounded = (sAfter?.zombies ?? [])
        .filter((z) => z.health > 0 && z.maxHealth != null && z.health < z.maxHealth)
        .sort((a, b) => (a.health / (a.maxHealth || 1)) - (b.health / (b.maxHealth || 1)))[0] ?? null;
      for (let attempt = 0; attempt < 3 && !wounded; attempt += 1) {
        const sPick = await snapOf(A).catch(() => null);
        const pick = sPick?.zombies
          .filter((z) => z.health > 0 && !triedIds.has(z.id))
          .map((z) => ({ z, d: Math.hypot(z.x - sPick.you.x, z.y - sPick.you.y) }))
          .sort((a, b) => a.d - b.d)[0]?.z ?? null;
        if (!pick) break;
        await tryTarget(pick.id, 1200);
        await sleep(400);
        const sChk = await snapOf(A).catch(() => null);
        wounded = sChk?.zombies
          .filter((z) => z.health > 0 && z.maxHealth != null && z.health < z.maxHealth)
          .sort((a, b) => (a.health / (a.maxHealth || 1)) - (b.health / (b.maxHealth || 1)))[0] ?? null;
      }
      if (!wounded) {
        ok(false, 'sem zumbi danificado-vivo p/ validar a barra (3 rajadas)');
      } else {
        const q = await screenOf(A, wounded.x, wounded.y);
        await A.screenshot({ path: join(SHOTS, 'vava-visual-healthbar.png') });
        if (q) {
          const bar = await countPixels(A, q.x, q.y - 20, 40, ['#8ed77e', '#f0b45b', '#f06d62']);
          console.log(`   [barra] alvo hp ${wounded.health}/${wounded.maxHealth} px-bar-frac=${bar.frac.toFixed(4)}`);
          ok(bar.ok && bar.frac > 0.0005, `barra de vida visível sobre zumbi danificado (frac=${bar.frac.toFixed(4)}) + vava-visual-healthbar.png`);
        } else {
          ok(false, 'sem coordenadas de tela p/ barra');
        }
      }

      // CHEFE (hook de apresentação: congela rede, injeta snapshot com os
      // MESMOS campos do servidor — telegrafo Colosso + Colosso vivo 600/1000
      // perto do jogador — via onSnapshot real; restaura recarregando).
      // Se o jogador caiu nas rajadas, espera o respawn (sem overlay de morte
      // o canvas fica limpo p/ os asserts de pixel).
      await B.close().catch(() => {});
      try {
        await waitFor(A, (s) => s.you?.alive === true, 45_000, 'respawn p/ hook do chefe');
        const boss = await A.evaluate(() => {
          const g = window.__vava?.game;
          if (!g || !g.latest || !g.latest.you) return null;
          const base = structuredClone(g.latest);
          // Perto do CENTRO DA CÂMERA (garante on-screen, independente de onde
          // o jogador está): telegrafo à esquerda, Colosso vivo à direita.
          const cx = Math.round(g.camera.x);
          const cy = Math.round(g.camera.y);
          base.tick = (base.tick ?? 0) + 1000;
          base.horde = { ...(base.horde ?? {}), wave: 5, waveState: 'active', remaining: 9, reserves: 0, result: null, nextWaveIn: 0, runTime: base.horde?.runTime ?? 60 };
          base.zombies = [
            { id: 9001, kind: 'colossus', x: cx - 180, y: cy - 90, health: 0 },
            { id: 9002, kind: 'colossus', x: cx + 170, y: cy + 40, health: 600, maxHealth: 1000 },
          ];
          const conn = g.connection;
          if (conn) conn.onMessage = () => {};
          g.onSnapshot(base);
          return { tel: { x: base.zombies[0].x, y: base.zombies[0].y }, live: { x: base.zombies[1].x, y: base.zombies[1].y } };
        });
        if (!boss) throw new Error('hook do chefe falhou (sem latest)');
        await sleep(700);
        const bossBar = await A.evaluate(() => {
          const el = document.getElementById('boss-bar');
          if (!el) return null;
          const fill = document.getElementById('boss-fill');
          return { visible: !el.classList.contains('hidden'), width: fill ? fill.style.width : null, label: el.querySelector('.boss-label')?.textContent ?? null };
        });
        ok(bossBar && bossBar.visible, `boss-bar visível no DOM (label=${bossBar?.label ?? '?'}, width=${bossBar?.width ?? '?'})`);
        ok(bossBar?.width === '60%', `boss-bar em 60% (600/1000, width=${bossBar?.width ?? '?'})`);
        ok(/ONDA 5/.test(bossBar?.label ?? ''), `boss-bar rotula a onda (label="${bossBar?.label ?? '?'}")`);
        // Interpolador converge em ~1s (rede congelada); espera o portal pintar.
        let portal = { ok: false, frac: 0 };
        const telPt = await screenOf(A, boss.tel.x, boss.tel.y);
        if (telPt) {
          const t0 = Date.now();
          for (;;) {
            portal = await countPixels(A, telPt.x, telPt.y, 60, ['#ff3b30', '#ff6b5e']);
            if ((portal.ok && portal.frac > 0.001) || Date.now() - t0 > 8000) break;
            await sleep(400);
          }
          console.log(`   [chefe] portal px-frac=${portal.frac.toFixed(4)}`);
          ok(portal.ok && portal.frac > 0.001, `portal do Colosso visível (frac=${portal.frac.toFixed(4)}) + vava-visual-boss.png`);
        } else {
          ok(false, 'sem coordenadas de tela p/ portal do Colosso');
        }
        await A.screenshot({ path: join(SHOTS, 'vava-visual-boss.png') });
        const livePt = await screenOf(A, boss.live.x, boss.live.y);
        if (livePt) {
          const cbar = await countPixels(A, livePt.x, livePt.y - 24, 45, ['#f0b45b', '#8ed77e', '#f06d62']);
          console.log(`   [chefe] barra do Colosso px-frac=${cbar.frac.toFixed(4)}`);
          ok(cbar.ok && cbar.frac > 0.0005, `barra do Colosso vivo visível (frac=${cbar.frac.toFixed(4)})`);
        } else {
          ok(false, 'sem coordenadas de tela p/ Colosso vivo');
        }
      } finally {
        await A.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      }

      ok(problems.length === 0, `sem pageerror/falha de rede (${problems.length})`);
      for (const p of problems.slice(0, 10)) console.log(`   [browser] ${p}`);

      await browser.close();
    } finally {
      try { await browser.close(); } catch { /* já fechado */ }
    }
  } finally {
    srv.kill('SIGTERM');
    await Promise.race([dead, sleep(3000)]);
  }
  console.log(failures === 0 ? '\nVISUAL-BROWSER OK' : `\nVISUAL-BROWSER FALHOU: ${failures} asserções`);
  process.exit(failures === 0 ? 0 : 1);
};

run().catch((err) => { console.error('ERRO:', err?.message ?? err); process.exit(1); });
