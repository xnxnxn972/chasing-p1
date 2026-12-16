import { VOICE } from '../../data/recapVoice';
import type { Timeline } from './recapScenes';

/**
 * The recap's sound: an original 140 bpm score synthesised live (start-light
 * beeps, a drop at lights out, a breakdown for the turning point, hits on the
 * title) plus Terry's pre-recorded lines. Everything is scheduled on ONE
 * AudioContext clock, and the picture reads its time from that clock, so the
 * voice cannot drift from the scene it belongs to.
 *
 * The AudioContext must be created inside the click that opened the recap
 * (see recapContext.ts) or Safari keeps it suspended.
 */
type Bus = { out: GainNode; verb: ConvolverNode; voice: GainNode; master: GainNode; speaker: GainNode };
type Ev = { t: number; fn: (w: number, b: Bus) => void };

const CH = [[62, 65, 69], [58, 62, 65], [65, 69, 72], [60, 64, 67]];
const ROOT = [38, 34, 41, 36];
const mf = (m: number) => 440 * 2 ** ((m - 69) / 12);

export class RecapAudio {
  private noise: AudioBuffer;
  private impulse: AudioBuffer;
  private clips = new Map<string, AudioBuffer>();
  private bus: Bus | null = null;
  private timer: number | null = null;
  private events: Ev[] = [];
  private idx = 0;
  private t0 = 0;
  private from = 0;
  private muted = false;
  /**
   * Everything the player hears, as a stream, for recording the clip. Muting
   * only turns the speaker down, so a muted viewing still records with sound.
   */
  private recDest: MediaStreamAudioDestinationNode | null = null;

  constructor(private ac: AudioContext) {
    this.noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.impulse = ac.createBuffer(2, Math.round(ac.sampleRate * 2.2), ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = this.impulse.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2.6;
    }
    try {
      this.recDest = ac.createMediaStreamDestination();
    } catch {
      this.recDest = null;
    }
  }

