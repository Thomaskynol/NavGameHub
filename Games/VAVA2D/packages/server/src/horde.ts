// Horda Fase 4 — anti-stall com tolerância (cuspidor segurando posição não
// teleporta; chefe em investida nunca chega ao checkStall), diretor O1-O6,
// Colosso O5/O10/O15 (HP ~2500 escala onda+jogadores, invoca
// Errante/Corredor com cap, investe telegrafado, morte limpa adds).
// Curva HP/vel/dano por onda + escala de jogadores no HP.
import {
  ARENA,
  HORDE,
  pointBlockedByObstacle,
  segmentCircleHit,
  spawnsFor,
} from '@vava/shared';
import type { MapId, Obstacle, ZombieKind } from '@vava/shared';

export interface Zombie {
  id: number;
  kind: ZombieKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  attackInterval: number;
  attackCd: number;
  radius: number;
  stuckT: number;
  lastX: number;
  lastY: number;
  // Cuspidor: recarga do cuspe.
  rangedCd: number;
  // Colosso: invocação e investida telegrafada.
  summonCd: number;
  chargeCd: number;
  chargeState: 'idle' | 'windup' | 'dash';
  chargeT: number;
  chargeDx: number;
  chargeDy: number;
}

export interface ZombieWarning {
  id: number;
  kind: ZombieKind;
  x: number;
  y: number;
  t: number;
}

export interface ZombieTarget {
  x: number;
  y: number;
  alive: boolean;
}

export interface ZombieAttack {
  targetIndex: number;
  damage: number;
  x: number;
  y: number;
  zombieId: number;
}

export interface Acid {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  damage: number;
}

export interface AcidHit {
  targetIndex: number;
  damage: number;
  x: number;
  y: number;
}

const BASE: Record<ZombieKind, { hp: number; speed: number; damage: number; interval: number; radius: number }> = {
  shambler: { hp: 80, speed: 70, damage: 12, interval: 1.0, radius: HORDE.zombieRadius },
  runner: { hp: 50, speed: 150, damage: 8, interval: 0.8, radius: HORDE.zombieRadius },
  brute: { hp: 450, speed: 55, damage: 30, interval: 1.5, radius: HORDE.bruteRadius },
  spitter: { hp: 70, speed: 60, damage: 10, interval: 2.5, radius: HORDE.zombieRadius },
  colossus: { hp: HORDE.bossBaseHp, speed: 50, damage: 40, interval: 1.2, radius: HORDE.bossRadius },
};

/** Raio de colisão/acerto por tipo (balas usam o mesmo). */
export function radiusFor(kind: ZombieKind): number {
  return BASE[kind].radius;
}

/** Chefe a cada 5 ondas (5, 10, 15...). */
export function isBossWave(wave: number): boolean {
  return wave >= HORDE.bossEvery && wave % HORDE.bossEvery === 0;
}

/** Reservas iniciais: 2 + ceil(n/2), máx. 6. */
export function initialReserves(playerCount: number): number {
  return Math.min(HORDE.maxReserves, 2 + Math.ceil(playerCount / 2));
}

/** Orçamento base × escala (1 + 0,15×(n-2)). */
export function budgetForWave(wave: number, playerCount: number): number {
  const base = HORDE.baseBudget + HORDE.budgetPerWave * (wave - 1);
  return Math.round(base * (1 + HORDE.playerScale * (playerCount - 2)));
}

/**
 * Composição por onda (desbloqueio progressivo):
 * O1 só Errante; O2+ ~30% Corredores; O4+ ~15% Brutamontes;
 * O6+ ~10% Cuspidores. O chefe entra à parte (startWave).
 */
export function compositionForWave(wave: number, budget: number): ZombieKind[] {
  if (wave < 2) {
    return Array.from({ length: budget }, () => 'shambler' as ZombieKind);
  }
  let remaining = budget;
  let spitters = 0;
  let brutes = 0;
  if (wave >= HORDE.spitterWave) {
    spitters = Math.floor(budget * 0.1);
    remaining -= spitters;
  }
  if (wave >= HORDE.bruteWave) {
    brutes = Math.floor(remaining * 0.15);
    remaining -= brutes;
  }
  const runners = Math.floor(remaining * 0.3);
  const shamblers = remaining - runners;
  const kinds: ZombieKind[] = [];
  for (let i = 0; i < shamblers; i += 1) kinds.push('shambler');
  for (let i = 0; i < runners; i += 1) kinds.push('runner');
  for (let i = 0; i < brutes; i += 1) kinds.push('brute');
  for (let i = 0; i < spitters; i += 1) kinds.push('spitter');
  // Embaralha sem viés de posição (spawn distribuído, não em bloco).
  for (let i = kinds.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = kinds[i]!;
    kinds[i] = kinds[j]!;
    kinds[j] = a;
  }
  return kinds;
}

