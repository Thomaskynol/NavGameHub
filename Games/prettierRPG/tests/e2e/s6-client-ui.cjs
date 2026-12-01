'use strict';
// S6 — CLIENT/UI (§10 + 3.1–3.5 + §6): barra AA+Q/W/E+HEAD/CHEST/BOOTS, mira teclado+clique,
// build efetiva, IDs canônicos, PvE rede (dano/cura/stats independentes/editor), finish/Reawaken,
// 2 salas, reconexão, Hub lado-jogo. Efeito real (dano/cura/estado), não "não travou".
// Browsers isolados (contextos efêmeros, nunca perfil pessoal). Log em /tmp/opencode.
const fs = require('fs');
const path = require('path');
const H = require('./h.cjs');

const HTTP = process.env.E2E_HTTP || 'http://127.0.0.1:8097';
const OUT = process.env.E2E_LOG || '/tmp/opencode';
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const errors = [];
  const watch = (page, tag) => {
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag}] console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
  };
  const chrom = await PW.chromium.launch({ headless: true });

  // ---- FFA UI: 1 browser + 1 WS bot (2 clientes, efeito autoritativo) ----
  const ctxA = await chrom.newContext({ viewport: { width: 1280, height: 720 } });
  const A = await ctxA.newPage(); watch(A, 'ffa-A');
  await A.goto(HTTP, { waitUntil: 'networkidle' });
  await A.fill('#in-nick', 'UI-FFA1');
  await A.selectOption('#in-modo', 'ffa');
  await A.click('#btn-criar');
  await A.waitForSelector('#tela-lobby:not(.oculto)', { timeout: 8000 });
  const codeFFA = (await A.textContent('#lobby-codigo')).trim();
  check('FFA UI criou sala', /^[A-Z2-9]{4}$/.test(codeFFA), codeFFA);

  const B = new H.Bot('UI-FFAbot');
  await H.joinRoom(B, codeFFA);
  check('WS entrou na sala da UI', B.joined.code === codeFFA);
  await A.click('#btn-pronto');
  B.send({ type: 'ready', ready: true });
  await A.waitForSelector('#tela-jogo:not(.oculto)', { timeout: 15000 });
  check('FFA iniciou (browser+bot)', true, 'state=' + B.last.state);
  await A.screenshot({ path: path.join(OUT, 's6-1-ffa-lobby-jogo.png') });

  // barra completa AA+Q/W/E+HEAD/CHEST/BOOTS com nome/custo/CD
  const slots = await A.$$eval('#barra-skills .tile', (els) => els.map((e) => e.dataset.slot));
  check('barra tem AA+Q/W/E+HEAD/CHEST/BOOTS', ['AA', 'Q', 'W', 'E', 'HEAD', 'CHEST', 'BOOTS'].every((s) => slots.includes(s)), slots.join(','));
  const barraTitles = await A.$$eval('#barra-skills .tile', (els) => els.map((e) => e.title || e.getAttribute('aria-label') || ''));
  check('barra mostra custo/CD', barraTitles.some((t) => /en · CD/.test(t)), barraTitles.join(' | ').slice(0, 160));

  // ativação por teclado Q/W/E + 4/5/6, Esc cancela, e por clique
  // acks lidos do ackLog por crescimento (lastAck tem só getter: atribuir
  // null é no-op; slot+action do ack novo amarram causalidade ao envio atual)
  const ackCount = () => A.evaluate(() => window.__prpg.ackLog.length);
  const lastSkillAck = () => A.evaluate(() => { const l = window.__prpg.ackLog; return l.length ? l[l.length - 1] : null; });
  for (const [tecla, slot] of [['q', 'Q'], ['w', 'W'], ['e', 'E'], ['4', 'HEAD'], ['5', 'CHEST'], ['6', 'BOOTS']]) {
    const n0 = await ackCount();
    await A.keyboard.press(tecla);
    await sleep(300);
    const mira = await A.textContent('#mira-info');
    const vis = await A.locator('#mira-info:not(.oculto)').count();
    // self skills aplicam direto (sem mira); demais armam mira
    if (vis === 1) check(`tecla ${tecla} arma ${slot} ou aplica`, new RegExp(slot).test(mira), mira.slice(0, 80));
    else {
      // self aplicou direto: um ack NOVO do servidor (action+slot+ok)
      const cresceu = await A.waitForFunction((n) => window.__prpg.ackLog.length > n, n0, { timeout: 3000 }).then(() => true).catch(() => false);
      const ack = cresceu ? await lastSkillAck() : null;
      check(`tecla ${tecla} (${slot} self aplicou direto)`, !!ack && ack.action === 'skill' && ack.ok === true && String(ack.slot).toUpperCase() === slot, JSON.stringify(ack && { action: ack.action, ok: ack.ok, slot: ack.slot }));
    }
    await A.keyboard.press('Escape');
    await sleep(200);
  }
  check('Esc cancela mira', await A.locator('#mira-info.oculto').count() === 1);
  // clique na carta HEAD: mira, self-apply com ack, ou bloqueio honesto de CD.
  // (HEAD/CHEST foram usados acima; shield CD 25s → recarga é o esperado.)
  // Clique despachado no tile atual: a barra re-renderiza a cada snapshot
  // (~10Hz) e o clique de mouse cai entre nós (down/up em elementos distintos,
  // sem evento) — dispatch chama o mesmo onclick pelo protocolo real.
  // Toasts somem no próximo snapshot (render limpa #toast ao entrar em jogo
  // e a cada estado): observa transições via MutationObserver, não leitura
  // pontual.
  const nH = await ackCount();
  await A.evaluate(() => {
    window.__toasts = [];
    new MutationObserver(() => window.__toasts.push(document.getElementById('toast').textContent))
      .observe(document.getElementById('toast'), { childList: true, characterData: true, subtree: true });
    document.querySelector('#barra-skills .tile[data-slot="HEAD"]').click();
  });
  await sleep(400);
  const miraHead = await A.locator('#mira-info:not(.oculto)').count();
  if (miraHead === 1) {
    const miraH = await A.textContent('#mira-info');
    check('clique na carta HEAD arma mira', /HEAD/.test(miraH), miraH.slice(0, 80));
  } else {
    const ackH = (await ackCount()) > nH ? await lastSkillAck() : null;
    const toastsH = await A.evaluate(() => window.__toasts || []);
    const aplicou = !!ackH && ackH.action === 'skill' && ackH.ok === true && String(ackH.slot).toUpperCase() === 'HEAD';
    check('clique na carta HEAD tem efeito (self-apply ou CD)', aplicou || toastsH.some((t) => /recarga/i.test(t)), `mira=0 ack=${JSON.stringify(ackH && { ok: ackH.ok, slot: ackH.slot })} toasts=${JSON.stringify(toastsH).slice(0, 80)}`);
  }
  await A.keyboard.press('Escape');

  // mover via clique no canvas → efeito autoritativo observado pelo bot
  // (destino pode cair em obstáculo — tenta até 3 pontos distintos)
  const box = await A.locator('#cv').boundingBox();
  let andou = 0;
  for (const [fx, fy] of [[0.3, 0.3], [0.7, 0.3], [0.3, 0.7]]) {
    const p0 = B.other('UI-FFA1');
    await A.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await sleep(2500);
    const p1 = B.other('UI-FFA1');
    andou = p0 && p1 ? Math.hypot(p1.x - p0.x, p1.y - p0.y) : 0;
    if (andou > 1) break;
  }
  check('clique UI moveu (autoridade viu)', andou > 1, `andou ${andou.toFixed(1)}m`);
  // bot bate no browser → barra do browser mostra dano (efeito no outro cliente)
  // marcador real: largura da barra de HP da fileira do jogador cai (texto da
  // lista muda por qualquer motivo — kills, alvo, efeitos — e nada prova)
  const barW = () => A.$eval('#lista-combate .fileira.eu .fbar.hp i', (el) => parseFloat(el.style.width));
  const rowEu = () => A.$eval('#lista-combate .fileira.eu', (el) => el.textContent);
  const wDom0 = await barW();
  // aproxima bot e ataca até dano RELEVANTE (≥2% do max: queda em pp observável
  // na barra; spawns opostos distam ~84m a 6u/s: orçamento folgado p/ travessia)
  const maxB = B.other('UI-FFA1').maxHp;
  const hpB0 = B.other('UI-FFA1').hp;
  for (let i = 0; i < 150; i++) {
    const me = B.me(), tgt = B.other('UI-FFA1');
    if (!me || !tgt) { await sleep(300); continue; }
    if (tgt.hp <= hpB0 - 0.02 * maxB) break;
    if (Math.hypot(me.x - tgt.x, me.y - tgt.y) > 2.2) B.send({ type: 'move', x: +(tgt.x + 1.2).toFixed(1), y: +tgt.y.toFixed(1) });
    else { B.send({ type: 'attack', target: tgt.id }); if (me.cd && me.cd.q === 0) B.send({ type: 'skill', slot: 'Q', skill: me.build.q, target: tgt.id }); }
    await sleep(350);
    if (B.other('UI-FFA1') && B.other('UI-FFA1').hp <= hpB0 - 0.02 * maxB) break;
  }
  const hpB1 = B.other('UI-FFA1').hp;
  check('bot causou dano relevante (autoridade, ≥2% max)', hpB0 - hpB1 >= 0.02 * maxB, `${hpB0} → ${hpB1} (max ${maxB})`);
  const wDom1 = await barW();
  check('browser exibe dano recebido (barra HP caiu ≥1pp)', wDom0 - wDom1 >= 1, `barra ${wDom0}% → ${wDom1}%`);
  // lista-combate: fileira .eu existe e a barra reflete o hp autoritativo (±2pp)
  const euTxt = await rowEu();
  const espBarra = 100 * hpB1 / maxB;
  check('fileira .eu existe p/ browser', /UI-FFA1/.test(euTxt), euTxt.slice(0, 60));
  check('barra .eu reflete hp autoritativo', Math.abs(wDom1 - espBarra) <= 2, `barra ${wDom1}% vs autoridade ${espBarra.toFixed(1)}%`);
  await A.screenshot({ path: path.join(OUT, 's6-2-ffa-combate.png') });

  // ---- finish real: vítima-WS cai por auto-dano (E bloodthirsty da adaga) e o browser finaliza ----
  // PvP mata direto (sem caído); o único down real em FFA é o auto-dano do E da
  // adaga (−2,5% max/s em si). Browser bate a vítima até ~20%, ela ativa o E e
  // cai (knocked); o browser finaliza pelo botão real (#btn-do-finish).
  const DAGGER_V = { weapon: 'dagger', weaponPassive: 'life-leech', q: 'sunder-armor', w: 'dash', e: 'bloodthirsty-blade', offhand: 'torch', head: 'mercenary-hood', headActive: 'energizing-shield', headPassive: 'balanced-mind', chest: 'mercenary-jacket', chestActive: 'mend-wounds', chestPassive: 'balanced-mind', boots: 'mercenary-shoes', bootsActive: 'dodge', bootsPassive: 'balanced-mind', cape: 'bridgewatch' };
  const V = new H.Bot('UI-Vitima');
  await V.connect();
  V.send({ type: 'join', nick: 'UI-Vitima', room: '', build: DAGGER_V });
  const jV = await V.waitFor(() => V.joined, 8000);
  await V.waitFor(() => V.last, 8000);
  check('vítima criou sala FFA (build adaga)', !!jV.code && V.last.mode === 'ffa', jV.code);
  const ctxF = await chrom.newContext({ viewport: { width: 1280, height: 720 } });
  const F = await ctxF.newPage(); watch(F, 'finish');
  await F.goto(HTTP, { waitUntil: 'networkidle' });
  // build sem DoT na vítima (deep-cuts/Q sangrariam e matariam no PvP antes do
  // auto-down; life-leech só cura o atacante): AA+W derrubam sem pendência
  await F.evaluate(() => {
    const b = JSON.parse(localStorage.getItem('prpg-build') || '{}');
    b.weapon = 'battleaxe'; b.q = 'rending-strike'; b.w = 'deadly-chop'; b.e = 'blood-bandit'; b.passivaArma = 'life-leech';
    localStorage.setItem('prpg-build', JSON.stringify(b));
  });
  await F.fill('#in-nick', 'UI-Finisher');
  await F.fill('#in-code', jV.code);
  await F.click('#btn-entrar');
  await F.waitForSelector('#tela-lobby:not(.oculto)', { timeout: 8000 });
  await F.click('#btn-pronto');
  V.send({ type: 'ready', ready: true });
  await F.waitForSelector('#tela-jogo:not(.oculto)', { timeout: 15000 });
  check('finish: sala browser+vítima em jogo', true, 'code=' + jV.code);
  // browser bate a vítima SEM DoT até ~4,5% (AA + W deadly-chop; Q/deep-cuts
  // sangrariam e o tick PvP mataria antes do auto-down). Alvo ≤102hp: 2 ticks
  // de 57 derrubam (40 turnos); acima disso o resto flutuante (ex. 114→0,15)
  // exigiria 3º tick e, sob loop saturado, estouraria a janela — e reenviar E
  // às cegas DESLIGA o buff. PvP direto mata, auto-dano deita.
  const finSnap = () => F.evaluate(() => {
    const g = window.__prpg; if (!g || !g.snap) return null;
    const s = g.snap, me = s.players.find((p) => p.id === g.myId);
    const v = s.players.find((p) => p.nick === 'UI-Vitima');
    if (!me || !v) return null;
    return { mx: me.x, my: me.y, vx: v.x, vy: v.y, vhp: v.hp, vmax: v.maxHp, valv: !!v.alive, cdw: (me.cd || {}).w || 0, vid: v.id, t: s.time, casting: !!(me.cast || me.chan) };
  });
  let finSt = null;
  const tFin0 = Date.now();
  while (Date.now() - tFin0 < 120000) {
    finSt = await finSnap();
    if (!finSt) { await sleep(400); continue; }
    if (finSt.vhp <= 0.045 * finSt.vmax) break;
    if (Math.hypot(finSt.mx - finSt.vx, finSt.my - finSt.vy) > 2.2) {
      await F.evaluate(([x, y]) => window.__prpg.send({ type: 'move', x, y }), [+finSt.vx.toFixed(1), +finSt.vy.toFixed(1)]);
    } else {
      await F.evaluate((id) => window.__prpg.send({ type: 'attack', target: id }), finSt.vid);
      // W só acima de 12% (502 bruto ~8% mitigado); abaixo disso só AA p/ não matar
      if (finSt.vhp > 0.12 * finSt.vmax && finSt.cdw === 0) await F.evaluate((id) => window.__prpg.send({ type: 'skill', slot: 'W', target: id }), finSt.vid);
    }
    await sleep(350);
  }
  check('vítima enfraquecida (~4,5%) sem matar', !!finSt && finSt.vhp > 0 && finSt.vhp <= 0.045 * finSt.vmax + 1, finSt ? `${finSt.vhp}/${finSt.vmax}` : 'sem snapshot');
  // sem DoT pendente e sem cast em voo: deadly-chop conclui 0,4s DEPOIS do envio
  // (502 bruto mata a vítima fraca e anula o down: PvP mata direto). Drena até
  // hp parado em 3 leituras seguidas + browser sem cast/canal, só então o E.
  let preE = null;
  {
    let calm = 0, lastH = -1;
    const tDr0 = Date.now();
    while (Date.now() - tDr0 < 60000) {
      const st = await finSnap();
      if (!st) { await sleep(400); continue; }
      if (st.valv && !st.casting && st.vhp > 0 && st.vhp === lastH) calm += 1;
      else { calm = (st.valv && !st.casting && st.vhp > 0) ? 1 : 0; }
      lastH = st ? st.vhp : -1;
      if (calm >= 3 && st.vhp <= 0.045 * st.vmax + 1) { preE = st; break; }
      await sleep(1500);
    }
  }
  check('vítima estável sem DoT/cast antes do E', !!preE && preE.valv && preE.vhp > 0 && Math.abs(preE.vhp - finSt.vhp) < 1, JSON.stringify(preE && { vhp: preE.vhp, vmax: preE.vmax }));
  const e0 = V.errors.length;
  V.send({ type: 'skill', slot: 'E' });
  await sleep(1000);
  check('E bloodthirsty aceito (auto-dano)', V.errors.length === e0, JSON.stringify(V.errors.slice(-2)));
  // knock com relógio do jogo (m.time), não parede: sob loop saturado os ticks
  // demoram em parede mas o buff dura 120 turnos; reenviar E às cegas DESLIGA
  // um buff lento ainda válido (toggle). Só reenvia após a janela expirar no
  // jogo (6s+slack) com hp parado — antes disso, tick novo renova a espera.
  let T0 = (await finSnap())?.t ?? null;
  let caiu = null, tentE = 1, lastET = T0;
  let lastHp = preE ? preE.vhp : null;
  let lastT = T0, frozenT = 0; // guarda: t congelado = loop saturado/travado
  const tKn0 = Date.now();
  while (Date.now() - tKn0 < 150000) {
    try { const m = await V.waitFor(() => { const x = V.me(); return x && x.knocked ? true : null; }, 3000); if (m) { caiu = m; break; } } catch { /* segue sondando */ }
    const st = await finSnap();
    if (!st) continue;
    if (lastHp !== null && st.vhp < lastHp - 1) { lastHp = st.vhp; T0 = st.t ?? T0; lastT = st.t ?? lastT; frozenT = 0; continue; } // ticks arrepiando: buff válido, sem reenvio
    // guarda: st.t congelado por 4 polls seguidos (~12s parede: cada poll ~3s
    // no waitFor acima) = jogo não avança; aborta com DIAG em vez de 150s.
    if (st.t !== null && st.t !== undefined) {
      if (st.t === lastT) frozenT++;
      else { lastT = st.t; frozenT = 0; }
      if (frozenT >= 4) { console.log(ts(), 'DIAG knockwait t-congelado', JSON.stringify({ vhp: st.vhp, vmax: st.vmax, t: st.t, tentE })); break; }
    }
    // reenvio SÓ com buff comprovadamente expirado E fora do CD do E (20s de jogo):
    // reenviar antes desliga um buff lento ainda válido (toggle) ou cai no CD.
    if (T0 !== null && st.t !== null && lastET !== null && st.t - T0 > 6500 && st.t - lastET > 20500 && tentE < 4) {
      tentE++; V.send({ type: 'skill', slot: 'E' });
      await sleep(1000);
      const r = await finSnap();
      if (r && r.t !== null && r.t !== undefined) { T0 = r.t; lastET = r.t; }
      lastHp = r ? r.vhp : lastHp;
    }
  }
  check('vítima caiu (knocked real por auto-dano)', !!caiu, caiu ? '' : 'timeout knocked');
  // browser cola (servidor exige ≤3 m) e seleciona a fileira da vítima (caminho real da UI)
  const tApr0 = Date.now();
  let perto = false;
  while (Date.now() - tApr0 < 90000) {
    const st = await finSnap();
    if (!st) { await sleep(400); continue; }
    if (Math.hypot(st.mx - st.vx, st.my - st.vy) <= 2.2) { perto = true; break; }
    await F.evaluate(([x, y]) => window.__prpg.send({ type: 'move', x, y }), [+st.vx.toFixed(1), +st.vy.toFixed(1)]);
    await sleep(400);
  }
  check('browser colado na vítima (alcance finish)', perto);
  await F.evaluate((vid) => {
    const rows = [...document.querySelectorAll('#lista-combate .fileira')];
    const r = rows.find((el) => el.dataset.selecionar === vid);
    if (r) r.click();
  }, V.joined.id);
  const temBtn = await F.waitForSelector('#btn-do-finish', { timeout: 8000 }).then(() => true).catch(() => false);
  check('botão Finalizar real p/ caído', temBtn);
  if (temBtn) await F.evaluate(() => { const b = document.getElementById('btn-do-finish'); if (b) b.click(); });
  // HUD re-renderiza no próximo snapshot (~10Hz): espera o estado Finalizando
  // antes de ler a contagem (leitura imediata pegaria o estado anterior)
  await F.waitForFunction(() => /Finalizando/.test(document.getElementById('finish-info')?.textContent || ''), null, { timeout: 8000 }).then(() => true).catch(() => false);
  const txF1 = await F.evaluate(() => document.getElementById('finish-info').textContent || '');
  check('finish exibe ⏳ Finalizando real', /Finalizando/.test(txF1), txF1.slice(0, 90));
  const parseDt = (t) => { const m = /([\d.]+)s\/5 s/.exec(t || ''); return m ? Number(m[1]) : null; };
  const msLeftEu = () => F.evaluate(() => { const g = window.__prpg; const me = g.snap.players.find((p) => p.id === g.myId); return me && me.finish ? me.finish.msLeft : null; });
  const dt1 = parseDt(txF1), ml1 = await msLeftEu();
  await sleep(1300);
  const txF2 = await F.evaluate(() => document.getElementById('finish-info').textContent || '');
  const dt2 = parseDt(txF2), ml2 = await msLeftEu();
  check('contagem finish avança (dt2>dt1, 0→5s)', dt1 !== null && dt2 !== null && dt2 > dt1, `${dt1} → ${dt2}`);
  check('eu.finish.msLeft decresce (restante 5000→0)', ml1 !== null && ml2 !== null && ml2 < ml1, `${ml1} → ${ml2}`);
  // conclusão real: vítima morre e o finalizador credita o kill (janela antes do respawn 5s;
  // sob loop saturado os 100 turnos do finish esticam em parede — janela folgada)
  let morta = null;
  const tMor0 = Date.now();
  while (Date.now() - tMor0 < 60000) {
    const st = await F.evaluate(() => {
      const g = window.__prpg; if (!g || !g.snap) return null;
      const v = g.snap.players.find((p) => p.nick === 'UI-Vitima');
      const me = g.snap.players.find((p) => p.id === g.myId);
      return v && me ? { alive: v.alive, knocked: !!v.knocked, kills: me.kills } : null;
    });
    if (st && !st.alive && !st.knocked) { morta = st; break; }
    await sleep(300);
  }
  check('finish concluiu (vítima morta, kill creditada)', !!morta && morta.kills >= 1, JSON.stringify(morta));
  check('lista-combate mantém fileira .eu após kill', await F.locator('#lista-combate .fileira.eu').count() === 1);
  await F.screenshot({ path: path.join(OUT, 's6-2b-finish.png') });
  V.close();
  await ctxF.close(); // libera o renderer (finish concluído; F não é mais usado)

  // ---- 2 salas isoladas (UI + WS) ----
  const ctxA2 = await chrom.newContext({ viewport: { width: 1280, height: 720 } });
  const A2 = await ctxA2.newPage(); watch(A2, 'sala2');
  await A2.goto(HTTP, { waitUntil: 'networkidle' });
  await A2.fill('#in-nick', 'UI-SALA2');
  await A2.click('#btn-criar');
  await A2.waitForSelector('#tela-lobby:not(.oculto)', { timeout: 8000 });
  const code2 = (await A2.textContent('#lobby-codigo')).trim();
  check('2ª sala com código distinto (isolamento)', code2 !== codeFFA, `${codeFFA} vs ${code2}`);
  await ctxA2.close(); // libera o renderer (sala2 só servia p/ comparar código)

  // ---- reconexão: WS cai e volta com segredo na sala FFA (vaga reservada) ----
  const idB = B.joined.id, secB = B.joined.secret;
  B.ws.close();
  await sleep(1000);
  const B2 = new H.Bot('UI-FFAbot');
  await B2.connect();
  B2.send({ type: 'join', nick: 'UI-FFAbot', room: codeFFA, build: {}, secret: secB });
  const jr = await B2.waitFor(() => B2.joined, 8000);
  check('reconectou com segredo (mesmo id)', jr.reconnected === true && jr.id === idB, JSON.stringify({ rec: jr.reconnected }));

  // ---- PvE interface (browser solo, IDs canônicos, stats independentes, editor) ----
  const ctxP = await chrom.newContext({ viewport: { width: 1280, height: 720 } });
  const P = await ctxP.newPage(); watch(P, 'pve');
  await P.goto(HTTP, { waitUntil: 'networkidle' });
  await P.fill('#in-nick', 'UI-PvE');
  await P.selectOption('#in-modo', 'pve');
  await P.click('#btn-criar');
  await P.waitForSelector('#tela-lobby:not(.oculto)', { timeout: 8000 });
  const codeP = (await P.textContent('#lobby-codigo')).trim();
  check('PvE UI criou sala', /^[A-Z2-9]{4}$/.test(codeP), codeP);
  await P.click('#btn-pronto');
  await P.waitForSelector('#tela-jogo:not(.oculto)', { timeout: 15000 });
  await sleep(1000);
  check('painel treino visível no PvE rede', await P.locator('#painel-treino:not(.oculto)').count() === 1);
  const slotsP = await P.$$eval('#barra-skills .tile', (els) => els.map((e) => e.dataset.slot));
  check('PvE barra tem 7 slots', ['AA', 'Q', 'W', 'E', 'HEAD', 'CHEST', 'BOOTS'].every((s) => slotsP.includes(s)), slotsP.join(','));
  const efVazio = (await P.textContent('#tr-efeitos')).trim();
  check('monstro sem debuff informa vazio (não traço fixo)', efVazio === 'sem efeitos', `"${efVazio}"`);
  check('2 botões zerar independentes', await P.locator('#btn-treino-zerar-dano').count() === 1 && await P.locator('#btn-treino-zerar-cura').count() === 1);
  // dano via UI no monstro (clique preciso via hook __prpg, mesmo protocolo do jogador)
  const dmg0 = Number((await P.textContent('#tr-dano')).trim());
  let didHit = 'loop';
  const tPv0 = Date.now();
  let dmg1 = dmg0;
  while (Date.now() - tPv0 < 30000) {
    const st = await P.evaluate(() => {
      const g = window.__prpg; if (!g || !g.snap) return null;
      const s = g.snap, me = s.players.find((p) => p.id === g.myId);
      if (!me || !s.monster) return null;
      const d = Math.hypot(me.x - s.monster.x, me.y - s.monster.y);
      if (d > 2.2) { g.send({ type: 'move', x: +(s.monster.x + 1.2).toFixed(1), y: +s.monster.y.toFixed(1) }); return { d, act: 'move' }; }
      g.send({ type: 'attack', target: '__monster__' });
      return { d, act: 'atk' };
    });
    await sleep(400);
    dmg1 = Number((await P.textContent('#tr-dano')).trim());
    if (dmg1 > dmg0) break;
  }
  check('AA UI no __monster__ gerou dano (autoridade)', dmg1 > dmg0, `${dmg0} → ${dmg1}`);
  const dpsTxt = (await P.textContent('#tr-dps')).trim().replace(',', '.');
  check('DPS>0 no painel após dano real (janela 5s)', Number(dpsTxt) > 0, `"${dpsTxt}"`);
  // Q aplica sangramento no monstro → painel exibe o nome real do efeito
  await P.evaluate(() => { const g = window.__prpg; g.send({ type: 'skill', slot: 'Q', target: '__monster__' }); });
  await sleep(1500);
  const efSang = (await P.textContent('#tr-efeitos')).trim();
  check('efeitos no monstro exibe nome real', /sangramento/i.test(efSang), `"${efSang}"`);
  // sangramento expira (~6s): transição observável — nome some, volta 'sem efeitos'
  let efFim = '';
  const tEf0 = Date.now();
  while (Date.now() - tEf0 < 25000) {
    efFim = (await P.textContent('#tr-efeitos')).trim();
    if (efFim === 'sem efeitos') break;
    await sleep(800);
  }
  check('efeito expira e some do painel', efFim === 'sem efeitos', `"${efFim}"`);
  // treino holy no DOM: dano (smite/AA) + cura (desperate E) reais, zerados pelos
  // botões reais (#btn-treino-zerar-dano/cura → pveReset) com snapshot autoritativo
  await P.goto(HTTP, { waitUntil: 'networkidle' });
  await P.evaluate(() => {
    localStorage.setItem('prpg-build', JSON.stringify({ weapon: 'holy', offhand: 'torch', head: 'mercenary-hood', chest: 'soldier-armor', boots: 'soldier-boots', cape: 'bridgewatch', q: 'smite', w: 'sacred-pulse', e: 'desperate-prayer', passivaArma: 'energetic', passivaHead: 'balanced-mind', passivaChest: 'toughness', passivaChest2: 'spirit-crush', headSkill: 'energizing-shield', chestSkill: 'mend-wounds', bootsSkill: 'dodge', passivaBoots: 'balanced-mind' }));
  });
  await P.fill('#in-nick', 'UI-PvEh');
  await P.selectOption('#in-modo', 'pve');
  await P.click('#btn-criar');
  await P.waitForSelector('#tela-lobby:not(.oculto)', { timeout: 8000 });
  await P.click('#btn-pronto');
  await P.waitForSelector('#tela-jogo:not(.oculto)', { timeout: 15000 });
  await sleep(800);
  const holyOk = await P.evaluate(() => { const g = window.__prpg; const me = g.snap.players.find((p) => p.id === g.myId); return me && me.build ? { w: me.build.weapon, q: me.build.q, e: me.build.e } : null; });
  check('build holy efetiva no servidor', !!holyOk && holyOk.w === 'holy' && holyOk.q === 'smite' && holyOk.e === 'desperate-prayer', JSON.stringify(holyOk));
  const snapH = () => P.evaluate(() => {
    const g = window.__prpg; if (!g || !g.snap) return null;
    const s = g.snap, me = s.players.find((p) => p.id === g.myId);
    if (!me || !s.monster) return null;
    return { x: me.x, y: me.y, mx: s.monster.x, my: s.monster.y, alive: me.alive, cdq: (me.cd || {}).q || 0, pve: s.pve };
  });
  const tH0 = Date.now();
  let pveH = null;
  while (Date.now() - tH0 < 90000) {
    const st = await snapH();
    if (!st) { await sleep(400); continue; }
    pveH = st.pve;
    if (pveH && pveH.dmgTotal > 0) break;
    if (!st.alive) { await sleep(3200); continue; } // morreu? espera respawn 3s
    if (Math.hypot(st.x - st.mx, st.y - st.my) > 8) {
      await P.evaluate(([x, y]) => window.__prpg.send({ type: 'move', x, y }), [+(st.mx + 1.2).toFixed(1), +st.my.toFixed(1)]);
    } else {
      await P.evaluate(() => window.__prpg.send({ type: 'attack', target: '__monster__' }));
      if (st.cdq === 0) await P.evaluate(() => window.__prpg.send({ type: 'skill', slot: 'Q', target: '__monster__' }));
    }
    await sleep(400);
  }
  check('smite/AA holy gerou dano (painel+snapshot)', !!pveH && pveH.dmgTotal > 0, JSON.stringify(pveH));
  const hDps = (await P.textContent('#tr-dps')).trim().replace(',', '.');
  check('DPS holy>0 no painel (janela 5s)', Number(hDps) > 0, `"${hDps}"`);
  // cura real no boneco (desperate E, instant; boneco nasce a 25% — sempre há o que curar)
  // roteamento = s3 (nunca mira através da torre 44..56; sem revide, só anda):
  // faixa→sai vertical; norte/leste→oeste por cima; resto→direto; pilar→lateral.
  // Servidor rejeita E além de 13m — mira ≤12 com margem.
  const tD0 = Date.now();
  let pertoDum = false, lastDd = 1e9, lastTd = Date.now(), side = 1;
  while (Date.now() - tD0 < 90000) {
    const st = await P.evaluate(() => {
      const g = window.__prpg; if (!g || !g.snap || !g.snap.dummy) return null;
      const s = g.snap, me = s.players.find((p) => p.id === g.myId);
      if (!me) return null;
      return { x: Math.round(me.x), y: Math.round(me.y), dx: s.dummy.x, dy: s.dummy.y, alive: me.alive };
    });
    if (!st) { await sleep(400); continue; }
    if (!st.alive) { await sleep(3200); continue; }
    const dd = Math.hypot(st.x - st.dx, st.y - st.dy);
    if (dd <= 12) { pertoDum = true; break; }
    if (dd < lastDd - 0.5) { lastDd = dd; lastTd = Date.now(); }
    let wx = st.dx + 1.2, wy = st.dy;
    // sem progresso em 3s, desvio lateral TEM prioridade: waypoint de região
    // pode mirar através/pelo obstáculo parado (ex.: encostado na torre 76,76
    // mirando o oeste) e o else-if nunca alcançaria a recuperação.
    if (Date.now() - lastTd > 3000) {
      side = -side; lastTd = Date.now(); // pilar: desvio lateral 8m
      const L = Math.hypot(st.dx - st.x, st.dy - st.y) || 1;
      wx = st.x + (-(st.dy - st.y) / L) * 8 * side; wy = st.y + ((st.dx - st.x) / L) * 8 * side;
    }
    else if (st.y > 42 && st.y < 58 && st.x > 44) { wx = st.x; wy = st.y < 50 ? 28 : 72; }
    else if (st.y >= 58 && st.x > 44) { wx = 30; wy = st.y; }
    else if (st.x > 58 && st.y > 42) { wx = 70; wy = 28; }
    await P.evaluate(([x, y]) => window.__prpg.send({ type: 'move', x, y }), [+wx.toFixed(1), +wy.toFixed(1)]);
    await sleep(350);
  }
  check('chegou ao boneco (alcance cura)', pertoDum);
  const hc0 = (((await snapH()) || {}).pve || {}).healTotal || 0;
  let hc1 = hc0;
  // E é instantâneo: 1 cast basta em alcance; reenvia só se o servidor recusar
  // por recarga (CD 10s) — nunca à toa. lastAck expõe o motivo real.
  for (let i = 0; i < 4 && hc1 <= hc0; i++) {
    await P.evaluate(() => window.__prpg.send({ type: 'skill', slot: 'E', target: '__dummy__' }));
    await sleep(2000);
    hc1 = (((await snapH()) || {}).pve || {}).healTotal || 0;
    if (hc1 > hc0) break;
    const ackE = await P.evaluate(() => window.__prpg.lastAck);
    if (ackE && /recarga/i.test(ackE.error || '')) await sleep(9000);
    else break; // outro motivo (ex.: alcance) — não adianta repetir
  }
  check('cura desperate-E no __dummy__ (painel+snapshot)', hc1 > hc0, `${hc0} → ${hc1}`);
  const curaDom = Number((await P.textContent('#tr-cura')).trim());
  check('painel #tr-cura sobe com cura real', curaDom > 0, `#tr-cura=${curaDom}`);
  // botões zerar: clique real no DOM, asserção no snapshot autoritativo
  const pveAntes = (((await snapH()) || {}).pve) || {};
  check('pré-condição zerar (dano e cura não-zero)', pveAntes.dmgTotal > 0 && pveAntes.healTotal > 0, JSON.stringify(pveAntes));
  await sleep(2500); // drena smite em voo (cast 0,5s + timer); nada pendente altera o contador
  const preD = ((((await snapH()) || {}).pve) || {}).dmgTotal || 0;
  const preH = ((((await snapH()) || {}).pve) || {}).healTotal || 0;
  await P.click('#btn-treino-zerar-dano');
  await sleep(1000);
  const posD = ((((await snapH()) || {}).pve) || {});
  check('zerar-dano: dmgTotal==0 e cura preservada', posD.dmgTotal === 0 && posD.healTotal >= preH, `dmg ${preD}→${posD.dmgTotal} cura ${preH}→${posD.healTotal}`);
  // dano de novo p/ zerar-cura ter dano a preservar
  const tH2 = Date.now();
  while (Date.now() - tH2 < 60000) {
    const st = await snapH();
    if (!st) { await sleep(400); continue; }
    if (st.pve && st.pve.dmgTotal > 0) break;
    if (!st.alive) { await sleep(3200); continue; }
    if (Math.hypot(st.x - st.mx, st.y - st.my) > 8) {
      await P.evaluate(([x, y]) => window.__prpg.send({ type: 'move', x, y }), [+(st.mx + 1.2).toFixed(1), +st.my.toFixed(1)]);
    } else {
      await P.evaluate(() => window.__prpg.send({ type: 'attack', target: '__monster__' }));
    }
    await sleep(400);
  }
  await sleep(2500);
  const preD2 = ((((await snapH()) || {}).pve) || {}).dmgTotal || 0;
  await P.click('#btn-treino-zerar-cura');
  await sleep(1000);
  const posC = ((((await snapH()) || {}).pve) || {});
  check('zerar-cura heal:true: heal==0 e dano mantido', posC.healTotal === 0 && posC.dmgTotal === preD2 && preD2 > 0, `cura→${posC.healTotal} dmg ${preD2}→${posC.dmgTotal}`);
  // editor no treino rede: abre com botões, pausa, aplica build, fecha e retoma
  await P.goto(HTTP, { waitUntil: 'networkidle' });
  await P.fill('#in-nick', 'UI-PvE2');
  await P.selectOption('#in-modo', 'pve');
  await P.click('#btn-criar');
  await P.waitForSelector('#tela-lobby:not(.oculto)', { timeout: 8000 });
  await P.click('#btn-pronto');
  await P.waitForSelector('#tela-jogo:not(.oculto)', { timeout: 15000 });
  await sleep(800);
  await P.click('#btn-treino-build');
  await sleep(600);
  check('editor abre no PvE rede (modal)', await P.locator('#modal-build:not(.oculto)').count() === 1);
  check('faixa editor visível (monstro parado)', await P.locator('#editor-faixa:not(.oculto)').count() === 1);
  const detalhe0 = await P.textContent('#build-detalhe');
  check('tooltip base sem valores antigos', !/\+50 físico/.test(detalhe0) && !/Custo 15/.test(detalhe0), detalhe0.slice(0, 140));
  // expõe bloodlust + force-field + wall no detalhe p/ conferir tooltips do catálogo/motor
  // head precisa ser scholar-cowl p/ force-field; chest mercenary p/ bloodlust.
  // Modal atual: espaços (esq) → cards de item (centro) → selects data-chave.
  const espaco = (nome) => P.locator('#build-esq .espaco', { hasText: nome });
  const itemCard = (nome) => P.locator('#build-centro .build-itens .item', { hasText: nome });
  await espaco('Arma principal').click();
  await sleep(300);
  await itemCard('Cajado de Fogo').click();
  await sleep(300);
  await P.selectOption('#build-centro select[data-chave="w"]', 'wall-of-flames');
  await sleep(300);
  await espaco('Cabeça').click();
  await sleep(300);
  await itemCard('Capuz Erudito').click();
  await sleep(300);
  await P.selectOption('#build-centro select[data-chave="headSkill"]', 'force-field');
  await P.selectOption('#build-centro select[data-chave="passivaHead"]', 'aggression');
  await sleep(300);
  await espaco('Armadura').click();
  await sleep(300);
  await itemCard('Jaqueta Mercenária').click();
  await sleep(300);
  await P.selectOption('#build-centro select[data-chave="chestSkill"]', 'bloodlust');
  await sleep(400);
  const detalhe = await P.textContent('#build-detalhe');
  check('tooltip bloodlust 30%/120/600 sem flat', /30%.*120.*600/.test(detalhe) && !/\+50 físico/.test(detalhe), detalhe.slice(0, 200));
  check('tooltip force-field custo 0 (sem 15)', /177.*9 m/.test(detalhe) && !/Custo 15/.test(detalhe), detalhe.slice(0, 200));
  check('tooltip wall 417 + fuga 0,5s (mob 1×)', /417/.test(detalhe) && /fuga 0,5 s/.test(detalhe), detalhe.slice(0, 200));
  // troca arma e salva (build+editor fora do lobby)
  // (arma já é fogo do passo acima; só salva)
  await P.click('#btn-build-salvar');
  await sleep(800);
  check('editor aplicou e fechou (retomou)', await P.locator('#modal-build.oculto').count() === 1);
  const buildSaved = await P.evaluate(() => JSON.parse(localStorage.getItem('prpg-build') || '{}').weapon);
  check('última build persistida sem divergir', buildSaved === 'fire', buildSaved);
  await P.screenshot({ path: path.join(OUT, 's6-3-pve-editor.png') });

  // ---- Seção 6 UI: caído/finish/Reawaken + exceções ----
  // PvP mata direto (sem caído) — finish em vivo dá erro visível
  const F1 = new H.Bot('UI-F1'), F2 = new H.Bot('UI-F2');
  const codeF = await H.createRoom(F1);
  await H.joinRoom(F2, codeF);
  const RC = new H.Bot('UI-RC');
  await H.joinRoom(RC, codeF, { build: { weapon: 'holy', weaponPassive: 'energetic', q: 'generous-heal', w: 'reawaken', e: 'desperate-prayer', chest: 'soldier-armor', chestActive: 'mend-wounds', chestPassive: 'toughness', chestPassive2: 'spirit-crush' } });
  F1.send({ type: 'ready', ready: true }); F2.send({ type: 'ready', ready: true }); RC.send({ type: 'ready', ready: true });
  await F1.waitFor(() => F1.last.state === 'playing', 10000);
  F1.send({ type: 'finish', target: F2.joined.id });
  await sleep(600);
  check('finish em vivo avisa (PvP mata direto)', F1.errors.some((e) => /caído|direto/i.test(e)), JSON.stringify(F1.errors.slice(-2)));
  // Reawaken sem aliado caído (FFA solo) avisa exceção
  RC.send({ type: 'skill', slot: 'W', skill: 'reawaken', target: RC.joined.id });
  await sleep(600);
  check('Reawaken sem caído/PvE avisa exceção', RC.errors.some((e) => /caído|aliado/i.test(e)), JSON.stringify(RC.errors.slice(-2)));
  // ajuda documenta exceções wave/PvE + teclas 4/5/6
  await P.click('#btn-ajuda-jogo');
  await sleep(300);
  const ajuda = await P.textContent('.ajuda-texto');
  check('ajuda documenta 4/5/6 + IDs + exceções', /4=HEAD/.test(ajuda) && /__monster__/.test(ajuda) && /Onda.*mata direto|PvE.*respawn 3 s/i.test(ajuda), ajuda.slice(0, 160));
  await P.click('#btn-ajuda-fechar');

  // ---- Hub lado-jogo (?hub=1) ----
  // Contrato: ?room= obrigatório (reserva do Hub) + mesmo htok do dono.
  const HTOK6 = 'H6e2';
  const hcode6 = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  const RH = new H.Bot('E2E-HubR');
  await RH.connect();
  RH.send({ type: 'join', nick: 'E2E-HubR', room: hcode6, htok: HTOK6, build: {} });
  await RH.waitFor(() => RH.joined, 8000);
  const ctxH = await chrom.newContext({ viewport: { width: 1280, height: 720 } });
  const Hp = await ctxH.newPage(); watch(Hp, 'hub');
  await Hp.goto(HTTP + `/?hub=1&room=${hcode6}&name=HubJog&create=0&htok=${HTOK6}`, { waitUntil: 'networkidle' });
  await Hp.waitForSelector('#tela-lobby:not(.oculto), #tela-jogo:not(.oculto)', { timeout: 12000 });
  const hubAv = await Hp.textContent('#hub-aviso');
  check('Hub auto-entrou (aviso visível)', /Modo Hub ativo/.test(hubAv), hubAv.slice(0, 100));

  // ---- FPS (rAF 5s, sem declarar meta) + erros ----
  const fps = await A.evaluate(() => new Promise((res) => {
    let n = 0; const t0 = performance.now();
    const loop = () => { n++; if (performance.now() - t0 < 5000) requestAnimationFrame(loop); else res(n / 5); };
    requestAnimationFrame(loop);
  }));
  console.log(ts(), 'FPS(rAF,5s,FFA UI+bot):', fps.toFixed(1));
  check('FPS medido e registrado', Number.isFinite(fps) && fps > 0, fps.toFixed(1) + ' fps');
  fs.writeFileSync(path.join(OUT, 's6-fps.json'), JSON.stringify({ fps_rAF_5s: +fps.toFixed(1), cena: 'FFA UI browser+bot WS', data: ts() }, null, 2));
  await A.screenshot({ path: path.join(OUT, 's6-4-final.png') });
  if (errors.length) { console.log(ts(), 'ERROS CONSOLE/PÁGINA:'); errors.slice(0, 20).forEach((e) => console.log('   ', e)); }
  check('console+pageerrors zerados', errors.length === 0, `${errors.length} erro(s)`);
  try { const lg = fs.readFileSync('.prettierrpg.log', 'utf8'); const srvErr = lg.split('\n').filter((l) => /error|Error|ERRO/i.test(l)).slice(-5); check('servidor sem erros', srvErr.length === 0, srvErr.join(' | ').slice(0, 200)); } catch { check('servidor sem erros (log ausente)', true); }

  B2.close(); RC.close(); F1.close(); F2.close();
  try { B.close(); } catch {}
  await chrom.close();
  console.log(ts(), `== S6-CLIENT-UI: PASS=${PASS} FAIL=${FAIL}`);
  process.exit(FAIL ? 1 : 0);
})().catch((e) => { console.error('S6 ERRO:', e); process.exit(2); });
