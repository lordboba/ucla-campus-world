// Procedural WebAudio for campus bicycles (classic bell + pedal click), e-scooters (chime + mode beep),
// and pedestrian knockdown bumps. Safe no-op when audio is muted or unavailable (Node tests).
import type { EngineLike } from './sounds.ts';

export class VehicleSounds {
  constructor(private readonly getEngine: () => EngineLike | null) {}

  private ready(): { ctx: BaseAudioContext; out: AudioNode; vol: number } | null {
    const e = this.getEngine();
    if (!e || e.muted) return null;
    const ctx = e.context, out = e.output;
    if (!ctx || !out) return null;
    const vol = e.getVolume('master') * e.getVolume('sfx');
    return vol > 0.001 ? { ctx, out, vol } : null;
  }

  /** Classic metallic two-tone bicycle bell (F while riding a bike). */
  bikeBell(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    for (const [delay, freq] of [[0, 2150], [0.11, 2420]] as const) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + delay);
      gain.gain.setValueAtTime(0.001, t + delay);
      gain.gain.exponentialRampToValueAtTime(0.14 * vol, t + delay + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + delay + 0.34);
      osc.connect(gain).connect(out);
      osc.start(t + delay);
      osc.stop(t + delay + 0.36);
    }
  }

  /** Electronic e-scooter chime / horn (F while riding a scooter). */
  scooterHorn(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180, t);
    osc.frequency.setValueAtTime(1480, t + 0.08);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(0.12 * vol, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.22);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.24);
  }

  /** Crisp ascending beep when switching scooter drive mode (Eco / Sport / Sport+). */
  modeBeep(tier: 0 | 1 | 2): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620 + tier * 240, t);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(0.09 * vol, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.14);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  /** Soft mechanical click on each bike pedal tap. */
  pedalClick(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, t);
    osc.frequency.exponentialRampToValueAtTime(95, t + 0.045);
    gain.gain.setValueAtTime(0.06 * vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.05);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.055);
  }

  /** Comical low thud when knocking down an NPC pedestrian. */
  knockdownBump(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.18);
    gain.gain.setValueAtTime(0.2 * vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  /** Throaty V8 exhaust pop + rev chirp on gear upshift. */
  v8Shift(perfect: boolean): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(perfect ? 115 : 88, t);
    osc.frequency.exponentialRampToValueAtTime(perfect ? 260 : 145, t + 0.14);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime((perfect ? 0.14 : 0.09) * vol, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  /** Mario Kart-style rising turbo boost pad whoosh. */
  boostPad(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, t);
    osc.frequency.exponentialRampToValueAtTime(1180, t + 0.28);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(0.14 * vol, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + 0.35);
  }

  /** Bright Mario Kart item-box pickup arpeggio. */
  itemBox(): void {
    const r = this.ready();
    if (!r) return;
    const { ctx: c, out, vol } = r;
    const t = c.currentTime;
    [523, 659, 784, 1046].forEach((freq, i) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + i * 0.05);
      gain.gain.setValueAtTime(0.001, t + i * 0.05);
      gain.gain.exponentialRampToValueAtTime(0.09 * vol, t + i * 0.05 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + i * 0.05 + 0.12);
      osc.connect(gain).connect(out);
      osc.start(t + i * 0.05);
      osc.stop(t + i * 0.05 + 0.14);
    });
  }
}