/** Limite de ativos (avisos + vivos): ~30-70 conforme onda e jogadores. */
export function activeCapFor(wave: number, playerCount: number): number {
  const cap = HORDE.activeMin + (wave - 1) * 2 + (playerCount - 2) * 2;
  return Math.min(HORDE.activeMax, Math.max(HORDE.activeMin, cap));
}

const CELL = 96;

// Anti-stall: janela sem progresso (s) e progresso mínimo (px) p/ não teleportar.
const STUCK_SECONDS = 3;
const STUCK_MIN_PROGRESS = 10;

export class HordeDirector {
  readonly zombies: Zombie[] = [];
  readonly warnings: ZombieWarning[] = [];
  readonly acids: Acid[] = [];
  private queue: ZombieKind[] = [];
  private nextId = 1;
  private nextAcidId = 1;
  private spawnT = 0;
  private wave = 0;
  private playerCount = 0;

  // Flow-field: grid recalculada quando os vivos mudam de célula ou a cada ~0.5s.
  private cols = 0;
  private rows = 0;
  private blocked: boolean[] = [];
  private dist: number[] = [];
  private fieldKey = '';
  private fieldT = 0;
  private gridReady = false;

  constructor(private readonly mapId: MapId) {}

  startWave(wave: number, playerCount: number): void {
    this.wave = wave;
    this.playerCount = playerCount;
    this.queue = compositionForWave(wave, budgetForWave(wave, playerCount));
    // Chefe + mix: 1 Colosso na frente da fila (spawn telegrafado normal).
    if (isBossWave(wave)) this.queue.unshift('colossus');
    this.zombies.length = 0;
    this.warnings.length = 0;
    this.acids.length = 0;
    this.spawnT = 0;
    this.gridReady = false;
    this.fieldKey = '';
    this.fieldT = 0;
  }

  get queued(): number {
    return this.queue.length;
  }

  remaining(): number {
    return this.queue.length + this.warnings.length + this.zombies.length;
  }

  isClear(): boolean {
    return this.remaining() === 0;
  }

  bossAlive(): boolean {
    return this.zombies.some((z) => z.kind === 'colossus');
  }

  /** Morte do Colosso limpa os adds: fila + avisos + zumbis restantes + ácidos. */
  bossDownCleanup(): void {
    this.queue.length = 0;
    this.warnings.length = 0;
    this.zombies.length = 0;
    this.acids.length = 0;
  }

  /** Dano de jogador (bala/granada/chama); retorna se matou. */
  damageZombie(id: number, damage: number): { died: boolean; x: number; y: number; kind: ZombieKind } | null {
    const index = this.zombies.findIndex((z) => z.id === id);
    if (index < 0) return null;
    const zombie = this.zombies[index]!;
    zombie.hp -= damage;
    if (zombie.hp > 0) return { died: false, x: zombie.x, y: zombie.y, kind: zombie.kind };
    this.zombies.splice(index, 1);
    return { died: true, x: zombie.x, y: zombie.y, kind: zombie.kind };
  }

