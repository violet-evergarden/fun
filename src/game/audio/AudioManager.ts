import type { LootKind } from '../entities/LootManager';

const MASTER_VOLUME = 0.5;

/**
 * Zero-asset procedural audio: every sound effect and the ambient bed (wind +
 * proximity-driven river) is synthesized with the Web Audio API. The context
 * is created lazily on the first user gesture to satisfy autoplay policies;
 * all calls are no-ops when Web Audio is unavailable.
 */
export class AudioManager {
  readonly name = 'audio';

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private riverGain: GainNode | null = null;
  private muted = false;
  private lastStepTime = 0;
  private readonly abort = new AbortController();

  constructor() {
    const signal = this.abort.signal;
    window.addEventListener('pointerdown', this.unlock, { capture: true, signal });
    window.addEventListener('keydown', this.unlock, { capture: true, signal });
  }

  private readonly unlock = (): void => {
    if (!this.ctx) this.createContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
  };

  get state(): string {
    return this.ctx ? this.ctx.state : 'none';
  }

  get isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER_VOLUME, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  private createContext(): void {
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : MASTER_VOLUME;
      master.connect(ctx.destination);
      this.master = master;

      // Two seconds of white noise reused by every noise-based effect.
      const length = Math.floor(ctx.sampleRate * 2);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
      this.startAmbient(ctx, master);
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  private startAmbient(ctx: AudioContext, master: GainNode): void {
    const buffer = this.noiseBuffer;
    if (!buffer) return;
    try {
      // Wind bed: low-passed noise with slow LFOs on cutoff and gain.
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buffer;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.6;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.07;
      windSrc.connect(windFilter).connect(windGain).connect(master);

      const lfoCutoff = ctx.createOscillator();
      lfoCutoff.frequency.value = 0.09;
      const lfoCutoffGain = ctx.createGain();
      lfoCutoffGain.gain.value = 150;
      lfoCutoff.connect(lfoCutoffGain).connect(windFilter.frequency);

      const lfoGain = ctx.createOscillator();
      lfoGain.frequency.value = 0.05;
      const lfoGainAmount = ctx.createGain();
      lfoGainAmount.gain.value = 0.028;
      lfoGain.connect(lfoGainAmount).connect(windGain.gain);

      windSrc.start();
      lfoCutoff.start();
      lfoGain.start();

      // River bed: band-passed noise whose gain follows player proximity.
      const riverSrc = ctx.createBufferSource();
      riverSrc.buffer = buffer;
      riverSrc.loop = true;
      riverSrc.playbackRate.value = 1.13;
      const riverFilter = ctx.createBiquadFilter();
      riverFilter.type = 'bandpass';
      riverFilter.frequency.value = 950;
      riverFilter.Q.value = 0.7;
      const riverGain = ctx.createGain();
      riverGain.gain.value = 0.0001;
      riverSrc.connect(riverFilter).connect(riverGain).connect(master);
      riverSrc.start();
      this.riverGain = riverGain;
    } catch {
      // Ambient is best-effort.
    }
  }

  /** Adjust the river ambience from the player's distance to the river. */
  update(_dt: number, riverDistance: number): void {
    if (!this.ctx || !this.riverGain) return;
    const target = 0.001 + 0.15 * Math.exp(-Math.max(0, riverDistance - 5) / 10);
    this.riverGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.35);
  }

