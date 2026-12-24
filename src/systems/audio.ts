/**
 * Zero-asset Web Audio API synthesizer for Scrap Titan.
 * Produces metallic clanks, combo pitch-up merge sparks, continuous
 * electromagnetic hum, low-battery alerts, tool SFX, and Titan wake-up rumble.
 */

export class ScrapAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous magnet hum graph
  private magnetOscA: OscillatorNode | null = null;
  private magnetOscB: OscillatorNode | null = null;
  private magnetFilter: BiquadFilterNode | null = null;
  private magnetGain: GainNode | null = null;

  // Subtle procedural foundry ambient drone
  private ambientOscA: OscillatorNode | null = null;
  private ambientOscB: OscillatorNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientLfo: OscillatorNode | null = null;

  private userMuted = false;
  private adMuted = false;
  private platformMuted = false;
  private lastClankTime = 0;
  private lastWarningTime = 0;
  private lastVolatileTickTime = 0;

  constructor(initialMuted = false) {
    this.userMuted = initialMuted;
  }

  private get effectiveMuted(): boolean {
    return this.userMuted || this.adMuted || this.platformMuted;
  }

  isMuted(): boolean {
    return this.userMuted || this.platformMuted;
  }

  setMuted(muted: boolean): void {
    this.userMuted = muted;
    this.applyMasterGain();
  }

  /** Enforces portal-level mute settings (CrazyGames muteAudio takes priority over in-game toggle). */
  setPlatformMuted(muted: boolean): void {
    this.platformMuted = muted;
    this.applyMasterGain();
    if (muted) {
      this.suspend();
    } else if (!this.effectiveMuted) {
      this.resume();
    }
  }

  /** Temporarily mutes during portal ads without erasing player's sound preference. */
  setAdMuted(muted: boolean): void {
    this.adMuted = muted;
    this.applyMasterGain();
    if (muted) {
      this.suspend();
    } else if (!this.effectiveMuted) {
      this.resume();
    }
  }

  private applyMasterGain(): void {
    const muteNow = this.effectiveMuted;
    if (this.masterGain && this.ctx && this.ctx.state !== 'closed') {
      try {
        this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.masterGain.gain.setTargetAtTime(muteNow ? 0 : 0.72, this.ctx.currentTime, 0.02);
      } catch {
        // Ignore audio scheduling errors in restricted environments.
      }
    }
    if (muteNow) {
      this.setMagnetHum(false, 0, 1);
      this.setAmbientState(false, false, 0);
    }
  }

  toggleMute(): boolean {
    if (this.platformMuted) {
      this.userMuted = true;
      this.applyMasterGain();
      return true;
    }
    this.setMuted(!this.userMuted);
    return this.userMuted;
  }

  /**
   * Lazily initializes or resumes AudioContext on the first user gesture.
   * Never throws if Web Audio is blocked, unsupported, or suspended.
   */
  unlock(): void {
    if (typeof window === 'undefined') return;
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;

        const ctx = new AudioCtx();
        const master = ctx.createGain();
        master.gain.value = this.effectiveMuted ? 0 : 0.72;
        master.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = master;
        this.noiseBuffer = this.createNoiseBuffer(ctx, 1.0);
        this.initMagnetGraph(ctx, master);
        this.initAmbientGraph(ctx, master);
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {
          // Autoplay policy rejected resume until next gesture.
        });
      }
    } catch {
      // Gracefully stay silent when Web Audio is disabled by browser policy.
      this.ctx = null;
      this.masterGain = null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private initMagnetGraph(ctx: AudioContext, master: AudioNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 180;
    filter.Q.value = 2.4;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 62;

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 125;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;

    oscA.connect(filter);
    oscB.connect(subGain);
    subGain.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    oscA.start();
    oscB.start();

    this.magnetOscA = oscA;
    this.magnetOscB = oscB;
    this.magnetFilter = filter;
    this.magnetGain = gain;
  }

  private initAmbientGraph(ctx: AudioContext, master: AudioNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 140;
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    // Very soft low industrial foundry rumble + distant harmonic hum
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 46;

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 69;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.4;

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.28;
    lfoGain.gain.value = 34;

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    oscA.connect(filter);
    oscB.connect(subGain);
    subGain.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    oscA.start();
    oscB.start();
    lfo.start();

    this.ambientOscA = oscA;
    this.ambientOscB = oscB;
    this.ambientFilter = filter;
    this.ambientGain = gain;
    this.ambientLfo = lfo;
  }

  setAmbientState(active: boolean, overdrive: boolean, dangerRatio: number): void {
    if (
      !this.ctx ||
      this.ctx.state === 'closed' ||
      !this.ambientGain ||
      !this.ambientFilter ||
      !this.ambientOscA ||
      !this.ambientOscB ||
      !this.ambientLfo
    ) {
      return;
    }
    try {
      const t = this.ctx.currentTime;
      if (!active || this.effectiveMuted || this.ctx.state !== 'running') {
        this.ambientGain.gain.cancelScheduledValues(t);
        this.ambientGain.gain.setTargetAtTime(0, t, 0.12);
        return;
      }
      const d = Math.max(0, Math.min(1, dangerRatio));
      const baseFreq = overdrive ? 55 : 46 + d * 8;
      this.ambientOscA.frequency.setTargetAtTime(baseFreq, t, 0.25);
      this.ambientOscB.frequency.setTargetAtTime(
        overdrive ? baseFreq * 1.5 : baseFreq * 1.498,
        t,
        0.25
      );
      this.ambientFilter.frequency.setTargetAtTime(
        overdrive ? 260 : 125 + d * 95,
        t,
        0.22
      );
      this.ambientLfo.frequency.setTargetAtTime(overdrive ? 1.8 : 0.28 + d * 0.85, t, 0.25);
      this.ambientGain.gain.setTargetAtTime(overdrive ? 0.058 : 0.036 + d * 0.016, t, 0.25);
    } catch {
      // Ignore scheduling errors during suspension/teardown.
    }
  }

  suspend(): void {
    this.setMagnetHum(false, 0, 1);
    this.setAmbientState(false, false, 0);
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {
        // Ignore browser suspend errors.
      });
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended' && !this.effectiveMuted) {
      void this.ctx.resume().catch(() => {
        // Ignore autoplay rejection until next user gesture.
      });
    }
  }

  private ready(): AudioContext | null {
    if (this.effectiveMuted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') {
      return null;
    }
    return this.ctx;
  }

  playDrop(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    // Pneumatic jaw click
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, t);
    osc.frequency.exponentialRampToValueAtTime(115, t + 0.08);
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.1);

    // Subtle air hiss
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'highpass';
      bp.frequency.setValueAtTime(2100, t);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.045, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t, Math.random() * 0.4, 0.09);
    }
  }

  playClank(intensity: number, tier: number): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;

    const nowMs = performance.now();
    if (nowMs - this.lastClankTime < 42) return;
    this.lastClankTime = nowMs;

    const norm = Math.max(0.12, Math.min(1, intensity));
    const t = ctx.currentTime;
    const baseFreq = Math.max(110, 520 - tier * 46) * (0.94 + Math.random() * 0.12);

    // Dual inharmonic metallic partials
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g = ctx.createGain();
    osc1.type = 'triangle';
    osc2.type = 'square';
    osc1.frequency.setValueAtTime(baseFreq, t);
    osc1.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, t + 0.1);
    osc2.frequency.setValueAtTime(baseFreq * 2.41, t);
    osc2.frequency.exponentialRampToValueAtTime(baseFreq * 1.9, t + 0.06);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = baseFreq * 1.8;
    bp.Q.value = 3.2;

    g.gain.setValueAtTime(0.14 * norm, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

    osc1.connect(bp);
    osc2.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + 0.13);
    osc2.stop(t + 0.13);

    // Crisp transient scrape
    if (this.noiseBuffer && norm > 0.32) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const nbp = ctx.createBiquadFilter();
      nbp.type = 'bandpass';
      nbp.frequency.value = 1800 + Math.random() * 900;
      nbp.Q.value = 1.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.055 * norm, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      src.connect(nbp);
      nbp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t, Math.random() * 0.5, 0.05);
    }
  }

  playMerge(tier: number, combo: number): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    // Pitch rises cleanly with combo & tier
    const semitones = Math.min(20, combo * 2 + tier * 0.8);
    const root = 240 * Math.pow(2, semitones / 12);

    // Spark weld crackle
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2800 + tier * 200, t);
      hp.Q.value = 1.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.18, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      src.connect(hp);
      hp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t, Math.random() * 0.4, 0.16);
    }

    // Punchy anvil thump
    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(160 + tier * 8, t);
    thump.frequency.exponentialRampToValueAtTime(52, t + 0.16);
    tg.gain.setValueAtTime(0.32, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    thump.connect(tg);
    tg.connect(this.masterGain);
    thump.start(t);
    thump.stop(t + 0.19);

    // Ascending dual-note harmonic spark chime
    const notes = [root, root * 1.498];
    notes.forEach((freq, idx) => {
      const start = t + idx * 0.045;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.03, start + 0.22);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.22, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  playGoalClank(slotIndex: number, allComplete: boolean): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    const base = 330 * Math.pow(2, (slotIndex * 2 + (allComplete ? 3 : 0)) / 12);
    [base, base * 1.25, base * 1.5].forEach((freq, idx) => {
      const start = t + idx * 0.05;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.22, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.34);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(start);
      osc.stop(start + 0.36);
    });
  }

  setMagnetHum(
    active: boolean,
    pulledCount: number,
    batteryRatio: number,
    isRepel = false
  ): void {
    if (
      !this.ctx ||
      this.ctx.state === 'closed' ||
      !this.magnetGain ||
      !this.magnetOscA ||
      !this.magnetOscB ||
      !this.magnetFilter
    ) {
      return;
    }
    try {
      const t = this.ctx.currentTime;
      if (!active || this.effectiveMuted || this.ctx.state !== 'running') {
        this.magnetGain.gain.cancelScheduledValues(t);
        this.magnetGain.gain.setTargetAtTime(0, t, 0.025);
        return;
      }

      const boost = Math.min(3, pulledCount);
      const freq = (isRepel ? 88 : 60) + boost * 16 + (1 - batteryRatio) * 14;
      this.magnetOscA.frequency.setTargetAtTime(freq, t, 0.06);
      this.magnetOscB.frequency.setTargetAtTime(freq * (isRepel ? 1.5 : 2.02), t, 0.06);
      this.magnetFilter.frequency.setTargetAtTime((isRepel ? 340 : 220) + boost * 130, t, 0.08);
      this.magnetGain.gain.setTargetAtTime(0.11 + boost * 0.032, t, 0.05);
    } catch {
      // Ignore audio node errors during teardown/suspension.
    }
  }

  playBatteryLow(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    [0, 0.14].forEach((offset) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(920, t + offset);
      osc.frequency.setValueAtTime(640, t + offset + 0.055);
      g.gain.setValueAtTime(0.085, t + offset);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.11);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t + offset);
      osc.stop(t + offset + 0.12);
    });
  }

  playTitanWake(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    // Deep hydraulic sub-bass rumble sweep
    const rumble = ctx.createOscillator();
    const rg = ctx.createGain();
    rumble.type = 'sawtooth';
    rumble.frequency.setValueAtTime(42, t);
    rumble.frequency.exponentialRampToValueAtTime(96, t + 0.6);
    rumble.frequency.exponentialRampToValueAtTime(36, t + 1.65);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(160, t);
    lp.frequency.exponentialRampToValueAtTime(520, t + 0.55);
    lp.frequency.exponentialRampToValueAtTime(140, t + 1.65);

    rg.gain.setValueAtTime(0.001, t);
    rg.gain.linearRampToValueAtTime(0.36, t + 0.18);
    rg.gain.setValueAtTime(0.34, t + 0.65);
    rg.gain.exponentialRampToValueAtTime(0.001, t + 1.75);

    rumble.connect(lp);
    lp.connect(rg);
    rg.connect(this.masterGain);
    rumble.start(t);
    rumble.stop(t + 1.8);

    // Rising reactor turbine whine
    const whine = ctx.createOscillator();
    const wg = ctx.createGain();
    whine.type = 'triangle';
    whine.frequency.setValueAtTime(140, t);
    whine.frequency.exponentialRampToValueAtTime(880, t + 0.58);
    whine.frequency.exponentialRampToValueAtTime(440, t + 1.3);
    wg.gain.setValueAtTime(0.001, t);
    wg.gain.linearRampToValueAtTime(0.14, t + 0.45);
    wg.gain.exponentialRampToValueAtTime(0.001, t + 1.35);
    whine.connect(wg);
    wg.connect(this.masterGain);
    whine.start(t);
    whine.stop(t + 1.4);

    // Bin slam crash at t + 0.58s
    if (this.noiseBuffer) {
      const crash = ctx.createBufferSource();
      crash.buffer = this.noiseBuffer;
      const nlp = ctx.createBiquadFilter();
      nlp.type = 'lowpass';
      nlp.frequency.setValueAtTime(1600, t + 0.58);
      nlp.frequency.exponentialRampToValueAtTime(180, t + 1.28);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.001, t + 0.55);
      cg.gain.linearRampToValueAtTime(0.42, t + 0.59);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 1.35);
      crash.connect(nlp);
      nlp.connect(cg);
      cg.connect(this.masterGain);
      crash.start(t + 0.55, 0, 0.9);
    }

    // Heroic wake-up chord
    [220, 330, 440, 554.37].forEach((freq, i) => {
      const s = t + 0.62 + i * 0.04;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, s);
      g.gain.setValueAtTime(0.001, s);
      g.gain.linearRampToValueAtTime(0.13, s + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.95);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 1.0);
    });
  }

  playShake(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    for (let i = 0; i < 4; i++) {
      const offset = i * 0.055;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(95 + Math.random() * 55, t + offset);
      osc.frequency.exponentialRampToValueAtTime(48, t + offset + 0.08);
      g.gain.setValueAtTime(0.18, t + offset);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.09);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t + offset);
      osc.stop(t + offset + 0.1);
    }
  }

  playLaser(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1480, t);
    osc.frequency.exponentialRampToValueAtTime(135, t + 0.24);
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.28);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3200, t);
      bp.frequency.exponentialRampToValueAtTime(600, t + 0.18);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.16, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t, 0, 0.22);
    }
  }

  playWarningTick(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastWarningTime < 520) return;
    this.lastWarningTime = nowMs;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(760, t);
    g.gain.setValueAtTime(0.045, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.075);
  }

  playGameOver(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(280, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.65);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + 0.65);

    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.72);
  }

  playClick(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(280, t + 0.045);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  playUpgrade(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    [420, 560, 740].forEach((freq, idx) => {
      const s = t + idx * 0.05;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, s);
      g.gain.setValueAtTime(0.14, s);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.16);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 0.18);
    });
  }

  playPolarityFlip(isRepel: boolean): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    if (isRepel) {
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.exponentialRampToValueAtTime(520, t + 0.08);
    } else {
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(240, t + 0.08);
    }
    g.gain.setValueAtTime(0.13, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  playRustClean(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2600, t);
      bp.frequency.exponentialRampToValueAtTime(4800, t + 0.12);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.14, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t, Math.random() * 0.4, 0.15);
    }
    const chime = ctx.createOscillator();
    const cg = ctx.createGain();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(780, t);
    chime.frequency.exponentialRampToValueAtTime(1180, t + 0.1);
    cg.gain.setValueAtTime(0.09, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    chime.connect(cg);
    cg.connect(this.masterGain);
    chime.start(t);
    chime.stop(t + 0.14);
  }

  playVolatileTick(urgency: number): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const nowMs = performance.now();
    const gap = Math.max(180, 620 - urgency * 420);
    if (nowMs - this.lastVolatileTickTime < gap) return;
    this.lastVolatileTickTime = nowMs;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(840 + urgency * 360, t);
    g.gain.setValueAtTime(0.055 + urgency * 0.03, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  playVolatilePop(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;

    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sawtooth';
    thump.frequency.setValueAtTime(190, t);
    thump.frequency.exponentialRampToValueAtTime(42, t + 0.28);
    tg.gain.setValueAtTime(0.32, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    thump.connect(tg);
    tg.connect(this.masterGain);
    thump.start(t);
    thump.stop(t + 0.32);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, t);
      lp.frequency.exponentialRampToValueAtTime(240, t + 0.26);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.28, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      src.start(t, 0, 0.3);
    }
  }

  playCryoShatter(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    [1320, 1760, 2240, 2680].forEach((freq, i) => {
      const s = t + i * 0.025;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, s);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.65, s + 0.14);
      g.gain.setValueAtTime(0.09, s);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.16);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 0.18);
    });
  }

  playCrusherStep(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.16);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    g.gain.setValueAtTime(0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  playSlotUnlock(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    [392, 523.25, 659.25, 783.99].forEach((freq, idx) => {
      const s = t + idx * 0.045;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, s);
      g.gain.setValueAtTime(0.18, s);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.24);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 0.26);
    });
  }

  playVictoryFanfare(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    // Ascending heroic industrial brass/chime arpeggio
    const notes = [261.63, 329.63, 392.0, 523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const s = t + idx * 0.07;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx < 3 ? 'sawtooth' : 'triangle';

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, s);
      lp.frequency.exponentialRampToValueAtTime(650, s + 0.7);

      osc.frequency.setValueAtTime(freq, s);
      g.gain.setValueAtTime(0.001, s);
      g.gain.linearRampToValueAtTime(idx === notes.length - 1 ? 0.22 : 0.14, s + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, s + (idx >= 3 ? 0.95 : 0.45));

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 1.0);
    });
  }

  playOverchargeEnd(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(220, t + 0.14);
    g.gain.setValueAtTime(0.085, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  playHoldSwap(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    [320, 480].forEach((freq, i) => {
      const s = t + i * 0.04;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, s);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.15, s + 0.06);
      g.gain.setValueAtTime(0.11, s);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.075);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 0.085);
    });
  }

  playOverdriveStart(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    [220, 330, 440, 660].forEach((freq, idx) => {
      const s = t + idx * 0.042;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, s);
      lp.frequency.exponentialRampToValueAtTime(900, s + 0.42);
      osc.frequency.setValueAtTime(freq, s);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.04, s + 0.36);
      g.gain.setValueAtTime(0.001, s);
      g.gain.linearRampToValueAtTime(0.14, s + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.44);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 0.46);
    });
  }

  playAchievement(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const s = t + idx * 0.06;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, s);
      g.gain.setValueAtTime(0.001, s);
      g.gain.linearRampToValueAtTime(0.16, s + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.42);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 0.45);
    });
  }

  playClutchSave(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    [440, 587.33, 880].forEach((freq, idx) => {
      const s = t + idx * 0.045;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, s);
      g.gain.setValueAtTime(0.001, s);
      g.gain.linearRampToValueAtTime(0.15, s + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.24);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(s);
      osc.stop(s + 0.26);
    });
  }

  destroy(): void {
    this.setMagnetHum(false, 0, 1);
    this.setAmbientState(false, false, 0);
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        // Ignore close error on teardown.
      });
      this.ctx = null;
      this.masterGain = null;
      this.ambientOscA = null;
      this.ambientOscB = null;
      this.ambientFilter = null;
      this.ambientGain = null;
      this.ambientLfo = null;
    }
  }
}