  update(
    dt: number,
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
  ): { attacks: ZombieAttack[]; warned: ZombieWarning[]; acidHits: AcidHit[] } {
    const warned: ZombieWarning[] = [];
    // Telegrafo: contagem regressiva vira zumbi vivo no mesmo ponto.
    for (let i = this.warnings.length - 1; i >= 0; i -= 1) {
      const warning = this.warnings[i]!;
      warning.t -= dt;
      if (warning.t <= 0) {
        this.warnings.splice(i, 1);
        this.zombies.push(this.makeZombie(warning.kind, warning.x, warning.y, warning.id));
      }
    }
    // Spawn distribuído, respeitando o cap de ativos (vivos + avisos).
    const cap = activeCapFor(this.wave, this.playerCount);
    this.spawnT += dt;
    while (
      this.queue.length > 0 &&
      this.zombies.length + this.warnings.length < cap &&
      this.spawnT >= HORDE.spawnInterval
    ) {
      this.spawnT -= HORDE.spawnInterval;
      const kind = this.queue.shift()!;
      const point = this.pickSpawn(targets, obstacles);
      const warning: ZombieWarning = {
        id: this.nextId++,
        kind,
        x: point.x,
        y: point.y,
        t: HORDE.telegraphSeconds,
      };
      this.warnings.push(warning);
      warned.push(warning);
    }

    this.recalcField(targets, obstacles, dt);

    const attacks: ZombieAttack[] = [];
    const acidHits: AcidHit[] = [];
    for (const zombie of this.zombies) {
      const target = this.nearestAlive(zombie, targets);
      if (!target) continue;
      const dx = target.pos.x - zombie.x;
      const dy = target.pos.y - zombie.y;
      const dist = Math.hypot(dx, dy);
      const range = zombie.kind === 'colossus' ? HORDE.bossAttackRange : HORDE.attackRange;
      if (zombie.kind === 'colossus') {
        this.updateBoss(zombie, target.pos, targets, obstacles, dt, warned, attacks);
        continue;
      }
      if (zombie.kind === 'spitter') {
        // Para a ~350px e cospe ácido; corpo a corpo só se colar.
        if (dist <= range) {
          zombie.attackCd -= dt;
          if (zombie.attackCd <= 0) {
            zombie.attackCd = zombie.attackInterval;
            attacks.push({
              targetIndex: target.index,
              damage: zombie.damage,
              x: zombie.x,
              y: zombie.y,
              zombieId: zombie.id,
            });
          }
        } else if (dist <= HORDE.spitRange) {
          zombie.rangedCd -= dt;
          zombie.attackCd = Math.min(zombie.attackCd, 0.2);
          if (zombie.rangedCd <= 0) {
            zombie.rangedCd = HORDE.spitInterval;
            this.spitAcid(zombie, target.pos, obstacles);
          }
        } else {
          zombie.rangedCd = Math.min(zombie.rangedCd, 0.5);
          zombie.attackCd = Math.min(zombie.attackCd, 0.2);
          this.stepToward(zombie, targets, obstacles, dt);
        }
        this.checkStall(zombie, target.pos, targets, obstacles, dt);
        continue;
      }
      if (dist <= range) {
        zombie.attackCd -= dt;
        if (zombie.attackCd <= 0) {
          zombie.attackCd = zombie.attackInterval;
          attacks.push({
            targetIndex: target.index,
            damage: zombie.damage,
            x: zombie.x,
            y: zombie.y,
            zombieId: zombie.id,
          });
        }
      } else {
        zombie.attackCd = Math.min(zombie.attackCd, 0.2);
        this.stepToward(zombie, targets, obstacles, dt);
      }
      this.checkStall(zombie, target.pos, targets, obstacles, dt);
    }
    this.updateAcids(dt, targets, obstacles, acidHits);
    return { attacks, warned, acidHits };
  }

  private makeZombie(kind: ZombieKind, x: number, y: number, id: number): Zombie {
    const base = BASE[kind];
    const hpMult = 1 + HORDE.hpPerWave * (this.wave - 1);
    const playerMult = 1 + HORDE.playerScale * (this.playerCount - 2);
    const speedMult = Math.min(HORDE.speedCap, 1 + HORDE.speedPerWave * (this.wave - 1));
    const damageMult = Math.min(HORDE.damageCap, 1 + HORDE.damagePerWave * (this.wave - 1));
    const hp = Math.round(base.hp * hpMult * playerMult);
    return {
      id,
      kind,
      x,
      y,
      hp,
      maxHp: hp,
      speed: base.speed * speedMult,
      damage: Math.round(base.damage * damageMult),
      attackInterval: base.interval,
      attackCd: 0,
      radius: base.radius,
      stuckT: 0,
      lastX: x,
      lastY: y,
      rangedCd: HORDE.spitInterval,
      summonCd: HORDE.bossSummonInterval,
      chargeCd: HORDE.bossChargeInterval,
      chargeState: 'idle',
      chargeT: 0,
      chargeDx: 0,
      chargeDy: 0,
    };
  }

