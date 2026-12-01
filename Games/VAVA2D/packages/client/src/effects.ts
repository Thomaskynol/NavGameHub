import { ARENA, PISTOL, pointBlockedByObstacle } from '@vava/shared';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface Tracer {
  x: number;
  y: number;
  angle: number;
  life: number;
}

interface Flash {
  x: number;
  y: number;
  angle: number;
  life: number;
  maxLife: number;
}

interface DamageNumber {
  x: number;
  y: number;
  value: number;
  life: number;
  maxLife: number;
}

interface DropMarker {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
  label: string;
  radius: number;
}

interface Decal {
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
}

/** Anel de choque em expansão (só apresentação): hit, morte, onda, chefe. */
interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  life: number;
  maxLife: number;
  color: string;
  width: number;
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export class Effects {
  private particles: Particle[] = [];
  private tracers: Tracer[] = [];
  private flashes: Flash[] = [];
  private numbers: DamageNumber[] = [];
  private decals: Decal[] = [];
  private dropMarkers: DropMarker[] = [];
  private rings: Ring[] = [];
  private shake = 0;

  clear(): void {
    this.particles = [];
    this.tracers = [];
    this.flashes = [];
    this.numbers = [];
    this.decals = [];
    this.dropMarkers = [];
    this.rings = [];
    this.shake = 0;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  spawnShot(x: number, y: number, angle: number): void {
    this.flashes.push({ x, y, angle, life: 0.07, maxLife: 0.07 });
    for (let i = 0; i < 3; i += 1) {
      const spread = angle + randomBetween(-0.55, 0.55);
      const speed = randomBetween(40, 150);
      this.particles.push({
        x,
        y,
        vx: Math.cos(spread) * speed,
        vy: Math.sin(spread) * speed,
        life: randomBetween(0.08, 0.18),
        maxLife: 0.18,
        size: randomBetween(1, 2.4),
        color: i === 0 ? '#ffd27d' : '#f4a259',
      });
    }
  }

  spawnTracer(x: number, y: number, angle: number): void {
    // Flash curto: a bala real vem do snapshot (sem duplicar).
    this.tracers.push({ x, y, angle, life: 0.09 });
  }

  spawnHit(x: number, y: number): void {
    for (let i = 0; i < 7; i += 1) {
      const angle = randomBetween(0, Math.PI * 2);
      const speed = randomBetween(35, 170);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: randomBetween(0.15, 0.35),
        maxLife: 0.35,
        size: randomBetween(1.2, 2.8),
        color: i % 3 === 0 ? '#ffcf7a' : i % 3 === 1 ? '#d98545' : '#9d3f32',
      });
    }
  }

  spawnKill(x: number, y: number, color: string): void {
    for (let i = 0; i < 22; i += 1) {
      const angle = randomBetween(0, Math.PI * 2);
      const speed = randomBetween(30, 210);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: randomBetween(0.35, 0.8),
        maxLife: 0.8,
        size: randomBetween(1.5, 4),
        color: i % 4 === 0 ? color : i % 3 === 0 ? '#8e352d' : '#6d3028',
      });
    }
    for (let i = 0; i < 2; i += 1) {
      this.decals.push({
        x: x + randomBetween(-14, 14),
        y: y + randomBetween(-10, 10),
        radius: randomBetween(10, 22),
        life: 22,
        maxLife: 22,
        color: 'rgba(92, 28, 24, 0.38)',
      });
    }
    this.addShake(0.55);
    this.spawnRing(x, y, 6, 46, 0.45, 'rgba(255, 210, 125, 0.85)', 3);
  }

  spawnExplosion(x: number, y: number, radius: number): void {
    for (let i = 0; i < 90; i += 1) {
      const angle = randomBetween(0, Math.PI * 2);
      const speed = randomBetween(40, 420);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: randomBetween(0.4, 1.1),
        maxLife: 1.1,
        size: randomBetween(1.5, 5),
        color:
          i % 5 === 0
            ? '#ffe08a'
            : i % 4 === 0
              ? '#ff9a4d'
              : i % 3 === 0
                ? '#c94a3a'
                : i % 2 === 0
                  ? '#6b6b5a'
                  : '#3a3a32',
      });
    }
    for (let i = 0; i < 6; i += 1) {
      this.decals.push({
        x: x + randomBetween(-radius * 0.25, radius * 0.25),
        y: y + randomBetween(-radius * 0.25, radius * 0.25),
        radius: randomBetween(radius * 0.35, radius * 0.75),
        life: 30,
        maxLife: 30,
        color: i % 2 === 0 ? 'rgba(40, 38, 30, 0.45)' : 'rgba(92, 28, 24, 0.35)',
      });
    }
    this.addShake(0.9);
    this.spawnRing(x, y, 14, radius * 1.15, 0.6, 'rgba(255, 224, 138, 0.9)', 5);
    this.spawnRing(x, y, 8, radius * 0.7, 0.8, 'rgba(201, 74, 58, 0.7)', 3);
  }

  spawnDamageNumber(x: number, y: number, value: number): void {
    this.numbers.push({
      x: x + randomBetween(-7, 7),
      y: y - 18,
      value,
      life: 0.75,
      maxLife: 0.75,
    });
  }

  spawnDropWarning(
    x: number,
    y: number,
    opts?: { color?: string; label?: string; radius?: number },
  ): void {
    this.dropMarkers.push({
      x,
      y,
      life: 5,
      maxLife: 5,
      color: opts?.color ?? '#ef6461',
      label: opts?.label ?? 'DROP',
      radius: opts?.radius ?? 46,
    });
  }

  getDropMarkers(): { x: number; y: number }[] {
    return this.dropMarkers.map((marker) => ({ x: marker.x, y: marker.y }));
  }

  /** Anel em expansão (apresentação pura); r0<r1 expande, r0>r1 contrai. */
  spawnRing(
    x: number,
    y: number,
    r0: number,
    r1: number,
    life: number,
    color: string,
    width = 3,
  ): void {
    if (this.rings.length > 60) this.rings.shift();
    this.rings.push({ x, y, r0, r1, life, maxLife: life, color, width });
  }

  /** Faísca direcional do acerto (cone na direção do tiro). */
  spawnHitSpark(x: number, y: number, angle: number): void {
    for (let i = 0; i < 5; i += 1) {
      const spread = angle + Math.PI + randomBetween(-0.5, 0.5);
      const speed = randomBetween(120, 320);
      this.particles.push({
        x,
        y,
        vx: Math.cos(spread) * speed,
        vy: Math.sin(spread) * speed,
        life: randomBetween(0.12, 0.28),
        maxLife: 0.28,
        size: randomBetween(1.2, 2.6),
        color: i % 2 === 0 ? '#ffe6a3' : '#ffb25e',
      });
    }
    this.spawnRing(x, y, 4, 26, 0.3, 'rgba(255, 230, 163, 0.8)', 2);
  }

  /** Morte: anel + estilhaços de osso na paleta sangue/osso. */
  spawnDeathRing(x: number, y: number, color: string): void {
    this.spawnRing(x, y, 6, 52, 0.5, 'rgba(255, 230, 163, 0.75)', 3);
    for (let i = 0; i < 8; i += 1) {
      const a = randomBetween(0, Math.PI * 2);
      const speed = randomBetween(60, 240);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: randomBetween(0.3, 0.6),
        maxLife: 0.6,
        size: randomBetween(1.6, 3.2),
        color: i % 3 === 0 ? '#f1eee0' : color,
      });
    }
  }

  /** Início/limpeza de onda: choque largo e lento no centro do grupo. */
  spawnWaveShock(x: number, y: number, color = '#8ed77e'): void {
    this.spawnRing(x, y, 20, 190, 0.9, color, 4);
    this.spawnRing(x, y, 10, 120, 0.7, 'rgba(241, 238, 224, 0.6)', 2);
  }

  /** Spawn/invocação: anel que contrai até o ponto (antecipa o nascimento). */
  spawnSpawnRing(x: number, y: number, color: string, radius: number): void {
    this.spawnRing(x, y, radius * 1.9, radius * 0.4, 0.55, color, 3);
  }

  /** Investida do Colosso: anel vermelho duplo + tremor. */
  spawnChargeTelegraph(x: number, y: number): void {
    this.spawnRing(x, y, 30, 64, 0.5, 'rgba(255, 59, 48, 0.9)', 4);
    this.spawnRing(x, y, 20, 44, 0.4, 'rgba(255, 210, 125, 0.8)', 2);
    this.addShake(0.25);
  }

  /** Morte do chefe: anéis triplos + chuva de estilhaços + tremor forte. */
  spawnBossDeath(x: number, y: number): void {
    this.spawnRing(x, y, 16, 220, 1.0, 'rgba(255, 107, 94, 0.9)', 6);
    this.spawnRing(x, y, 12, 150, 0.8, 'rgba(255, 230, 163, 0.85)', 4);
    this.spawnRing(x, y, 8, 90, 0.6, 'rgba(182, 255, 77, 0.7)', 3);
    for (let i = 0; i < 46; i += 1) {
      const a = randomBetween(0, Math.PI * 2);
      const speed = randomBetween(60, 420);
      this.particles.push({
        x: x + randomBetween(-12, 12),
        y: y + randomBetween(-12, 12),
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: randomBetween(0.5, 1.2),
        maxLife: 1.2,
        size: randomBetween(1.6, 4.6),
        color:
          i % 5 === 0
            ? '#f1eee0'
            : i % 4 === 0
              ? '#ff6b5e'
              : i % 3 === 0
                ? '#b6ff4d'
                : '#8e352d',
      });
    }
    this.addShake(1);
  }

  update(dt: number): void {
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      const drag = Math.exp(-4 * dt);
      particle.vx *= drag;
      particle.vy *= drag;
    }
    this.particles = this.particles.filter((particle) => particle.life > 0);

    for (const tracer of this.tracers) {
      tracer.life -= dt;
      tracer.x += Math.cos(tracer.angle) * PISTOL.bulletSpeed * dt;
      tracer.y += Math.sin(tracer.angle) * PISTOL.bulletSpeed * dt;
      if (
        tracer.x < ARENA.inset ||
        tracer.y < ARENA.inset ||
        tracer.x > ARENA.width - ARENA.inset ||
        tracer.y > ARENA.height - ARENA.inset ||
        pointBlockedByObstacle(tracer.x, tracer.y, 2)
      ) {
        tracer.life = 0;
      }
    }
    this.tracers = this.tracers.filter((tracer) => tracer.life > 0);

    for (const flash of this.flashes) flash.life -= dt;
    this.flashes = this.flashes.filter((flash) => flash.life > 0);

    for (const number of this.numbers) {
      number.life -= dt;
      number.y -= 24 * dt;
    }
    this.numbers = this.numbers.filter((number) => number.life > 0);

    for (const decal of this.decals) decal.life -= dt;
    this.decals = this.decals.filter((decal) => decal.life > 0);

    for (const marker of this.dropMarkers) marker.life -= dt;
    this.dropMarkers = this.dropMarkers.filter((marker) => marker.life > 0);

    for (const ring of this.rings) ring.life -= dt;
    this.rings = this.rings.filter((ring) => ring.life > 0);

    this.shake = Math.max(0, this.shake - dt * 2.4);
  }

  getShakeOffset(): { x: number; y: number } {
    if (this.shake <= 0.001) return { x: 0, y: 0 };
    const magnitude = this.shake * this.shake * 11;
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.random() * magnitude;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  }

  renderGround(ctx: CanvasRenderingContext2D): void {
    for (const decal of this.decals) {
      const alpha = Math.min(1, decal.life / 4);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = decal.color;
      ctx.beginPath();
      ctx.ellipse(decal.x, decal.y, decal.radius, decal.radius * 0.68, 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.lineCap = 'round';

    for (const tracer of this.tracers) {
      const tailLength = 19;
      const tailX = tracer.x - Math.cos(tracer.angle) * tailLength;
      const tailY = tracer.y - Math.sin(tracer.angle) * tailLength;
      ctx.strokeStyle = 'rgba(255, 220, 140, 0.75)';
      ctx.lineWidth = 3;
      ctx.shadowColor = 'rgba(255, 196, 92, 0.8)';
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(tracer.x, tracer.y);
      ctx.stroke();
      ctx.fillStyle = '#fff2c4';
      ctx.beginPath();
      ctx.arc(tracer.x, tracer.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const flash of this.flashes) {
      const α = Math.max(0, flash.life / flash.maxLife);
      ctx.save();
      ctx.translate(flash.x, flash.y);
      ctx.rotate(flash.angle);
      ctx.globalAlpha = α;
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = '#ffe6a3';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(14, -4.5);
      ctx.lineTo(22, 0);
      ctx.lineTo(14, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 175, 83, 0.7)';
      ctx.beginPath();
      ctx.arc(4, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const particle of this.particles) {
      const α = Math.max(0, particle.life / particle.maxLife);
      ctx.globalAlpha = α;
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size * (0.5 + α * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }

    for (const ring of this.rings) {
      const t = 1 - Math.max(0, ring.life / ring.maxLife);
      const ease = 1 - (1 - t) * (1 - t);
      const radius = ring.r0 + (ring.r1 - ring.r0) * ease;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = ring.width * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, Math.max(1, radius), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const marker of this.dropMarkers) {
      const alpha = Math.max(0, marker.life / marker.maxLife);
      ctx.save();
      ctx.globalAlpha = 0.35 + alpha * 0.45;
      ctx.strokeStyle = marker.color;
      ctx.shadowColor = marker.color;
      ctx.shadowBlur = 10;
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, marker.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;
      ctx.fillStyle = marker.color;
      ctx.font = '700 13px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(marker.label, marker.x, marker.y - marker.radius - 6);
      ctx.restore();
    }

    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px ui-monospace, monospace';
    ctx.lineWidth = 3;
    for (const number of this.numbers) {
      const α = Math.max(0, number.life / number.maxLife);
      ctx.globalAlpha = α;
      ctx.strokeStyle = 'rgba(15, 20, 10, 0.85)';
      ctx.strokeText(`-${number.value}`, number.x, number.y);
      ctx.fillStyle = '#ffd27d';
      ctx.fillText(`-${number.value}`, number.x, number.y);
    }

    ctx.restore();
  }
}