  /** The mix as an audio stream, or null where the browser cannot provide one. */
  get recordStream(): MediaStream | null {
    return this.recDest?.stream ?? null;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.bus) this.bus.speaker.gain.setTargetAtTime(m ? 0 : 1, this.ac.currentTime, 0.02);
  }

  /** Fetches and decodes the clips; a clip that fails is simply not spoken. */
  async load(keys: string[]): Promise<void> {
    const base = import.meta.env.BASE_URL + 'voice/';
    await Promise.all(
      keys.map(async (k) => {
        if (this.clips.has(k)) return;
        try {
          const ab = await (await fetch(base + k + '.mp3')).arrayBuffer();
          this.clips.set(k, await this.ac.decodeAudioData(ab));
        } catch {
          /* missing clip: the caption still shows */
        }
      })
    );
  }

  get running(): boolean {
    return this.ac.state === 'running';
  }

  /** Seconds into the recap, from the audio clock; null when nothing is playing. */
  clock(): number | null {
    if (!this.bus || this.ac.state !== 'running') return null;
    return this.from + Math.max(0, this.ac.currentTime - this.t0);
  }

  start(from: number, tl: Timeline): void {
    this.stop();
    void this.ac.resume();
    this.bus = this.makeBus();
    this.events = this.score(tl);
    for (const q of tl.cues) this.events.push({ t: q.t, fn: (w, b) => this.playClip(q.clip, w, b, 0) });
    this.events.sort((a, b) => a.t - b.t);
    this.from = from;
    this.t0 = this.ac.currentTime + 0.1;
    this.idx = this.events.findIndex((e) => e.t >= from - 0.01);
    if (this.idx < 0) this.idx = this.events.length;
    for (const q of tl.cues) {
      const into = from - q.t;
      if (into > 0.02 && into < q.len - 0.1) this.playClip(q.clip, this.t0, this.bus, into);
    }
    this.tick();
    this.timer = window.setInterval(() => this.tick(), 25);
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    const b = this.bus;
    this.bus = null;
    if (b) {
      b.master.gain.setTargetAtTime(0, this.ac.currentTime, 0.03);
      window.setTimeout(() => b.master.disconnect(), 300);
    }
  }

  close(): void {
    this.stop();
    window.setTimeout(() => void this.ac.close().catch(() => undefined), 400);
  }

  private tick(): void {
    const b = this.bus;
    if (!b) return;
    const now = this.ac.currentTime, horizon = now - this.t0 + this.from + 0.3;
    while (this.idx < this.events.length && this.events[this.idx].t <= horizon) {
      const e = this.events[this.idx++], w = this.t0 + e.t - this.from;
      if (w >= now - 0.03) e.fn(Math.max(w, now + 0.005), b);
    }
  }

  private makeBus(): Bus {
    const ac = this.ac;
    const master = ac.createGain();
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3;
    const speaker = ac.createGain(); speaker.gain.value = this.muted ? 0 : 1;
    master.connect(comp); comp.connect(speaker); speaker.connect(ac.destination);
    if (this.recDest) comp.connect(this.recDest);
    const out = ac.createGain(); out.gain.value = 0.5; out.connect(master);
    const verb = ac.createConvolver(); verb.buffer = this.impulse;
    const vg = ac.createGain(); vg.gain.value = 0.22; verb.connect(vg); vg.connect(out);
    const voice = ac.createGain(); voice.gain.value = 1.15; voice.connect(master);
    return { out, verb, voice, master, speaker };
  }

  private playClip(key: string, w: number, b: Bus, into: number): void {
    const buf = this.clips.get(key), v = VOICE[key];
    if (!buf || !v) return;
    const s = this.ac.createBufferSource();
    s.buffer = buf; s.connect(b.voice);
    const off = v.start + into, len = Math.max(0.05, v.end - off);
    s.start(w, off, len);
    { const g = b.out.gain; g.setTargetAtTime(0.18, w, 0.04); g.setTargetAtTime(0.5, w + len, 0.2); }
  }

  // ---------- instruments ----------
  private env(w: number, peak: number, att: number, dec: number): GainNode {
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.0001, w); g.gain.exponentialRampToValueAtTime(peak, w + att); g.gain.exponentialRampToValueAtTime(0.0001, w + att + dec);
    return g;
  }
  private kick(w: number, b: Bus, peak = 1) {
    const o = this.ac.createOscillator(), g = this.env(w, peak, 0.004, 0.36);
    o.frequency.setValueAtTime(165, w); o.frequency.exponentialRampToValueAtTime(42, w + 0.14);
    o.connect(g); g.connect(b.out); o.start(w); o.stop(w + 0.42);
  }
  private hit(w: number, b: Bus, type: BiquadFilterType, f: number, q: number, peak: number, dec: number, verb = false) {
    const s = this.ac.createBufferSource(); s.buffer = this.noise;
    const fl = this.ac.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = this.env(w, peak, 0.002, dec);
    s.connect(fl); fl.connect(g); g.connect(b.out); if (verb) g.connect(b.verb);
    s.start(w); s.stop(w + dec + 0.05);
  }
  private tone(w: number, b: Bus, type: OscillatorType, f: number, dur: number, peak: number, cut: number, att = 0.005, detune = 0, verb = false) {
    const o = this.ac.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune;
    const fl = this.ac.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = cut;
    const g = this.env(w, peak, att, dur);
    o.connect(fl); fl.connect(g); g.connect(b.out); if (verb) g.connect(b.verb);
    o.start(w); o.stop(w + att + dur + 0.05);
  }
  private snare(w: number, b: Bus, p = 0.5) { this.hit(w, b, 'bandpass', 1800, 0.8, p, 0.17, true); this.tone(w, b, 'triangle', 190, 0.07, p * 0.5, 4000); }
  private crash(w: number, b: Bus) { this.hit(w, b, 'highpass', 4500, 0.5, 0.26, 1.6, true); }
  private boom(w: number, b: Bus) {
    const o = this.ac.createOscillator(), g = this.env(w, 0.95, 0.005, 1.3);
    o.frequency.setValueAtTime(80, w); o.frequency.exponentialRampToValueAtTime(26, w + 1.2);
    o.connect(g); g.connect(b.out); o.start(w); o.stop(w + 1.4); this.crash(w, b);
  }
  private riser(w: number, b: Bus, dur: number) {
    const s = this.ac.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const fl = this.ac.createBiquadFilter(); fl.type = 'bandpass'; fl.Q.value = 3;
    fl.frequency.setValueAtTime(350, w); fl.frequency.exponentialRampToValueAtTime(7000, w + dur);
    const g = this.ac.createGain(); g.gain.setValueAtTime(0.0001, w); g.gain.exponentialRampToValueAtTime(0.22, w + dur); g.gain.exponentialRampToValueAtTime(0.0001, w + dur + 0.08);
    s.connect(fl); fl.connect(g); g.connect(b.out); s.start(w); s.stop(w + dur + 0.1);
  }

  /** The score, laid out on this career's own scene edges. */
  private score(tl: Timeline): Ev[] {
    const ev: Ev[] = [], add = (t: number, fn: Ev['fn']) => ev.push({ t, fn });
    const { h, t: tt, p } = tl.edges, T = tl.T;
    const b = 60 / 140, bar = 4 * b;
    for (let i = 0; i < 5; i++) add(0.15 + 0.28 * i, (w, B) => { this.tone(w, B, 'square', mf(74), 0.14, 0.09, 4000); this.tone(w, B, 'sine', mf(74), 0.18, 0.3, 5000); this.kick(w, B, 0.5 + i * 0.1); });
    add(0.02, (w, B) => [38, 50].forEach((m) => this.tone(w, B, 'sawtooth', mf(m), 1.6, 0.12, 900, 0.3, 0, true)));
    add(0.3, (w, B) => this.riser(w, B, 1.4));
    const groove = (t0: number, t1: number, o: { arp?: number; stab?: boolean; pad?: boolean; hi?: boolean } = {}) => {
      for (let t = t0, k = 0; t < t1 - 0.01; t += b / 4, k++) {
        const beat = Math.floor(k / 4), sub = k % 4, ci = ((Math.floor((t - 1.72) / bar + 1e-6) % 4) + 4) % 4, ch = CH[ci], root = ROOT[ci];
        if (sub === 0) { add(t, (w, B) => this.kick(w, B)); if (beat % 2 === 1) add(t, (w, B) => this.snare(w, B)); }
        if (sub % 2 === 0) add(t, (w, B) => this.hit(w, B, 'highpass', 7600, 0.7, 0.1, 0.04));
        if (sub % 2 === 0) add(t, (w, B) => this.tone(w, B, 'sawtooth', mf(root + (sub === 2 ? 12 : 0)), 0.18, 0.26, 420));
        if (o.arp !== undefined && t >= o.arp) add(t, (w, B) => this.tone(w, B, 'square', mf(ch[k % 3] + 12 + (o.hi ? 12 : 0)), 0.09, 0.045, 3000));
        if (o.stab && sub === 2) add(t, (w, B) => ch.forEach((m) => this.tone(w, B, 'sawtooth', mf(m), 0.14, 0.05, 2600)));
        if (o.pad && sub === 0 && beat % 4 === 0) add(t, (w, B) => ch.forEach((m, j) => [-9, 0, 9].forEach((d) => this.tone(w, B, 'sawtooth', mf(m), bar * 0.9, 0.022, 1400, 0.2, d + j, true))));
      }
    };
    add(1.72, (w, B) => this.boom(w, B));
    groove(1.72, h, { arp: 1.72 });
    for (let t = h; t < tt - 0.01; t += bar) {
      const ch = CH[((Math.floor((t - 1.72) / bar + 1e-6) % 4) + 4) % 4];
      add(t, (w, B) => ch.forEach((m, j) => [-9, 0, 9].forEach((d) => this.tone(w, B, 'sawtooth', mf(m), bar * 0.95, 0.03, 1200, 0.3, d + j, true))));
      add(t, (w, B) => this.kick(w, B, 0.8)); add(t + b * 0.6, (w, B) => this.kick(w, B, 0.55));
    }
    add(tt - 1.2, (w, B) => this.riser(w, B, 1.2));
    for (let t = tt - 0.7, k = 0; t < tt - 0.02; t += b / 4, k++) add(t, (w, B) => this.snare(w, B, 0.15 + k * 0.03));
    add(tt, (w, B) => { this.crash(w, B); this.kick(w, B); });
    groove(tt, p - 0.3, { arp: tt, stab: true, hi: true });
    add(p - 1.2, (w, B) => this.riser(w, B, 1.2));
    add(p, (w, B) => this.boom(w, B));
    groove(p, T - 0.7, { arp: p, stab: true, pad: true });
    add(T - 0.7, (w, B) => { this.boom(w, B); [50, 57, 62, 65, 69].forEach((m) => this.tone(w, B, 'sawtooth', mf(m), 1.2, 0.06, 2000, 0.01, 0, true)); });
    return ev;
  }
}