  /** Cuspidor: projétil de ácido em linha reta (~300px/s, dano~10, respeita parede). */
  private spitAcid(zombie: Zombie, target: ZombieTarget, obstacles: readonly Obstacle[]): void {
    const dx = target.x - zombie.x;
    const dy = target.y - zombie.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    // Parede entre cuspidor e alvo blinda o cuspe (como a granada).
    if (this.segmentBlocked(zombie.x, zombie.y, target.x, target.y, obstacles)) return;
    const damageMult = Math.min(HORDE.damageCap, 1 + HORDE.damagePerWave * (this.wave - 1));
    const damage = Math.round(HORDE.spitDamage * damageMult);
    this.acids.push({
      id: this.nextAcidId++,
      x: zombie.x,
      y: zombie.y,
      vx: (dx / len) * HORDE.spitSpeed,
      vy: (dy / len) * HORDE.spitSpeed,
      life: HORDE.acidLifetime,
      damage,
    });
  }

  /** Colosso: corpo a corpo + invoca Errante/Corredor + investe telegrafado. */
  private updateBoss(
    zombie: Zombie,
    target: ZombieTarget,
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
    dt: number,
    warned: ZombieWarning[],
    attacks: ZombieAttack[],
  ): void {
    // Investida telegrafada: windup parado (1s) → dash rápido (0.6s).
    if (zombie.chargeState !== 'idle') {
      zombie.chargeT -= dt;
      if (zombie.chargeState === 'windup') {
        if (zombie.chargeT <= 0) {
          zombie.chargeState = 'dash';
          zombie.chargeT = HORDE.bossChargeTime;
        }
      } else {
        zombie.x += zombie.chargeDx * HORDE.bossChargeSpeed * dt;
        zombie.y += zombie.chargeDy * HORDE.bossChargeSpeed * dt;
        this.resolve(zombie, obstacles);
        if (zombie.chargeT <= 0) {
          zombie.chargeState = 'idle';
          zombie.chargeCd = HORDE.bossChargeInterval;
        }
      }
      // Durante a investida o contato ainda fere (raio do chefe).
      const dist = Math.hypot(target.x - zombie.x, target.y - zombie.y);
      if (dist <= HORDE.bossAttackRange) {
        zombie.attackCd -= dt;
        if (zombie.attackCd <= 0) {
          zombie.attackCd = zombie.attackInterval;
          const idx = this.indexOf(targets, target);
          if (idx >= 0) {
            attacks.push({
              targetIndex: idx,
              damage: zombie.damage,
              x: zombie.x,
              y: zombie.y,
              zombieId: zombie.id,
            });
          }
        }
      }
      return;
    }
    zombie.chargeCd -= dt;
    if (zombie.chargeCd <= 0) {
      const dx = target.x - zombie.x;
      const dy = target.y - zombie.y;
      const len = Math.hypot(dx, dy) || 1;
      zombie.chargeState = 'windup';
      zombie.chargeT = HORDE.bossChargeWindup;
      zombie.chargeDx = dx / len;
      zombie.chargeDy = dy / len;
      return;
    }
    // Invocação periódica (Errante/Corredor) com cap de ativos.
    zombie.summonCd -= dt;
    if (zombie.summonCd <= 0) {
      zombie.summonCd = HORDE.bossSummonInterval;
      const cap = activeCapFor(this.wave, this.playerCount);
      const total = this.queue.length + this.warnings.length + this.zombies.length;
      for (let i = 0; i < 2 && total + i < cap; i += 1) {
        const kind: ZombieKind = Math.random() < 0.5 ? 'shambler' : 'runner';
        const spot = this.nearSpot(zombie as unknown as ZombieTarget, obstacles);
        const warning: ZombieWarning = {
          id: this.nextId++,
          kind,
          x: spot ? spot.x : zombie.x,
          y: spot ? spot.y : zombie.y,
          t: HORDE.telegraphSeconds,
        };
        this.warnings.push(warning);
        warned.push(warning);
      }
    }
    const dist = Math.hypot(target.x - zombie.x, target.y - zombie.y);
    if (dist <= HORDE.bossAttackRange) {
      zombie.attackCd -= dt;
      if (zombie.attackCd <= 0) {
        zombie.attackCd = zombie.attackInterval;
        const idx = this.indexOf(targets, target);
        if (idx >= 0) {
          attacks.push({
            targetIndex: idx,
            damage: zombie.damage,
            x: zombie.x,
            y: zombie.y,
            zombieId: zombie.id,
          });
        }
      }
    } else {
      zombie.attackCd = Math.min(zombie.attackCd, 0.2);
      this.stepToward(zombie, targets, obstacles, dt);
    }
    this.checkStall(zombie, target, targets, obstacles, dt);
  }

