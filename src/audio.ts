// All sound is synthesised with Web Audio: no files. No text-to-speech either (the mic would hear it), so Dad and
// Grandma "speak" in mumbly gibberish made of formant-filtered buzzes.

import type { Mood } from './logic.ts';

export class Sound {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  engineOsc: OscillatorNode | null = null;
  engineOsc2: OscillatorNode | null = null;
  engineGain: GainNode | null = null;
  engineFilter: BiquadFilterNode | null = null;
  noise: AudioBuffer | null = null;
  muted = false;

  start(): void {
    if (this.ctx !== null) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor === undefined) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.7;
    this.master.connect(ctx.destination);
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    // Engine: two detuned saws through a low-pass, pitch follows speed.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 300;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = 'square';
    this.engineOsc.connect(this.engineFilter);
    this.engineOsc2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master !== null && this.ctx !== null) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  engine(speed: number, on: boolean): void {
    const { ctx, engineOsc, engineOsc2, engineGain, engineFilter } = this;
    if (ctx === null || engineOsc === null || engineOsc2 === null || engineGain === null || engineFilter === null) return;
    const t = ctx.currentTime;
    const f = 38 + speed * 2.6;
    engineOsc.frequency.setTargetAtTime(f, t, 0.15);
    engineOsc2.frequency.setTargetAtTime(f * 0.503, t, 0.15);
    engineFilter.frequency.setTargetAtTime(220 + speed * 18, t, 0.2);
    engineGain.gain.setTargetAtTime(on ? 0.05 + speed * 0.0015 : 0, t, 0.2);
  }

  private env(g: GainNode, t: number, a: number, peak: number, d: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  private tone(type: OscillatorType, freq: number, t: number, dur: number, peak: number, dest?: AudioNode): void {
    const { ctx, master } = this;
    if (ctx === null || master === null) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    this.env(g, t, 0.005, peak, dur);
    o.connect(g);
    g.connect(dest ?? master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noiseBurst(t: number, dur: number, peak: number, filter: BiquadFilterType, freq: number, sweepTo?: number): void {
    const { ctx, master, noise } = this;
    if (ctx === null || master === null || noise === null) return;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo !== undefined) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = 2;
    const g = ctx.createGain();
    this.env(g, t, 0.01, peak, dur);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.1);
  }

  /** Gibberish speech: a buzz through two vowel formants, one syllable per few letters. */
  mumble(text: string, who: 'dad' | 'grandma' | 'kid', mood: Mood = 'calm'): void {
    const { ctx, master } = this;
    if (ctx === null || master === null) return;
    const syllables = Math.max(2, Math.min(12, Math.round(text.replace(/[^a-z]/gi, '').length / 3.2)));
    const base = who === 'dad' ? 105 : who === 'grandma' ? 230 : 330;
    const angry = mood === 'snap' ? 1.45 : mood === 'angry' ? 1.2 : mood === 'soft' ? 0.9 : 1;
    const loud = mood === 'snap' ? 0.32 : 0.16;
    const syl = mood === 'snap' ? 0.15 : 0.11;
    const vowels: [number, number][] = [
      [730, 1090],
      [530, 1840],
      [300, 870],
      [570, 840],
      [270, 2290],
    ];
    let t = ctx.currentTime + 0.02;
    for (let i = 0; i < syllables; i++) {
      const dur = syl * (0.7 + Math.random() * 0.7);
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const f0 = base * angry * (0.9 + Math.random() * 0.25) * (i === syllables - 1 && text.includes('?') ? 1.25 : 1);
      o.frequency.setValueAtTime(f0, t);
      o.frequency.linearRampToValueAtTime(f0 * (0.92 + Math.random() * 0.12), t + dur);
      const [f1, f2] = vowels[Math.floor(Math.random() * vowels.length)] ?? [500, 1500];
      const mix = ctx.createGain();
      mix.gain.value = 1;
      for (const [ff, q, gain] of [
        [f1, 6, 1],
        [f2, 9, 0.5],
      ] as const) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = ff * (who === 'dad' ? 0.9 : 1.15);
        bp.Q.value = q;
        const g = ctx.createGain();
        g.gain.value = gain;
        o.connect(bp);
        bp.connect(g);
        g.connect(mix);
      }
      const env = ctx.createGain();
      this.env(env, t, 0.02, loud, dur);
      mix.connect(env);
      env.connect(master);
      o.start(t);
      o.stop(t + dur + 0.1);
      t += dur + 0.03 + (Math.random() < 0.2 ? 0.08 : 0);
    }
  }

  horn(): void {
    if (this.ctx === null) return;
    const t = this.ctx.currentTime;
    this.tone('square', 392, t, 0.18, 0.06);
    this.tone('square', 494, t, 0.18, 0.05);
    this.tone('square', 392, t + 0.24, 0.3, 0.06);
    this.tone('square', 494, t + 0.24, 0.3, 0.05);
  }

  /** The opening of "Jingle Bells" (James Lord Pierpont, 1857, public domain), on bells, with sleigh-bell shakes. */
  jingle(): void {
    if (this.ctx === null) return;
    const E = 659.25;
    const G = 783.99;
    const C = 523.25;
    const D = 587.33;
    const notes: [number, number][] = [
      [E, 1], [E, 1], [E, 2], [E, 1], [E, 1], [E, 2], [E, 1], [G, 1], [C, 1.5], [D, 0.5], [E, 4],
    ];
    const beat = 0.17;
    let t = this.ctx.currentTime + 0.05;
    for (const [f, d] of notes) {
      this.tone('sine', f, t, beat * d * 1.6, 0.16);
      this.tone('sine', f * 2.01, t, beat * d * 0.8, 0.05);
      this.tone('triangle', f / 2, t, beat * d, 0.05);
      this.noiseBurst(t, 0.08, 0.05, 'highpass', 6000);
      t += beat * d;
    }
  }

  screech(): void {
    if (this.ctx === null) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(t, 1.1, 0.25, 'bandpass', 2400, 1400);
    this.noiseBurst(t + 0.9, 0.9, 0.18, 'bandpass', 1800, 2600);
  }

  whooshThud(): void {
    if (this.ctx === null) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(t, 0.9, 0.3, 'bandpass', 400, 3000);
    this.tone('sine', 70, t + 1.05, 0.35, 0.5);
    this.noiseBurst(t + 1.05, 0.4, 0.3, 'lowpass', 600);
  }

  bump(): void {
    if (this.ctx === null) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 6; i++) this.tone('sine', 55 + Math.random() * 30, t + i * 0.22 + Math.random() * 0.08, 0.12, 0.25);
  }

  boop(): void {
    if (this.ctx === null) return;
    this.tone('triangle', 220, this.ctx.currentTime, 0.08, 0.05);
  }

  ding(): void {
    if (this.ctx === null) return;
    const t = this.ctx.currentTime;
    this.tone('sine', 1318, t, 0.25, 0.08);
    this.tone('sine', 1760, t + 0.08, 0.3, 0.06);
  }
}
