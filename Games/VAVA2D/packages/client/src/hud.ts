import { CARD_INFO, GRENADE, PISTOL, PLAYER, WEAPONS } from '@vava/shared';
import type { CardType, Snapshot } from '@vava/shared';

interface MenuHandlers {
  create: (name: string) => void;
  join: (code: string, name: string) => void;
  leave: () => void;
  reload: () => void;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemento #${id} não encontrado.`);
  return element as T;
}

// Símbolo próprio por carta (glifo de texto, sem CDN), estilo efeito de
// status: ícone + cor da carta, tooltip com título e descrição.
const CARD_META: Record<CardType, { symbol: string; color: string }> = {
  homing: { symbol: '◎', color: '#6fe3dc' },
  dashShot: { symbol: '»', color: '#f4a259' },
  weaponCycle: { symbol: '⇄', color: '#a78bfa' },
  deathGrenade: { symbol: '✸', color: '#e76f51' },
  powerupDuration: { symbol: '◷', color: '#74c69d' },
  ricochet: { symbol: '↩', color: '#5aa9e6' },
  slowKnockback: { symbol: '◉', color: '#f2d06b' },
  wallBounce: { symbol: '◧', color: '#4dd0c8' },
  chargedShot: { symbol: 'ϟ', color: '#ffd27d' },
  dashInvis: { symbol: '◌', color: '#ef7ba8' },
};

const MAX_CARDS = 3;

// Copy curta PT-BR do toast de power-up (revisão de texto sem mexer no visual).
const POWERUP_COPY: Record<string, { title: string; desc: string; color: string }> = {
  speed: { title: 'Velocidade!', desc: '+50% de velocidade', color: '#5aa9e6' },
  heal: { title: 'Vida cheia!', desc: 'Recuperou toda a vida', color: '#74c69d' },
  shield: { title: 'Escudo!', desc: 'Invencível por alguns segundos', color: '#4dd0c8' },
  damage: { title: 'Dano maior!', desc: '+50% de dano', color: '#e76f51' },
  cooldown: { title: 'Recarga turbo!', desc: 'Tiro sem parar', color: '#a78bfa' },
  grenade: { title: 'Granadas!', desc: 'Granada sempre pronta', color: '#f2d06b' },
  duel: { title: 'Duelo!', desc: 'Levado à arena', color: '#ef7ba8' },
  giant: { title: 'Gigante!', desc: 'Vida gigante por um tempo', color: '#f4a259' },
  lifesteal: { title: 'Roubo de vida!', desc: 'Cure-se ao acertar', color: '#ef6461' },
};

export class Hud {
  private readonly menuScreen = byId('menu-screen');
  private readonly hud = byId('hud');
  private readonly nameInput = byId<HTMLInputElement>('name-input');
  private readonly codeInput = byId<HTMLInputElement>('room-code-input');
  private readonly createButton = byId<HTMLButtonElement>('create-room');
  private readonly joinButton = byId<HTMLButtonElement>('join-room');
  private readonly menuError = byId('menu-error');
  private readonly roomCode = byId('hud-room-code');
  private readonly timer = byId('hud-timer');
  private readonly ping = byId('hud-ping');
  private readonly healthFill = byId('health-fill');
  private readonly healthValue = byId('health-value');
  private readonly dashFill = byId('dash-fill');
  private readonly buffs = byId('buffs');
  private readonly cards = byId('cards');
  private readonly grenadeFill = byId('grenade-fill');
  private readonly grenadeValue = byId('grenade-value');
  private readonly ammoPips = byId('ammo-pips');
  private readonly weaponName = byId('weapon-name');
  private readonly ammoValue = byId('ammo-value');
  private readonly ammoMax = byId('ammo-max');
  private readonly reloadRow = byId('reload-row');
  private readonly reloadFill = byId('reload-fill');
  private readonly reloadHint = byId('reload-hint');
  private readonly selfName = byId('self-name');
  private readonly selfColor = byId('self-color');
  private readonly leaderboardList = byId<HTMLOListElement>('leaderboard-list');
  private readonly killfeed = byId('killfeed');
  private readonly waitingBanner = byId('waiting-banner');
  private readonly waitingCount = byId('waiting-count');
  private readonly copyHint = byId('copy-hint');
  private readonly deathOverlay = byId('death-overlay');
  private readonly deathKiller = byId('death-killer');
  private readonly respawnCount = byId('respawn-count');
  private readonly matchEndOverlay = byId('match-end-overlay');
  private readonly matchWinner = byId('match-winner');
  private readonly finalScores = byId<HTMLOListElement>('final-scores');
  private readonly nextMatchCount = byId('next-match-count');
  private readonly connectionLost = byId('connection-lost');
  private readonly damageFlash = byId('damage-flash');
  private readonly duelBanner = byId('duel-banner');
  private readonly duelText = byId('duel-text');
  private readonly cardBanner = byId('card-banner');
  private readonly cardBannerText = byId('card-banner-text');
  private readonly powerupToast = byId('powerup-toast');
  private readonly powerupToastTitle = byId('powerup-toast-title');
  private readonly powerupToastDesc = byId('powerup-toast-desc');
  private powerupToastTimeout: number | null = null;
  private buffChips = new Map<string, { root: HTMLElement; time: HTMLElement; bar: HTMLElement }>();
  private lastCards = '';