  private indexOf(targets: readonly ZombieTarget[], target: ZombieTarget): number {
    for (let i = 0; i < targets.length; i += 1) {
      if (targets[i] === target) return i;
    }
    return -1;
  }

  /** Ácido: anda reto, morre na parede (como granada) e fere ao tocar. */
  private updateAcids(
    dt: number,
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
    hits: AcidHit[],
  ): void {
    for (let i = this.acids.length - 1; i >= 0; i -= 1) {
      const acid = this.acids[i]!;
      const startX = acid.x;
      const startY = acid.y;
      acid.x += acid.vx * dt;
      acid.y += acid.vy * dt;
      acid.life -= dt;
      let dead = acid.life <= 0;
      if (!dead) {
        for (const obstacle of obstacles) {
          const t = segmentCircleHit(
            startX,
            startY,
            acid.x,
            acid.y,
            obstacle.x,
            obstacle.y,
            obstacle.radius + HORDE.acidRadius,
          );
          if (t !== null) {
            dead = true;
            break;
          }
        }
      }
      if (!dead) {
        if (
          acid.x < ARENA.inset ||
          acid.y < ARENA.inset ||
          acid.x > ARENA.width - ARENA.inset ||
          acid.y > ARENA.height - ARENA.inset
        ) {
          dead = true;
        }
      }
      if (!dead) {
        for (let ti = 0; ti < targets.length; ti += 1) {
          const target = targets[ti]!;
          if (!target.alive) continue;
          const dx = target.x - acid.x;
          const dy = target.y - acid.y;
          if (dx * dx + dy * dy <= (15 + HORDE.acidRadius) * (15 + HORDE.acidRadius)) {
            hits.push({ targetIndex: ti, damage: acid.damage, x: acid.x, y: acid.y });
            dead = true;
            break;
          }
        }
      }
      if (dead) this.acids.splice(i, 1);
    }
  }

  private segmentBlocked(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    obstacles: readonly Obstacle[],
  ): boolean {
    for (const obstacle of obstacles) {
      if (obstacle.kind !== 'wall') continue;
      const t = segmentCircleHit(x1, y1, x2, y2, obstacle.x, obstacle.y, obstacle.radius);
      if (t !== null) return true;
    }
    return false;
  }

  private nearestAlive(
    zombie: Zombie,
    targets: readonly ZombieTarget[],
  ): { pos: ZombieTarget; index: number; dist: number } | null {
    let best: { pos: ZombieTarget; index: number; dist: number } | null = null;
    for (let i = 0; i < targets.length; i += 1) {
      const pos = targets[i]!;
      if (!pos.alive) continue;
      const dist = Math.hypot(pos.x - zombie.x, pos.y - zombie.y);
      if (!best || dist < best.dist) best = { pos, index: i, dist };
    }
    return best;
  }

