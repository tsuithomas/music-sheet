// Offline Web Audio API Expressive Bb Trumpet Synthesizer
// Uses acoustic trumpet harmonic spectrum (PeriodicWave), dynamic brass bell formant filter,
// subtle lip-tonguing attack transient, delayed vibrato, and procedural conservatory room reverb.

interface ActiveVoice {
  stop: (fadeOutSec?: number) => void;
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Create a custom PeriodicWave approximating acoustic Bb trumpet harmonic overtones
 */
function createTrumpetWave(ctx: AudioContext): PeriodicWave {
  // Real (cosine) and Imaginary (sine) coefficients for harmonics 0..12
  // Acoustic trumpet has strong 1st-5th harmonics with brassy upper partial presence
  const real = new Float32Array(13);
  const imag = new Float32Array([
    0,
    0.72,  // 1st (fundamental)
    1.0,   // 2nd (strong brass core)
    0.82,  // 3rd
    0.58,  // 4th
    0.38,  // 5th
    0.25,  // 6th
    0.16,  // 7th
    0.10,  // 8th
    0.06,  // 9th
    0.035, // 10th
    0.02,  // 11th
    0.01,  // 12th
  ]);
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

/**
 * Create a short, warm stereo room impulse response for subtle brass ambience
 */
function createRoomImpulse(ctx: AudioContext, durationSec = 0.75, decay = 3.2): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      const white = Math.random() * 2 - 1;
      // Warm low-pass damping of early/late reflections
      lp = lp * 0.65 + white * 0.35;
      data[i] = lp * env;
    }
  }
  return buffer;
}

/**
 * Create a short noise buffer for trumpet lip-tonguing onset ("chiff")
 */
function createChiffBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 0.04);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const env = Math.pow(1 - i / length, 2.2);
    data[i] = (Math.random() * 2 - 1) * env;
  }
  return buffer;
}