  private tone(
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    duration: number,
    gain: number,
    when = 0,
    attack = 0.005,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    try {
      const t0 = ctx.currentTime + when;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(1, freqStart), t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + duration);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(g).connect(master);
      osc.start(t0);
      osc.stop(t0 + duration + 0.04);
    } catch {
      // Ignore synthesis errors.
    }
  }

  private noise(
    duration: number,
    gain: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q = 1,
    when = 0,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer) return;
    try {
      const t0 = ctx.currentTime + when;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = 0.85 + Math.random() * 0.3;
      const offset = Math.random() * Math.max(0, buffer.duration - duration - 0.1);
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(Math.max(20, freqStart), t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(filter).connect(g).connect(master);
      src.start(t0, offset, duration + 0.05);
    } catch {
      // Ignore synthesis errors.
    }
  }

  playSwing(): void {
    this.noise(0.2, 0.3, 'bandpass', 700, 2600, 1.3);
    this.tone('triangle', 520, 260, 0.12, 0.05);
  }

  playEnemySwing(): void {
    this.noise(0.26, 0.2, 'bandpass', 420, 170, 1.1);
  }

  /** Ranged caster charge-and-release whoosh. */
  playCast(): void {
    this.tone('sawtooth', 150, 420, 0.45, 0.09, 0, 0.12);
    this.tone('sine', 880, 1320, 0.28, 0.07, 0.22, 0.04);
    this.noise(0.4, 0.16, 'bandpass', 320, 1500, 1.4, 0.1);
  }

  playFireHit(): void {
    this.noise(0.22, 0.24, 'lowpass', 1100, 210, 0.8);
    this.tone('sine', 150, 46, 0.2, 0.22);
  }

  playHit(crit: boolean): void {
    this.noise(0.09, crit ? 0.4 : 0.3, 'highpass', 1200, 600, 0.8);
    this.tone('sine', crit ? 240 : 170, 55, 0.14, crit ? 0.34 : 0.26);
    if (crit) this.tone('triangle', 1500, 900, 0.09, 0.08);
  }

  playPlayerHit(): void {
    this.tone('sine', 120, 42, 0.2, 0.4);
    this.noise(0.14, 0.22, 'lowpass', 600, 180, 0.8);
  }

  playDodge(): void {
    this.noise(0.2, 0.2, 'highpass', 1900, 420, 0.9);
  }

  playStep(inWater: boolean): void {
    const now = performance.now();
    if (now - this.lastStepTime < 120) return;
    this.lastStepTime = now;
    if (inWater) {
      this.noise(0.12, 0.16, 'bandpass', 800, 460, 0.9);
    } else {
      this.noise(0.06, 0.09, 'lowpass', 340, 160, 0.7);
      this.tone('sine', 90, 55, 0.05, 0.05);
    }
  }

  playEnemyDeath(): void {
    this.tone('sawtooth', 230, 62, 0.38, 0.15);
    this.noise(0.35, 0.24, 'bandpass', 900, 220, 0.8);
  }

  playPotion(): void {
    this.tone('sine', 440, 520, 0.1, 0.12);
    this.tone('sine', 620, 760, 0.12, 0.11, 0.09);
    this.tone('sine', 860, 1040, 0.16, 0.1, 0.18);
  }

  playPickup(kind: LootKind): void {
    if (kind === 'potion') {
      this.tone('sine', 700, 1050, 0.12, 0.1);
      this.tone('sine', 1050, 1300, 0.16, 0.09, 0.08);
    } else if (kind === 'item') {
      this.tone('sine', 660, 880, 0.16, 0.1, 0, 0.01);
      this.tone('sine', 990, 1320, 0.2, 0.09, 0.09, 0.01);
      this.tone('triangle', 1320, 1760, 0.3, 0.07, 0.18, 0.02);
    } else {
      this.tone('sine', 1250 + Math.random() * 120, 1650, 0.07, 0.07);
    }
  }

  /** Heavy low sweep when the Ember Warden falls. */
  playBossDeath(): void {
    this.tone('sawtooth', 130, 34, 1.4, 0.3, 0, 0.02);
    this.tone('sawtooth', 65, 30, 1.6, 0.24, 0.05, 0.05);
    this.noise(1.2, 0.3, 'lowpass', 900, 90, 0.7);
    this.noise(0.5, 0.2, 'bandpass', 1800, 300, 1.0, 0.1);
  }

  playDeath(): void {
    this.tone('sawtooth', 110, 55, 1.1, 0.22, 0, 0.02);
    this.tone('sawtooth', 82, 41, 1.3, 0.18, 0.02, 0.04);
    this.noise(0.8, 0.2, 'lowpass', 500, 120, 0.7);
  }

  /** Warm ascending chime when an ember-shrine upgrade is purchased. */
  playUpgrade(): void {
    this.tone('sine', 523, 523, 0.16, 0.12, 0, 0.01);
    this.tone('sine', 659, 659, 0.16, 0.11, 0.08, 0.01);
    this.tone('sine', 784, 784, 0.2, 0.1, 0.16, 0.01);
    this.tone('sine', 1046, 1318, 0.5, 0.1, 0.26, 0.02);
  }

  playDenied(): void {
    this.tone('square', 150, 110, 0.16, 0.08);
    this.tone('square', 120, 90, 0.16, 0.06, 0.06);
  }

  playRespawn(): void {
    this.tone('sine', 392, 523, 0.5, 0.12, 0, 0.03);
    this.tone('sine', 523, 784, 0.7, 0.1, 0.18, 0.05);
  }

  dispose(): void {
    this.abort.abort();
    try {
      void this.ctx?.close();
    } catch {
      // Ignore.
    }
    this.ctx = null;
    this.master = null;
    this.riverGain = null;
  }
}
