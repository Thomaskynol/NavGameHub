let audioContext: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (audioContext) return audioContext;
  try {
    audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  } catch {
    audioContext = null;
  }
  return audioContext;
}

export function playExplosion(): void {
  const ctx = getContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => undefined);
  }

  const now = ctx.currentTime;
  const duration = 1.35;

  // Rumble grave.
  const rumble = ctx.createOscillator();
  rumble.type = 'sine';
  rumble.frequency.setValueAtTime(72, now);
  rumble.frequency.exponentialRampToValueAtTime(28, now + duration);
  const rumbleGain = ctx.createGain();
  rumbleGain.gain.setValueAtTime(0.0001, now);
  rumbleGain.gain.exponentialRampToValueAtTime(0.35, now + 0.04);
  rumbleGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  rumble.connect(rumbleGain).connect(ctx.destination);
  rumble.start(now);
  rumble.stop(now + duration);

  // Estouro inicial.
  const crack = ctx.createOscillator();
  crack.type = 'square';
  crack.frequency.setValueAtTime(260, now);
  crack.frequency.exponentialRampToValueAtTime(60, now + 0.18);
  const crackGain = ctx.createGain();
  crackGain.gain.setValueAtTime(0.0001, now);
  crackGain.gain.exponentialRampToValueAtTime(0.22, now + 0.01);
  crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
  crack.connect(crackGain).connect(ctx.destination);
  crack.start(now);
  crack.stop(now + 0.25);

  // Ruído de explosão.
  const bufferSize = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i += 1) {
    const t = i / bufferSize;
    const envelope = Math.pow(1 - t, 1.6);
    data[i] = (Math.random() * 2 - 1) * envelope;
  }
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1800, now);
  filter.frequency.exponentialRampToValueAtTime(220, now + duration);

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.45, now + 0.02);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  noise.connect(filter).connect(noiseGain).connect(ctx.destination);
  noise.start(now);
  noise.stop(now + duration);
}

/** Tom curto com rampa (base dos efeitos abaixo, sem asset externo). */
function tone(
  ctx: AudioContext,
  at: number,
  freq: number,
  freqEnd: number,
  duration: number,
  type: OscillatorType,
  volume: number,
): void {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), at + duration);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + duration + 0.02);
}

/** Contexto pronto (lazy como playExplosion); null = sem áudio, sem erro. */
function ready(): AudioContext | null {
  const ctx = getContext();
  if (!ctx) return null;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => undefined);
  }
  return ctx;
}

/** Tiro: estalo curto (todo disparo da arena). */
export function playShot(): void {
  try {
    const ctx = ready();
    if (!ctx) return;
    tone(ctx, ctx.currentTime, 800, 200, 0.08, 'square', 0.08);
  } catch { /* áudio nunca quebra o jogo */ }
}

/** Acerto próprio: confirmação aguda (hitmarker). */
export function playHit(): void {
  try {
    const ctx = ready();
    if (!ctx) return;
    tone(ctx, ctx.currentTime, 500, 900, 0.07, 'triangle', 0.12);
  } catch { /* áudio nunca quebra o jogo */ }
}

/** Abate/óbito envolvendo o jogador: duas notas (morreu/matou). */
export function playKill(): void {
  try {
    const ctx = ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    tone(ctx, now, 660, 660, 0.09, 'square', 0.1);
    tone(ctx, now + 0.09, 990, 990, 0.12, 'square', 0.1);
  } catch { /* áudio nunca quebra o jogo */ }
}

/** Coleta (drop ou powerup do próprio jogador): arpejo subindo. */
export function playPickup(): void {
  try {
    const ctx = ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    tone(ctx, now, 523, 523, 0.06, 'sine', 0.12);
    tone(ctx, now + 0.06, 659, 659, 0.06, 'sine', 0.12);
    tone(ctx, now + 0.12, 784, 784, 0.09, 'sine', 0.12);
  } catch { /* áudio nunca quebra o jogo */ }
}

/** Onda da Horda (começo/limpa/chefe): swell grave. */
export function playWave(): void {
  try {
    const ctx = ready();
    if (!ctx) return;
    tone(ctx, ctx.currentTime, 98, 196, 0.4, 'sawtooth', 0.12);
  } catch { /* áudio nunca quebra o jogo */ }
}

/** Duelo (início/fim): chamada descendente. */
export function playDuel(): void {
  try {
    const ctx = ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    tone(ctx, now, 440, 330, 0.15, 'square', 0.1);
    tone(ctx, now + 0.15, 330, 220, 0.2, 'square', 0.1);
  } catch { /* áudio nunca quebra o jogo */ }
}