export class TrumpetSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private trumpetWave: PeriodicWave | null = null;
  private chiffBuffer: AudioBuffer | null = null;
  private activeVoices: Set<ActiveVoice> = new Set();
  private volume = 0.75;

  public getContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      // Soft dynamics compressor so chords/trios never clip
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.12;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.86;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.22;

      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = createRoomImpulse(this.ctx);

      this.dryGain.connect(compressor);
      this.convolver.connect(this.wetGain);
      this.wetGain.connect(compressor);
      compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.trumpetWave = createTrumpetWave(this.ctx);
      this.chiffBuffer = createChiffBuffer(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  /**
   * Schedule a trumpet note at exact AudioContext time
   */
  public scheduleNote(
    midiPitch: number,
    startTime: number,
    durationSec: number,
    velocity = 0.82
  ): void {
    const ctx = this.getContext();
    if (!this.dryGain || !this.convolver || !this.trumpetWave || !this.chiffBuffer) return;

    const safeStart = Math.max(ctx.currentTime, startTime);
    const safeDur = Math.max(0.06, durationSec);
    const freq = midiToFreq(midiPitch);

    // Primary trumpet harmonic oscillator + slightly detuned companion for brass richness
    const osc1 = ctx.createOscillator();
    osc1.setPeriodicWave(this.trumpetWave);
    osc1.frequency.setValueAtTime(freq, safeStart);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(freq, safeStart);
    osc2.detune.setValueAtTime(4.5, safeStart);

    const osc1Gain = ctx.createGain();
    osc1Gain.gain.value = 0.78;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.22;

    // Brass bell formant filter (bright bloom on attack, warm sustain)
    const lpFilter = ctx.createBiquadFilter();
    lpFilter.type = 'lowpass';
    lpFilter.Q.value = 2.4;

    const baseCutoff = Math.min(4800, Math.max(950, freq * 3.8));
    const peakCutoff = Math.min(7200, freq * 7.2);
    const attackSec = Math.min(0.042, safeDur * 0.28);

    lpFilter.frequency.setValueAtTime(Math.max(420, freq * 1.4), safeStart);
    lpFilter.frequency.exponentialRampToValueAtTime(peakCutoff, safeStart + attackSec);
    lpFilter.frequency.exponentialRampToValueAtTime(
      baseCutoff,
      safeStart + Math.min(safeDur * 0.65, attackSec + 0.18)
    );

    // Subtle brass body formant resonance around ~1.25 kHz
    const formant = ctx.createBiquadFilter();
    formant.type = 'peaking';
    formant.frequency.value = 1250;
    formant.Q.value = 1.6;
    formant.gain.value = 3.2;

    // Amplitude envelope with realistic tongued attack & clean release
    const ampGain = ctx.createGain();
    const peakAmp = 0.26 * velocity;
    const sustainAmp = peakAmp * 0.82;
    const releaseSec = Math.min(0.08, Math.max(0.035, safeDur * 0.15));
    const noteEnd = safeStart + safeDur;

    ampGain.gain.setValueAtTime(0.0001, safeStart);
    ampGain.gain.linearRampToValueAtTime(peakAmp, safeStart + Math.min(0.03, attackSec));
    ampGain.gain.linearRampToValueAtTime(
      sustainAmp,
      safeStart + Math.min(safeDur * 0.4, 0.12)
    );
    ampGain.gain.setValueAtTime(sustainAmp, Math.max(safeStart + 0.04, noteEnd - releaseSec));
    ampGain.gain.exponentialRampToValueAtTime(0.0001, noteEnd + 0.025);

    // Subtle delayed vibrato for sustained notes (> 0.45s)
    let vibratoOsc: OscillatorNode | null = null;
    if (safeDur > 0.45) {
      vibratoOsc = ctx.createOscillator();
      vibratoOsc.type = 'sine';
      vibratoOsc.frequency.value = 5.2;

      const vibratoGain = ctx.createGain();
      vibratoGain.gain.setValueAtTime(0, safeStart);
      vibratoGain.gain.setValueAtTime(0, safeStart + 0.26);
      vibratoGain.gain.linearRampToValueAtTime(freq * 0.0055, safeStart + Math.min(safeDur * 0.7, 0.65));

      vibratoOsc.connect(vibratoGain);
      vibratoGain.connect(osc1.frequency);
      vibratoGain.connect(osc2.frequency);
      vibratoOsc.start(safeStart);
      vibratoOsc.stop(noteEnd + 0.04);
    }

    // Subtle lip-tonguing breath chiff at onset
    const chiffSrc = ctx.createBufferSource();
    chiffSrc.buffer = this.chiffBuffer;
    const chiffFilter = ctx.createBiquadFilter();
    chiffFilter.type = 'bandpass';
    chiffFilter.frequency.value = Math.min(3200, Math.max(900, freq * 2.5));
    chiffFilter.Q.value = 1.8;
    const chiffGain = ctx.createGain();
    chiffGain.gain.value = 0.055 * velocity;

    chiffSrc.connect(chiffFilter);
    chiffFilter.connect(chiffGain);
    chiffGain.connect(this.dryGain);
    chiffSrc.start(safeStart);

    // Wire oscillator graph
    osc1.connect(osc1Gain);
    osc2.connect(osc2Gain);
    osc1Gain.connect(lpFilter);
    osc2Gain.connect(lpFilter);
    lpFilter.connect(formant);
    formant.connect(ampGain);

    ampGain.connect(this.dryGain);
    ampGain.connect(this.convolver);

    osc1.start(safeStart);
    osc2.start(safeStart);
    osc1.stop(noteEnd + 0.04);
    osc2.stop(noteEnd + 0.04);

    const voice: ActiveVoice = {
      stop: (fadeOutSec = 0.025) => {
        try {
          const now = ctx.currentTime;
          ampGain.gain.cancelScheduledValues(now);
          ampGain.gain.setValueAtTime(Math.max(0.0001, ampGain.gain.value), now);
          ampGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeOutSec);
          osc1.stop(now + fadeOutSec + 0.01);
          osc2.stop(now + fadeOutSec + 0.01);
          vibratoOsc?.stop(now + fadeOutSec + 0.01);
          chiffSrc.stop(now + fadeOutSec + 0.01);
        } catch {
          // Already stopped
        }
      },
    };

    this.activeVoices.add(voice);
    osc1.onended = () => {
      this.activeVoices.delete(voice);
    };
  }

  public stopAll(): void {
    this.activeVoices.forEach(v => v.stop(0.025));
    this.activeVoices.clear();
  }
}

export const sharedTrumpetSynth = new TrumpetSynth();