  private pickSpawn(
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
  ): { x: number; y: number } {
    let best: { x: number; y: number } | null = null;
    let bestScore = -1;
    for (const point of spawnsFor(this.mapId)) {
      if (pointBlockedByObstacle(point.x, point.y, 20, obstacles)) continue;
      let nearest = Number.POSITIVE_INFINITY;
      for (const target of targets) {
        if (!target.alive) continue;
        const dx = point.x - target.x;
        const dy = point.y - target.y;
        nearest = Math.min(nearest, dx * dx + dy * dy);
      }
      if (nearest === Number.POSITIVE_INFINITY) nearest = Math.random() * 1_000_000;
      // Prefere longe dos vivos (>=500px); sem opção, o mais longe possível.
      const score = nearest >= 500 * 500 ? nearest + 1e12 : nearest;
      if (score > bestScore) {
        bestScore = score;
        best = { x: point.x, y: point.y };
      }
    }
    if (best) return best;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const x = ARENA.inset + 60 + Math.random() * (ARENA.width - 2 * ARENA.inset - 120);
      const y = ARENA.inset + 60 + Math.random() * (ARENA.height - 2 * ARENA.inset - 120);
      if (pointBlockedByObstacle(x, y, 20, obstacles)) continue;
      return { x, y };
    }
    return { x: ARENA.width / 2, y: ARENA.height / 2 };
  }

  private cellOf(x: number, y: number): number {
    const col = Math.max(0, Math.min(this.cols - 1, Math.floor(x / CELL)));
    const row = Math.max(0, Math.min(this.rows - 1, Math.floor(y / CELL)));
    return row * this.cols + col;
  }

  private ensureGrid(obstacles: readonly Obstacle[]): void {
    if (this.gridReady) return;
    this.cols = Math.ceil(ARENA.width / CELL);
    this.rows = Math.ceil(ARENA.height / CELL);
    this.blocked = new Array(this.cols * this.rows).fill(false);
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        const cx = col * CELL + CELL / 2;
        const cy = row * CELL + CELL / 2;
        this.blocked[row * this.cols + col] = pointBlockedByObstacle(
          cx,
          cy,
          HORDE.zombieRadius,
          obstacles,
        );
      }
    }
    this.dist = new Array(this.cols * this.rows).fill(Number.POSITIVE_INFINITY);
    this.gridReady = true;
  }

  private recalcField(
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
    dt: number,
  ): void {
    this.ensureGrid(obstacles);
    let key = '';
    for (const target of targets) {
      if (!target.alive) continue;
      key += `${this.cellOf(target.x, target.y)},`;
    }
    this.fieldT += dt;
    if (key === this.fieldKey && this.fieldT < 0.5) return;
    this.fieldT = 0;
    this.fieldKey = key;
    this.dist.fill(Number.POSITIVE_INFINITY);
    const queue: number[] = [];
    for (const target of targets) {
      if (!target.alive) continue;
      const cell = this.cellOf(target.x, target.y);
      if (this.dist[cell] === 0) continue;
      this.dist[cell] = 0;
      queue.push(cell);
    }
    let head = 0;
    while (head < queue.length) {
      const cell = queue[head++]!;
      const col = cell % this.cols;
      const row = Math.floor(cell / this.cols);
      const next = this.dist[cell]! + 1;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dc === 0 && dr === 0) continue;
          const nc = col + dc;
          const nr = row + dr;
          if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
          const ncell = nr * this.cols + nc;
          if (this.blocked[ncell] || this.dist[ncell]! <= next) continue;
          this.dist[ncell] = next;
          queue.push(ncell);
        }
      }
    }
  }

  private stepToward(
    zombie: Zombie,
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
    dt: number,
  ): void {
    let dx = 0;
    let dy = 0;
    const cell = this.cellOf(zombie.x, zombie.y);
    if (this.dist[cell] !== undefined && this.dist[cell]! < Number.POSITIVE_INFINITY) {
      const col = cell % this.cols;
      const row = Math.floor(cell / this.cols);
      let bestCell = cell;
      let bestDist = this.dist[cell]!;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dc === 0 && dr === 0) continue;
          const nc = col + dc;
          const nr = row + dr;
          if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
          const ncell = nr * this.cols + nc;
          if (this.blocked[ncell]) continue;
          if (this.dist[ncell]! < bestDist) {
            bestDist = this.dist[ncell]!;
            bestCell = ncell;
          }
        }
      }
      if (bestCell !== cell) {
        const tx = (bestCell % this.cols) * CELL + CELL / 2;
        const ty = Math.floor(bestCell / this.cols) * CELL + CELL / 2;
        dx = tx - zombie.x;
        dy = ty - zombie.y;
      }
    }
    if (dx === 0 && dy === 0) {
      const target = this.nearestAlive(zombie, targets);
      if (!target) return;
      dx = target.pos.x - zombie.x;
      dy = target.pos.y - zombie.y;
    }
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    zombie.x += (dx / len) * zombie.speed * dt;
    zombie.y += (dy / len) * zombie.speed * dt;
    this.resolve(zombie, obstacles);
  }

  private resolve(zombie: Zombie, obstacles: readonly Obstacle[]): void {
    for (let pass = 0; pass < 2; pass += 1) {
      for (const obstacle of obstacles) {
        const ox = zombie.x - obstacle.x;
        const oy = zombie.y - obstacle.y;
        const minimum = obstacle.radius + zombie.radius;
        const distSq = ox * ox + oy * oy;
        if (distSq >= minimum * minimum) continue;
        const dist = Math.sqrt(distSq);
        const nx = dist > 0.0001 ? ox / dist : 1;
        const ny = dist > 0.0001 ? oy / dist : 0;
        zombie.x = obstacle.x + nx * minimum;
        zombie.y = obstacle.y + ny * minimum;
      }
    }
    const minX = ARENA.inset + zombie.radius;
    const maxX = ARENA.width - ARENA.inset - zombie.radius;
    const minY = ARENA.inset + zombie.radius;
    const maxY = ARENA.height - ARENA.inset - zombie.radius;
    zombie.x = Math.max(minX, Math.min(maxX, zombie.x));
    zombie.y = Math.max(minY, Math.min(maxY, zombie.y));
  }

  /**
   * Anti-stall Fase 4 (corrigido: pop em cima do jogador): sem movimento
   * PRÓPRIO por N segundos (com tolerância) → reposiciona num ponto
   * caminhável LONGE dos vivos (>=500px, como o spawn), nunca em cima.
   * Mede o quanto o zumbi ANDOU, não o quanto fechou a distância: quem anda
   * mas não alcança (vivo mais rápido/kitando) não está preso e não teleporta.
   * Exceções (não é stall, não teleporta):
   * - chefe em investida: updateBoss retorna antes, nem chega aqui;
   * - cuspidor parado na posição de cuspe (<=350px COM linha de tiro):
   *   segurar posição cuspindo é o comportamento correto dele;
   * - já em corpo a corpo (<=ataque+40px): está onde deve estar.
   */
  private checkStall(
    zombie: Zombie,
    target: ZombieTarget,
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
    dt: number,
  ): void {
    const dist = Math.hypot(target.x - zombie.x, target.y - zombie.y);
    if (
      zombie.kind === 'spitter' &&
      dist <= HORDE.spitRange &&
      !this.segmentBlocked(zombie.x, zombie.y, target.x, target.y, obstacles)
    ) {
      zombie.stuckT = 0;
      zombie.lastX = zombie.x;
      zombie.lastY = zombie.y;
      return;
    }
    zombie.stuckT += dt;
    if (zombie.stuckT < STUCK_SECONDS) return;
    const moved = Math.hypot(zombie.x - zombie.lastX, zombie.y - zombie.lastY);
    zombie.stuckT = 0;
    zombie.lastX = zombie.x;
    zombie.lastY = zombie.y;
    if (moved >= STUCK_MIN_PROGRESS || dist <= HORDE.attackRange + 40) return;
    const spot = this.pickSpawn(targets, obstacles);
    zombie.x = spot.x;
    zombie.y = spot.y;
    zombie.lastX = spot.x;
    zombie.lastY = spot.y;
  }

  /**
   * Ponto caminhável perto do vivo: tenta 90/150/220px em 8 direções
   * (dentro da arena, fora de obstáculo). Sem ponto livre, mantém posição.
   * Uso restrito à invocação do Colosso (aviso telegrafado de 1.5s, legítimo);
   * o anti-stall reposiciona LONGE (pickSpawn), nunca aqui.
   */
  private nearSpot(
    target: ZombieTarget,
    obstacles: readonly Obstacle[],
  ): { x: number; y: number } | null {
    for (const distance of [90, 150, 220]) {
      const d = distance;
      const offsets = [
        [d, 0], [-d, 0], [0, d], [0, -d],
        [d * 1.4, d * 0.7], [-d * 1.4, d * 0.7], [d * 1.4, -d * 0.7], [-d * 1.4, -d * 0.7],
      ] as const;
      for (const [ox, oy] of offsets) {
        const x = target.x + ox;
        const y = target.y + oy;
        if (x < ARENA.inset || y < ARENA.inset || x > ARENA.width - ARENA.inset || y > ARENA.height - ARENA.inset) {
          continue;
        }
        if (pointBlockedByObstacle(x, y, HORDE.zombieRadius, obstacles)) continue;
        return { x, y };
      }
    }
    return null;
  }
}
