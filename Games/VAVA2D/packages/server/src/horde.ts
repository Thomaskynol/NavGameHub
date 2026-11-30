// Horda Fase 2 — diretor de ondas (servidor, autoridade).
// O1 Errante + O2 Corredor; telegrafo 1.5s; cap de ativos 30-70;
// flow-field BFS recalculado ~0.5s nos 2 mapas; anti-stall básico.
import { ARENA, HORDE, pointBlockedByObstacle, spawnsFor } from '@vava/shared';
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
  stuckT: number;
  lastDist: number;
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

const BASE: Record<ZombieKind, { hp: number; speed: number; damage: number; interval: number }> = {
  shambler: { hp: 80, speed: 70, damage: 12, interval: 1.0 },
  runner: { hp: 50, speed: 150, damage: 8, interval: 0.8 },
};

const CELL = 96;

/** Reservas iniciais: 2 + ceil(n/2), máx. 6. */
export function initialReserves(playerCount: number): number {
  return Math.min(HORDE.maxReserves, 2 + Math.ceil(playerCount / 2));
}

/** Orçamento base × escala (1 + 0.15×(n-2)). */
export function budgetForWave(wave: number, playerCount: number): number {
  const base = HORDE.baseBudget + HORDE.budgetPerWave * (wave - 1);
  return Math.round(base * (1 + HORDE.playerScale * (playerCount - 2)));
}

/** Onda 1 só Errante; Onda 2+ mistura ~30% Corredores. */
export function compositionForWave(wave: number, budget: number): ZombieKind[] {
  const kinds: ZombieKind[] = [];
  if (wave < 2) {
    for (let i = 0; i < budget; i += 1) kinds.push('shambler');
    return kinds;
  }
  const runners = Math.floor(budget * 0.3);
  for (let i = 0; i < budget - runners; i += 1) kinds.push('shambler');
  for (let i = 0; i < runners; i += 1) kinds.push('runner');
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

export class HordeDirector {
  readonly zombies: Zombie[] = [];
  readonly warnings: ZombieWarning[] = [];
  private queue: ZombieKind[] = [];
  private nextId = 1;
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
    this.zombies.length = 0;
    this.warnings.length = 0;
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
  ): { attacks: ZombieAttack[]; warned: ZombieWarning[] } {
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
    for (const zombie of this.zombies) {
      const target = this.nearestAlive(zombie, targets);
      if (!target) continue;
      const dx = target.pos.x - zombie.x;
      const dy = target.pos.y - zombie.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= HORDE.attackRange) {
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
    return { attacks, warned };
  }

  private makeZombie(kind: ZombieKind, x: number, y: number, id: number): Zombie {
    const base = BASE[kind];
    const hpMult = 1 + HORDE.hpPerWave * (this.wave - 1);
    const speedMult = Math.min(HORDE.speedCap, 1 + HORDE.speedPerWave * (this.wave - 1));
    const damageMult = Math.min(HORDE.damageCap, 1 + HORDE.damagePerWave * (this.wave - 1));
    return {
      id,
      kind,
      x,
      y,
      hp: Math.round(base.hp * hpMult),
      maxHp: Math.round(base.hp * hpMult),
      speed: base.speed * speedMult,
      damage: Math.round(base.damage * damageMult),
      attackInterval: base.interval,
      attackCd: 0,
      stuckT: 0,
      lastDist: Number.POSITIVE_INFINITY,
    };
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
        const minimum = obstacle.radius + HORDE.zombieRadius;
        const distSq = ox * ox + oy * oy;
        if (distSq >= minimum * minimum) continue;
        const dist = Math.sqrt(distSq);
        const nx = dist > 0.0001 ? ox / dist : 1;
        const ny = dist > 0.0001 ? oy / dist : 0;
        zombie.x = obstacle.x + nx * minimum;
        zombie.y = obstacle.y + ny * minimum;
      }
    }
    const minX = ARENA.inset + HORDE.zombieRadius;
    const maxX = ARENA.width - ARENA.inset - HORDE.zombieRadius;
    const minY = ARENA.inset + HORDE.zombieRadius;
    const maxY = ARENA.height - ARENA.inset - HORDE.zombieRadius;
    zombie.x = Math.max(minX, Math.min(maxX, zombie.x));
    zombie.y = Math.max(minY, Math.min(maxY, zombie.y));
  }

  /** Anti-stall básico: 3s sem progresso → reposiciona perto do vivo mais próximo. */
  private checkStall(
    zombie: Zombie,
    target: ZombieTarget,
    targets: readonly ZombieTarget[],
    obstacles: readonly Obstacle[],
    dt: number,
  ): void {
    const dist = Math.hypot(target.x - zombie.x, target.y - zombie.y);
    zombie.stuckT += dt;
    if (zombie.stuckT < 3) return;
    const progressed = zombie.lastDist - dist;
    zombie.stuckT = 0;
    zombie.lastDist = dist;
    if (progressed >= 10 || dist <= HORDE.attackRange + 40) return;
    const spot = this.nearSpot(target, obstacles);
    if (spot) {
      zombie.x = spot.x;
      zombie.y = spot.y;
    }
  }

  private nearSpot(
    target: ZombieTarget,
    obstacles: readonly Obstacle[],
  ): { x: number; y: number } | null {
    const offsets = [
      [90, 0], [-90, 0], [0, 90], [0, -90],
      [130, 70], [-130, 70], [130, -70], [-130, -70],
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
    return null;
  }
}