  private currentRoomCode = '';
  private lastLeaderboard = '';
  private lastFinalScores = '';
  private lastAmmo = -1;
  private lastWeapon: string = 'pistol';
  private lastPing = -1;
  private lastKiller = 'Abatido';
  private damageTimeout: number | null = null;
  private feedEntries: HTMLElement[] = [];
  private readonly lanLinks = byId('lan-links');

  private hubUrl: string | null = null;
  private hubOverlay: HTMLElement | null = null;
  private hubOverlayMessage: HTMLElement | null = null;
  private hubReturnBound = false;

  private handlers: MenuHandlers | null = null;

  constructor() {
    this.ammoMax.textContent = String(PISTOL.magSize);
    this.buildPips(PISTOL.magSize);
    this.bindSelfControls();
    void this.loadLanLinks();
  }

  bindMenu(handlers: MenuHandlers): void {
    this.handlers = handlers;
    const savedName = localStorage.getItem('vava2d.name') ?? '';
    this.nameInput.value = savedName;

    this.nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.createRoom();
    });
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value
        .toUpperCase()
        .replace(/[^A-HJ-NP-Z2-9]/g, '')
        .slice(0, 4);
    });
    this.codeInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.joinRoom();
    });

    this.createButton.addEventListener('click', () => this.createRoom());
    this.joinButton.addEventListener('click', () => this.joinRoom());
    byId<HTMLButtonElement>('leave-room').addEventListener('click', handlers.leave);
    byId<HTMLButtonElement>('reload-page').addEventListener('click', handlers.reload);
  }

  prefillRoom(code: string | null): void {
    if (!code) return;
    const clean = code.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 4);
    if (clean.length > 0) {
      this.codeInput.value = clean;
      this.codeInput.focus();
    }
  }

  setMenuBusy(busy: boolean): void {
    this.createButton.disabled = busy;
    this.joinButton.disabled = busy;
    this.nameInput.disabled = busy;
    this.codeInput.disabled = busy;
    this.createButton.textContent = busy ? 'Conectando…' : 'Criar sala';
  }

  showMenuError(message: string): void {
    this.menuError.textContent = message;
    this.setMenuBusy(false);
  }

  clearMenuError(): void {
    this.menuError.textContent = '';
  }

  showGame(name: string, roomCode: string): void {
    this.hideHubStatus();
    this.currentRoomCode = roomCode;
    this.roomCode.textContent = roomCode;
    this.selfName.textContent = name;    this.menuScreen.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.connectionLost.classList.add('hidden');
    document.body.classList.add('in-game');
    document.title = `VAVA2D — sala ${roomCode}`;
    this.clearMenuError();
    this.setMenuBusy(false);
    this.resetFeed();
    this.hidePowerupToast();
    this.buffs.replaceChildren();
    this.buffChips.clear();
    this.cards.replaceChildren();
    this.lastCards = '';
    this.lastLeaderboard = '';
    this.lastFinalScores = '';
    this.lastAmmo = -1;
    this.lastWeapon = 'pistol';
    this.lastPing = -1;
    this.showDeath(false);
    this.matchEndOverlay.classList.add('hidden');
    this.waitingBanner.classList.add('hidden');
  }

  showMenu(): void {
    this.hud.classList.add('hidden');
    this.hidePowerupToast();
    this.menuScreen.classList.remove('hidden');
    this.connectionLost.classList.add('hidden');
    this.deathOverlay.classList.add('hidden');
    this.matchEndOverlay.classList.add('hidden');
    this.waitingBanner.classList.add('hidden');
    document.body.classList.remove('in-game');
    document.title = 'VAVA2D — arena top-down';
    this.codeInput.value = this.currentRoomCode;
    this.setMenuBusy(false);
    this.clearMenuError();
    this.nameInput.focus();
  }

  showConnectionLost(): void {
    this.connectionLost.classList.remove('hidden');
    document.body.classList.remove('in-game');
  }

  /** Modo Hub (?hub=1): esconde o menu (sem pedir apelido) e mostra status. */
  enterHubMode(hubUrl: string): void {
    this.hubUrl = hubUrl || null;
    this.menuScreen.classList.add('hidden');
    this.clearMenuError();
    this.setMenuBusy(false);
    document.title = 'VAVA2D — partida do Hub';
    this.showHubStatus('Conectando à partida…');
  }

  showHubStatus(message: string): void {
    const { overlay, messageEl } = this.ensureHubOverlay();
    messageEl.textContent = message;
    overlay.querySelector('.hub-return')?.remove();
    overlay.classList.remove('hidden');
  }

  showHubError(message: string): void {
    const { overlay, messageEl } = this.ensureHubOverlay();
    messageEl.textContent = message;
    this.attachHubReturn(overlay);
    overlay.classList.remove('hidden');
  }

  /** Caminho de volta ao Hub (fim de partida ou saída): sem menu/apelido. */
  showHubReturn(message = 'Volte à sala do Hub para continuar.'): void {
    const { overlay, messageEl } = this.ensureHubOverlay();
    messageEl.textContent = message;
    this.attachHubReturn(overlay);
    overlay.classList.remove('hidden');
  }

  hideHubStatus(): void {
    this.hubOverlay?.classList.add('hidden');
  }

  private ensureHubOverlay(): { overlay: HTMLElement; messageEl: HTMLElement } {
    if (this.hubOverlay && this.hubOverlayMessage) {
      return { overlay: this.hubOverlay, messageEl: this.hubOverlayMessage };
    }
    const overlay = document.createElement('div');
    overlay.id = 'hub-overlay';
    overlay.className = 'center-overlay';
    const panel = document.createElement('div');
    panel.className = 'panel';
    const eyebrow = document.createElement('p');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = 'MODO HUB';
    const title = document.createElement('h2');
    title.textContent = 'VAVA2D';
    const messageEl = document.createElement('p');
    messageEl.className = 'muted';
    panel.append(eyebrow, title, messageEl);
    overlay.append(panel);
    overlay.classList.add('hidden');
    document.getElementById('app')?.append(overlay);
    this.hubOverlay = overlay;
    this.hubOverlayMessage = messageEl;
    return { overlay, messageEl };
  }

  private attachHubReturn(overlay: HTMLElement): void {
    overlay.querySelector('.hub-return')?.remove();
    if (!this.hubUrl) return;
    const link = document.createElement('a');
    link.className = 'btn primary hub-return';
    link.href = this.hubUrl;
    link.target = '_top';
    link.rel = 'noopener';
    link.textContent = 'Voltar à sala';
    link.style.marginTop = '12px';
    overlay.querySelector('.panel')?.append(link);
  }

  private ensureMatchEndReturn(): void {
    if (!this.hubUrl || this.hubReturnBound) return;
    this.hubReturnBound = true;
    const link = document.createElement('a');
    link.className = 'btn primary';
    link.href = this.hubUrl;
    link.target = '_top';
    link.rel = 'noopener';
    link.textContent = 'Voltar à sala';
    link.style.marginTop = '12px';
    this.matchEndOverlay.querySelector('.panel')?.append(link);
  }

  update(snapshot: Snapshot, playerId: string): void {
    const self = snapshot.players.find((player) => player.id === playerId);
    if (self) {
      this.selfName.textContent = self.name;
      this.selfColor.style.background = self.color;
      this.selfColor.style.color = self.color;
    }

    const you = snapshot.you;
    const healthPercent = Math.max(0, Math.min(100, you.health));
    this.healthFill.style.width = `${healthPercent}%`;
    this.healthFill.style.background =
      healthPercent > 55
        ? 'linear-gradient(90deg, #69b95f, #9ade86)'
        : healthPercent > 28
          ? 'linear-gradient(90deg, #d6a24b, #f0c56b)'
          : 'linear-gradient(90deg, #c54b43, #ef7c6f)';
    this.healthValue.textContent = String(Math.round(you.health));

    const dashReady = Math.max(
      0,
      Math.min(1, 1 - you.dashCooldown / PLAYER.dashCooldown),
    );
    this.dashFill.style.width = `${dashReady * 100}%`;
    this.dashFill.classList.toggle('cooling', dashReady < 0.999);

    const grenadeReady = Math.max(
      0,
      Math.min(1, 1 - you.grenadeCooldown / GRENADE.cooldown),
    );
    this.grenadeFill.style.width = `${grenadeReady * 100}%`;
    this.grenadeFill.classList.toggle('cooling', grenadeReady < 0.999);
    this.grenadeValue.textContent =
      you.grenadeCooldown > 0 ? `${Math.ceil(you.grenadeCooldown)}s` : 'PRONTO';
    this.grenadeValue.classList.toggle('ready', you.grenadeCooldown <= 0);

    if (you.weapon !== this.lastWeapon) {
      this.lastWeapon = you.weapon;
      const weapon = (WEAPONS as any)[you.weapon];
      const magSize = weapon?.magSize ?? PISTOL.magSize;
      this.ammoMax.textContent = String(magSize);
      this.buildPips(magSize);
      this.weaponName.textContent = weapon?.name ?? you.weapon;
      this.lastAmmo = -1;
    }

    if (you.ammo !== this.lastAmmo) {
      this.lastAmmo = you.ammo;
      this.ammoValue.textContent = String(you.ammo);
      this.ammoValue.classList.toggle('low', you.ammo <= 3);
      this.updatePips(you.ammo);
    }

    const reloading = you.reloading > 0;
    this.reloadRow.classList.toggle('hidden', !reloading);
    if (reloading) {
      const progress = Math.max(0, Math.min(1, 1 - you.reloading / PISTOL.reloadSeconds));
      this.reloadFill.style.width = `${progress * 100}%`;
    }
    this.reloadHint.classList.toggle(
      'hidden',
      reloading || you.ammo >= PISTOL.magSize || !you.alive,
    );

    this.updateTimer(snapshot);
    this.updateLeaderboard(snapshot, playerId);
    this.updateWaiting(snapshot);
    this.updateCards(snapshot);
    this.updateCardSlots(snapshot.you.cards ?? []);
    this.updateDeath(snapshot, you.alive);
    this.updateMatchEnd(snapshot);
    this.updateBuffs(snapshot.you);
  }

  private formatRunTime(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  private bossBar: HTMLElement | null = null;
  private bossFill: HTMLElement | null = null;
  private bossLabelEl: HTMLElement | null = null;
  private timerPulseTimeout: number | null = null;

  /** Pulso neon no relógio ao abrir/limpar onda (só apresentação). */
  pulseTimer(kind: 'wave-in' | 'wave-clear'): void {
    this.timer.classList.remove('wave-in', 'wave-clear');
    void this.timer.offsetWidth;
    this.timer.classList.add(kind);
    if (this.timerPulseTimeout !== null) window.clearTimeout(this.timerPulseTimeout);
    this.timerPulseTimeout = window.setTimeout(() => {
      this.timer.classList.remove('wave-in', 'wave-clear');
      this.timerPulseTimeout = null;
    }, 1400);
  }

  private updateBossBar(boss: { hp: number; max: number; wave: number } | null): void {
    if (!boss) {
      this.bossBar?.classList.add('hidden');
      return;
    }
    if (!this.bossBar) {
      const bar = document.createElement('div');
      bar.id = 'boss-bar';
      bar.className = 'boss-bar';
      const label = document.createElement('span');
      label.className = 'boss-label';
      label.textContent = 'COLOSSO';
      this.bossLabelEl = label;
      const track = document.createElement('div');
      track.className = 'bar boss-track';
      const fill = document.createElement('div');
      fill.id = 'boss-fill';
      track.append(fill);
      bar.append(label, track);
      document.getElementById('hud')?.append(bar);
      this.bossBar = bar;
      this.bossFill = fill;
    }
    this.bossBar.classList.remove('hidden');
    if (this.bossLabelEl) this.bossLabelEl.textContent = `COLOSSO · ONDA ${boss.wave}`;
    if (this.bossFill) {
      const pct = boss.max > 0 ? Math.max(0, Math.min(100, (boss.hp / boss.max) * 100)) : 0;
      this.bossFill.style.width = `${pct}%`;
    }
  }

  setPing(latency: number): void {
    const rounded = Math.round(latency);
    if (rounded === this.lastPing) return;
    this.lastPing = rounded;
    this.ping.textContent = String(rounded);
  }

  setDeathKiller(name: string): void {
    this.lastKiller = name;
    this.deathKiller.textContent = name;
  }

  showDuel(text: string): void {
    this.duelText.textContent = text;
    this.duelBanner.classList.remove('hidden');
  }

  hideDuel(): void {
    this.duelBanner.classList.add('hidden');
  }

  /** Toast de power-up: "pegou X — efeito Y". Some sozinho. */
  showPowerupToast(type: string): void {
    const copy = POWERUP_COPY[type] ?? {
      title: 'Power-up!',
      desc: 'Efeito ativado',
      color: '#ffffff',
    };
    this.powerupToastTitle.textContent = copy.title;
    this.powerupToastDesc.textContent = copy.desc;
    this.powerupToast.style.setProperty('--toast', copy.color);
    this.powerupToast.classList.remove('hidden');
    // Reinicia a animação mesmo com coletas em sequência.
    this.powerupToast.classList.remove('pop');
    void this.powerupToast.offsetWidth;
    this.powerupToast.classList.add('pop');
    if (this.powerupToastTimeout !== null) window.clearTimeout(this.powerupToastTimeout);
    this.powerupToastTimeout = window.setTimeout(() => {
      this.powerupToast.classList.add('hidden');
      this.powerupToastTimeout = null;
    }, 2600);
  }

  private hidePowerupToast(): void {
    if (this.powerupToastTimeout !== null) {
      window.clearTimeout(this.powerupToastTimeout);
      this.powerupToastTimeout = null;
    }
    this.powerupToast.classList.add('hidden');
  }

  addKill(
    killerName: string,
    victimName: string,
    selfKiller: boolean,
    selfVictim: boolean,
  ): void {
    const entry = document.createElement('div');
    entry.className = `feed-entry${selfKiller || selfVictim ? ' self' : ''}`;

    const killer = document.createElement('b');
    killer.textContent = killerName;
    const victim = document.createElement('b');
    victim.textContent = victimName;

    entry.append(killer, document.createTextNode(' eliminou '), victim);
    this.pushFeed(entry);
  }

  addSystem(text: string): void {
    const entry = document.createElement('div');
    entry.className = 'feed-entry system';
    entry.textContent = text;
    this.pushFeed(entry);
  }

  resetFeed(): void {
    this.killfeed.replaceChildren();
    this.feedEntries = [];
    this.lastKiller = 'Abatido';
    this.deathKiller.textContent = 'Abatido';
  }

  flashDamage(): void {
    this.damageFlash.classList.add('active');
    if (this.damageTimeout !== null) window.clearTimeout(this.damageTimeout);
    this.damageTimeout = window.setTimeout(() => {
      this.damageFlash.classList.remove('active');
      this.damageTimeout = null;
    }, 120);
  }

  private createRoom(): void {
    if (!this.handlers) return;
    const name = this.resolvedName();
    localStorage.setItem('vava2d.name', name);
    this.clearMenuError();
    this.setMenuBusy(true);
    this.handlers.create(name);
  }

  private joinRoom(): void {
    if (!this.handlers) return;
    const code = this.codeInput.value.trim().toUpperCase();
    if (code.length !== 4) {
      this.showMenuError('Digite o código de 4 letras da sala.');
      return;
    }
    const name = this.resolvedName();
    localStorage.setItem('vava2d.name', name);
    this.clearMenuError();
    this.setMenuBusy(true);
    this.handlers.join(code, name);
  }

  private resolvedName(): string {
    const value = this.nameInput.value.trim().slice(0, 16);
    return value.length > 0 ? value : 'Jogador';
  }

  private bindSelfControls(): void {
    byId<HTMLButtonElement>('copy-link').addEventListener('click', () => {
      const link = `${window.location.origin}${window.location.pathname}?sala=${this.currentRoomCode}`;
      const done = (): void => {
        this.copyHint.textContent = 'Link copiado!';
        window.setTimeout(() => {
          this.copyHint.textContent = '';
        }, 2200);
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(link).then(done).catch(() => {
          this.copyHint.textContent = 'Copie a URL da página.';
        });
      } else {
        this.copyHint.textContent = 'Copie a URL da página.';
      }
    });
  }

  private buildPips(count: number): void {
    this.ammoPips.replaceChildren();
    for (let i = 0; i < count; i += 1) {
      const pip = document.createElement('span');
      pip.className = 'pip';
      this.ammoPips.append(pip);
    }
  }

  private updatePips(ammo: number): void {
    const pips = this.ammoPips.children;
    for (let i = 0; i < pips.length; i += 1) {
      pips[i]?.classList.toggle('empty', i >= ammo);
    }
  }

  private updateTimer(snapshot: Snapshot): void {
    // Horda: topo mostra ONDA N + restantes + reservas + tempo; chefe na barra própria.
    if (snapshot.mode === 'horde' && snapshot.horde) {
      const horde = snapshot.horde;
      const run = this.formatRunTime(horde.runTime ?? snapshot.timeLeft);
      const boss = (snapshot.zombies ?? []).find((z) => z.kind === 'colossus' && z.health > 0);
      this.timer.textContent = `ONDA ${horde.wave} · ${horde.remaining} ZUMBIS · ${horde.reserves} RES · ${run}`;
      this.timer.classList.remove('urgent');
      this.timer.classList.add('horde');
      this.updateBossBar(boss ? { hp: boss.health, max: boss.maxHealth ?? boss.health, wave: horde.wave } : null);
      return;
    }
    this.timer.classList.remove('horde');
    this.updateBossBar(null);
    if (snapshot.phase === 'ended') {
      this.timer.textContent = 'FIM';
      this.timer.classList.remove('urgent');
      return;
    }
    if (snapshot.phase === 'waiting') {
      this.timer.textContent = '--:--';
      this.timer.classList.remove('urgent');
      return;
    }
    const total = Math.max(0, Math.ceil(snapshot.timeLeft));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    this.timer.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    this.timer.classList.toggle('urgent', total <= 30);
  }

  private updateLeaderboard(snapshot: Snapshot, playerId: string): void {
    const sorted = [...snapshot.players].sort(
      (a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name),
    );
    const signature = sorted
      .map((player) => `${player.id}:${player.kills}:${player.deaths}:${player.name}`)
      .join('|');
    if (signature === this.lastLeaderboard) return;
    this.lastLeaderboard = signature;

    this.leaderboardList.replaceChildren();
    sorted.forEach((player, index) => {
      const item = document.createElement('li');
      if (player.id === playerId) item.classList.add('self');

      const rank = document.createElement('span');
      rank.className = 'rank';
      rank.textContent = String(index + 1);

      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = player.color;

      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = player.name;

      const kills = document.createElement('span');
      kills.className = 'kills';
      kills.textContent = String(player.kills);

      item.append(rank, dot, name, kills);
      this.leaderboardList.append(item);
    });
  }

  private updateWaiting(snapshot: Snapshot): void {
    const waiting = snapshot.phase === 'waiting';
    this.waitingBanner.classList.toggle('hidden', !waiting);
    if (waiting) {
      this.waitingCount.textContent = `${snapshot.players.length}/8`;
    }
  }

  private updateCards(snapshot: Snapshot): void {
    const selecting = snapshot.phase === 'cardSelection';
    this.cardBanner.classList.toggle('hidden', !selecting);
    const progress = snapshot.cardProgress;
    if (selecting && progress) {
      this.cardBannerText.textContent =
        `Escolhendo cartas ${progress.chose}/${progress.total} · ${progress.remaining}s`;
    }
  }

  /** Slots das cartas atuais (até 3), abaixo dos buffs; vazio apagado. */
  private updateCardSlots(cards: CardType[]): void {
    const signature = cards.join(',');
    if (signature === this.lastCards) return;
    this.lastCards = signature;

    this.cards.replaceChildren();
    for (let i = 0; i < MAX_CARDS; i += 1) {
      const card = cards[i];
      const slot = document.createElement('div');
      slot.className = 'card-slot';
      if (!card) {
        slot.classList.add('empty');
        const dash = document.createElement('span');
        dash.textContent = '·';
        slot.append(dash);
        this.cards.append(slot);
        continue;
      }
      const meta = CARD_META[card];
      const info = CARD_INFO[card];
      slot.style.setProperty('--card', meta.color);
      slot.title = `${info.title} — ${info.description}`;
      const symbol = document.createElement('span');
      symbol.className = 'card-symbol';
      symbol.textContent = meta.symbol;
      slot.append(symbol);
      this.cards.append(slot);
    }
  }

  private updateDeath(snapshot: Snapshot, alive: boolean): void {
    const show = !alive && snapshot.phase !== 'ended';
    this.showDeath(show);
    if (!show) return;
    // Horda sem reserva: caído aguarda o fim da onda (sem countdown).
    if (snapshot.mode === 'horde' && snapshot.horde && snapshot.you.respawnIn <= 0) {
      this.deathKiller.textContent = 'Aguardando o fim da onda';
      this.respawnCount.textContent = `ONDA ${snapshot.horde.wave} · ${snapshot.horde.reserves} RES`;
      return;
    }
    this.respawnCount.textContent = Math.max(0, snapshot.you.respawnIn)
      .toFixed(1)
      .replace('.', ',');
  }

  private showDeath(show: boolean): void {
    this.deathOverlay.classList.toggle('hidden', !show);
    if (show) this.deathKiller.textContent = this.lastKiller;
  }

  private updateMatchEnd(snapshot: Snapshot): void {
    const ended = snapshot.phase === 'ended';
    this.matchEndOverlay.classList.toggle('hidden', !ended);
    if (!ended) return;
    this.ensureMatchEndReturn();

    this.nextMatchCount.textContent = String(Math.max(0, Math.ceil(snapshot.timeLeft)));
    // Horda: resultado 8s com onda/tempo/abates/MVP (sem recorde).
    if (snapshot.mode === 'horde' && snapshot.horde) {
      const sortedMvp = [...snapshot.players].sort(
        (a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name),
      );
      const mvp = sortedMvp[0];
      const run = this.formatRunTime(snapshot.horde.runTime ?? 0);
      const mvpTxt = mvp ? ` · MVP ${mvp.name} (${mvp.kills} abates)` : '';
      this.matchWinner.textContent =
        snapshot.horde.result === 'abandoned'
          ? `Partida encerrada (grupo saiu) · Onda ${snapshot.horde.wave} · ${run}${mvpTxt}`
          : `Onda ${snapshot.horde.wave} — a horda venceu · ${run}${mvpTxt}`;
    } else {
      const winner = snapshot.winnerId
        ? snapshot.players.find((player) => player.id === snapshot.winnerId)
        : null;
      this.matchWinner.textContent = winner ? `${winner.name} venceu` : 'Empate';
    }

    const sorted = [...snapshot.players].sort(
      (a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name),
    );
    const signature = sorted
      .map((player) => `${player.id}:${player.kills}:${player.deaths}`)
      .join('|');
    if (signature === this.lastFinalScores) return;
    this.lastFinalScores = signature;

    this.finalScores.replaceChildren();
    sorted.forEach((player, index) => {
      const item = document.createElement('li');
      if (player.id === snapshot.winnerId) item.classList.add('winner');

      const rank = document.createElement('span');
      rank.className = 'rank';
      rank.textContent = `${index + 1}º`;

      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = player.color;

      const name = document.createElement('span');
      name.textContent = player.name;

      const score = document.createElement('span');
      score.className = 'score';
      score.textContent = `${player.kills} abates`;

      item.append(rank, dot, name, score);
      this.finalScores.append(item);
    });
  }

  private async loadLanLinks(): Promise<void> {
    try {
      const response = await fetch('/lan');
      if (!response.ok) throw new Error('falha');
      const data = (await response.json()) as { addresses?: string[] };
      const addresses = data.addresses ?? [];
      if (addresses.length === 0) {
        this.lanLinks.textContent = 'Nenhum IP de rede detectado.';
        return;
      }
      const port = window.location.port;
      const links = addresses.map((ip) => {
        const anchor = document.createElement('a');
        anchor.href = `${window.location.protocol}//${ip}${port ? `:${port}` : ''}${window.location.pathname}`;
        anchor.textContent = anchor.href;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        return anchor;
      });
      this.lanLinks.replaceChildren();
      for (const link of links) {
        const line = document.createElement('div');
        line.append(link);
        this.lanLinks.append(line);
      }
    } catch {
      this.lanLinks.textContent = 'Não foi possível obter o IP da rede.';
    }
  }

  private updateBuffs(you: Snapshot['you']): void {
    const mult = you.cards.includes('powerupDuration') ? 1.7 : 1;
    const buffs: Array<{ name: string; remaining: number; max: number; color: string }> = [];
    if (you.speedBoost > 0) buffs.push({ name: 'Vel', remaining: you.speedBoost, max: 5 * mult, color: '#5aa9e6' });
    if (you.invincible > 0) buffs.push({ name: 'Escudo', remaining: you.invincible, max: 8 * mult, color: '#4dd0c8' });
    if (you.damageBoost > 0) buffs.push({ name: 'Dano', remaining: you.damageBoost, max: 10 * mult, color: '#e76f51' });
    // Recarga turbo dá CD rápido + munição infinita juntos: um chip só.
    const turbo = Math.max(you.cooldownBoost, you.infiniteAmmo);
    if (turbo > 0) buffs.push({ name: 'Turbo', remaining: turbo, max: 10 * mult, color: '#a78bfa' });
    if (you.grenadeBoost > 0) buffs.push({ name: 'Granada', remaining: you.grenadeBoost, max: 5 * mult, color: '#f2d06b' });
    if (you.giant > 0) buffs.push({ name: 'Gigante', remaining: you.giant, max: 15 * mult, color: '#f4a259' });
    if (you.lifesteal > 0) buffs.push({ name: 'Suga-vida', remaining: you.lifesteal, max: 15 * mult, color: '#ef6461' });
    if (you.duel > 0) buffs.push({ name: 'Duelo', remaining: you.duel, max: 20, color: '#ef7ba8' });

    const seen = new Set<string>();
    for (const buff of buffs) {
      seen.add(buff.name);
      let chip = this.buffChips.get(buff.name);
      if (!chip) {
        const root = document.createElement('div');
        root.className = 'buff-chip';
        root.style.setProperty('--buff', buff.color);
        const dot = document.createElement('span');
        dot.className = 'buff-dot';
        const name = document.createElement('span');
        name.className = 'buff-name';
        name.textContent = buff.name;
        const time = document.createElement('span');
        time.className = 'buff-time';
        const track = document.createElement('div');
        track.className = 'buff-track';
        const bar = document.createElement('div');
        bar.className = 'buff-bar';
        track.append(bar);
        root.append(dot, name, time, track);
        this.buffs.append(root);
        chip = { root, time, bar };
        this.buffChips.set(buff.name, chip);
      }
      chip.time.textContent = `${Math.ceil(buff.remaining)}s`;
      chip.bar.style.width = `${Math.max(0, Math.min(100, (buff.remaining / buff.max) * 100))}%`;
    }
    for (const [name, chip] of this.buffChips) {
      if (!seen.has(name)) {
        chip.root.remove();
        this.buffChips.delete(name);
      }
    }
    this.buffs.classList.toggle('hidden', buffs.length === 0);
  }

  private pushFeed(entry: HTMLElement): void {
    this.feedEntries.push(entry);
    this.killfeed.append(entry);
    while (this.feedEntries.length > 5) {
      const oldest = this.feedEntries.shift();
      oldest?.remove();
    }
    window.setTimeout(() => {
      entry.remove();
      this.feedEntries = this.feedEntries.filter((item) => item !== entry);
    }, 6000);
  }
}
