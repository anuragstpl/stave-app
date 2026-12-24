// A small metronome for the music stand. Clicks are scheduled ahead on the audio clock,
// so the beat stays steady even while pages are being drawn.

export class Metronome {
  bpm = 100;
  beats = 4;
  running = false;
  onBeat: ((beat: number) => void) | null = null;
  private ctx: AudioContext | null = null;
  private next = 0;
  private beat = 0;
  private timer = 0;

  start(): void {
    if (this.running) return;
    try {
      this.ctx ??= new AudioContext();
    } catch {
      return;
    }
    void this.ctx.resume();
    this.running = true;
    this.beat = 0;
    this.next = this.ctx.currentTime + 0.08;
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  stop(): void {
    this.running = false;
    clearInterval(this.timer);
  }

  toggle(): boolean {
    if (this.running) this.stop();
    else this.start();
    return this.running;
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.running) return;
    while (this.next < ctx.currentTime + 0.12) {
      const at = this.next;
      const beat = this.beat;
      this.click(at, beat === 0);
      const delay = Math.max(0, (at - ctx.currentTime) * 1000);
      window.setTimeout(() => this.running && this.onBeat?.(beat), delay);
      this.next += 60 / this.bpm;
      this.beat = (this.beat + 1) % this.beats;
    }
  }

  private click(at: number, accent: boolean): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = accent ? 1660 : 1100;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(accent ? 0.9 : 0.6, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, at + 0.045);
    osc.connect(g).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.05);
  }
}

/** Tap tempo: the average of the last few gaps between taps. */
export class TapTempo {
  private taps: number[] = [];

  tap(now = performance.now()): number | null {
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 6) this.taps.shift();
    if (this.taps.length < 2) return null;
    const gaps = this.taps.slice(1).map((t, i) => t - this.taps[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    return Math.max(20, Math.min(300, Math.round(60000 / avg)));
  }
}
