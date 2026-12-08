// Sample-accurate Web Audio API Metronome (拍子機) with lookahead scheduler
import { sharedTrumpetSynth } from './trumpetSynth';

export type MetronomeSubdivision = 1 | 2 | 3 | 4; // 1=quarter, 2=eighth, 3=triplet, 4=sixteenth

export interface MetronomeOptions {
  bpm: number;
  beatsPerMeasure: number; // e.g., 2, 3, 4, 6
  subdivision: MetronomeSubdivision;
  accentFirstBeat: boolean;
  volume: number; // 0..1
}

export type BeatCallback = (beatIndex: number, subIndex: number, isAccent: boolean) => void;

/**
 * Play a crisp woodblock/click sound at an exact AudioContext time
 */
export function scheduleMetronomeClick(
  ctx: AudioContext,
  time: number,
  type: 'accent' | 'beat' | 'sub',
  volume = 0.75
): OscillatorNode {
  const safeTime = Math.max(ctx.currentTime, time);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  const freq = type === 'accent' ? 1480 : type === 'beat' ? 980 : 680;
  const amp =
    (type === 'accent' ? 0.55 : type === 'beat' ? 0.36 : 0.18) *
    Math.max(0, Math.min(1, volume));
  const dur = type === 'accent' ? 0.038 : type === 'beat' ? 0.032 : 0.022;

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, safeTime);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.55, safeTime + dur);

  gain.gain.setValueAtTime(0.0001, safeTime);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, amp), safeTime + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, safeTime + dur);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(safeTime);
  osc.stop(safeTime + dur + 0.005);
  return osc;
}

export class MetronomeEngine {
  private isRunning = false;
  private timerId: number | null = null;
  private nextTickTime = 0;
  private currentStep = 0;
  private options: MetronomeOptions = {
    bpm: 100,
    beatsPerMeasure: 4,
    subdivision: 1,
    accentFirstBeat: true,
    volume: 0.75,
  };
  private onBeat: BeatCallback | null = null;
  private uiTimeouts = new Set<number>();
  private scheduledClicks = new Set<OscillatorNode>();

  public configure(opts: Partial<MetronomeOptions>): void {
    this.options = { ...this.options, ...opts };
  }

  public setOnBeat(cb: BeatCallback | null): void {
    this.onBeat = cb;
  }

  public getRunning(): boolean {
    return this.isRunning;
  }

  public start(): void {
    if (this.isRunning) return;
    const ctx = sharedTrumpetSynth.getContext();
    this.isRunning = true;
    this.currentStep = 0;
    this.nextTickTime = ctx.currentTime + 0.05;

    this.scheduleLoop();
    this.timerId = window.setInterval(() => this.scheduleLoop(), 25);
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.uiTimeouts.forEach(id => window.clearTimeout(id));
    this.uiTimeouts.clear();
    // Silence clicks already scheduled inside the lookahead window
    this.scheduledClicks.forEach(osc => {
      try {
        osc.stop();
      } catch {
        // already stopped
      }
    });
    this.scheduledClicks.clear();
  }

  private scheduleLoop(): void {
    if (!this.isRunning) return;
    const ctx = sharedTrumpetSynth.getContext();
    const lookaheadSec = 0.12;

    while (this.nextTickTime < ctx.currentTime + lookaheadSec) {
      const { bpm, beatsPerMeasure, subdivision, accentFirstBeat, volume } = this.options;
      const totalSteps = beatsPerMeasure * subdivision;
      const stepInBar = this.currentStep % totalSteps;
      const beatIndex = Math.floor(stepInBar / subdivision);
      const subIndex = stepInBar % subdivision;
      const isMainBeat = subIndex === 0;
      const isAccent = isMainBeat && beatIndex === 0 && accentFirstBeat;

      const clickType = isAccent ? 'accent' : isMainBeat ? 'beat' : 'sub';
      const osc = scheduleMetronomeClick(ctx, this.nextTickTime, clickType, volume);
      this.scheduledClicks.add(osc);
      osc.onended = () => this.scheduledClicks.delete(osc);

      // Schedule visual beat callback synced to audio time
      const delayMs = Math.max(0, (this.nextTickTime - ctx.currentTime) * 1000);
      const cb = this.onBeat;
      if (cb) {
        const tid = window.setTimeout(() => {
          this.uiTimeouts.delete(tid);
          if (this.isRunning) {
            cb(beatIndex, subIndex, isAccent);
          }
        }, delayMs);
        this.uiTimeouts.add(tid);
      }

      const secondsPerSub = 60 / Math.max(30, Math.min(240, bpm)) / subdivision;
      this.nextTickTime += secondsPerSub;
      this.currentStep++;
    }
  }
}
