// Score playback engine synced with Verovio timemap, printed measure numbers,
// MusicXML repeat/volta expansion, TrumpetSynth, and Metronome clicks
import { VerovioInstance } from '../music/verovio';
import { sharedTrumpetSynth } from './trumpetSynth';
import { scheduleMetronomeClick } from './metronome';

export interface PlayableNote {
  noteId: string;
  midiPitch: number;
  startQstamp: number;
  endQstamp: number;
  measureNumber: number; // Printed measure number
  /** Extended end time (in quarter notes) across any tied continuation notes */
  audioEndQstamp?: number;
  /** True when this notehead is the 2nd+ note of a same-pitch tie and should not re-articulate */
  isTiedContinuation?: boolean;
}

export interface MeasurePoint {
  measureNumber: number; // Printed start measure number (e.g. 1 or 9)
  endMeasureNumber: number; // Printed end measure number (e.g. 8 for 1-8 multi-measure rest)
  label: string; // e.g. "第 1–8 小節" or "第 9 小節"
  measureId: string;
  startQstamp: number; // First playback occurrence in expanded timeline
}

interface TimelineMeasureSlot {
  measureNumber: number;
  label: string;
  startQstamp: number;
  endQstamp: number;
}

export interface PlaybackScore {
  notes: PlayableNote[];
  measures: MeasurePoint[];
  timelineMeasures: TimelineMeasureSlot[];
  noteStartById: Record<string, number>;
  measureStartById: Record<string, number>;
  totalQstamp: number;
  hasRepeats: boolean;
}

interface MeasureRepeatInfo {
  forward: boolean;
  backward: boolean;
  times: number;
  endings: number[]; // e.g. [1] or [2]
}

/**
 * Identify note IDs in MusicXML that are tied continuations of an immediately preceding
 * same-pitch note: standard <tie>/<tied> elements as well as OCR-encoded same-pitch <slur>
 * pairs between adjacent notes in the same voice.
 */
export function parseTiedContinuationIds(xml: string): Set<string> {
  const result = new Set<string>();
  if (!xml) return result;

  const partRegex = /<part\b[^>]*>([\s\S]*?)<\/part>/gi;
  const parts: string[] = [];
  for (const pm of xml.matchAll(partRegex)) { parts.push(pm[1]); }
  if (parts.length === 0) parts.push(xml);

  const noteRegex = /<note\b([^>]*)>([\s\S]*?)<\/note>/gi;

  for (const partBody of parts) {
    const prevByVoice = new Map<string, { pitchKey: string; tieStart: boolean; slurStart: boolean }>();

    for (const nm of partBody.matchAll(noteRegex)) {
      const attrs = nm[1];
      const body = nm[2];

      if (/<grace\b/i.test(body)) continue;

      const voiceMatch = body.match(/<voice>\s*([^<]+?)\s*<\/voice>/i);
      const voice = voiceMatch ? voiceMatch[1].trim() : '1';

      if (/<rest\b/i.test(body)) {
        prevByVoice.delete(voice);
        continue;
      }

      const stepMatch = body.match(/<step>\s*([A-G])\s*<\/step>/i);
      const octMatch = body.match(/<octave>\s*(-?\d+)\s*<\/octave>/i);
      if (!stepMatch || !octMatch) continue;

      const alterMatch = body.match(/<alter>\s*(-?\d+(?:\.\d+)?)\s*<\/alter>/i);
      const pitchKey = `${stepMatch[1].toUpperCase()}:${alterMatch ? alterMatch[1] : '0'}:${octMatch[1]}`;

      const idMatch = attrs.match(/\b(?:xml:)?id="([^"]+)"/i);
      const noteId = idMatch ? idMatch[1] : '';

      const tieStart = /<(?:tie|tied)\b[^>]*type="start"/i.test(body);
      const tieStop = /<(?:tie|tied)\b[^>]*type="stop"/i.test(body);
      const slurStart = /<slur\b[^>]*type="start"/i.test(body);
      const slurStop = /<slur\b[^>]*type="stop"/i.test(body);
      const isChord = /<chord\b/i.test(body);

      const prev = prevByVoice.get(voice);
      const sameAsPrev = prev !== undefined && prev.pitchKey === pitchKey;

      if (noteId) {
        const isTied = tieStop || (sameAsPrev && (prev.tieStart || (prev.slurStart && slurStop)));
        if (isTied) {
          result.add(noteId);
        }
      }

      if (!isChord) {
        prevByVoice.set(voice, { pitchKey, tieStart, slurStart });
      }
    }
  }

  return result;
}

/**
 * Merge tied continuation notes onto their root note's `audioEndQstamp` so playback sustains
 * continuously without re-articulating, while keeping every visual PlayableNote intact for
 * SVG notehead highlighting.
 */
export function mergeTiedNotes(
  notes: PlayableNote[],
  tiedContinuationIds: Set<string>
): PlayableNote[] {
  const activeChainByPitch = new Map<number, PlayableNote[]>();

  for (const note of notes) {
    const chain = activeChainByPitch.get(note.midiPitch);
    const root = chain?.[0];
    const rootEnd = root ? (root.audioEndQstamp ?? root.endQstamp) : -Infinity;
    const gap = note.startQstamp - rootEnd;

    if (
      tiedContinuationIds.has(note.noteId) &&
      chain &&
      root &&
      gap >= -0.02 &&
      gap <= 0.06
    ) {
      const chainEnd = Math.max(rootEnd, note.endQstamp);
      for (const n of chain) {
        n.audioEndQstamp = chainEnd;
      }
      note.audioEndQstamp = chainEnd;
      note.isTiedContinuation = true;
      chain.push(note);
    } else {
      note.audioEndQstamp = note.endQstamp;
      note.isTiedContinuation = false;
      activeChainByPitch.set(note.midiPitch, [note]);
    }
  }

  return notes;
}

/**
 * Parse repeat barlines (<repeat>) and 1st/2nd endings (<ending>) from the first <part> of MusicXML,
 * keyed by printed measure number.
 */
function parseRepeatMap(xml: string): { map: Map<number, MeasureRepeatInfo>; hasRepeats: boolean } {
  const map = new Map<number, MeasureRepeatInfo>();
  if (!xml || !xml.includes('<repeat')) {
    return { map, hasRepeats: false };
  }

  const partMatch = xml.match(/<part\s+id="[^"]+"[^>]*>([\s\S]*?)<\/part>/i);
  if (!partMatch) return { map, hasRepeats: false };

  let activeEndings: number[] = [];
  let hasRepeats = false;

  const measureRegex = /<measure\b[^>]*number="([^"]+)"[^>]*>([\s\S]*?)<\/measure>/gi;
  for (const m of partMatch[1].matchAll(measureRegex)) {
    const num = parseInt(m[1], 10);
    if (Number.isNaN(num)) continue;
    const body = m[2];

    const forward = /<repeat\b[^>]*direction="forward"/i.test(body);
    const backMatch = body.match(/<repeat\b[^>]*direction="backward"[^>]*>/i);
    const backward = !!backMatch;
    if (forward || backward) hasRepeats = true;

    let times = 2;
    if (backMatch) {
      const timesMatch = backMatch[0].match(/times="(\d+)"/i);
      if (timesMatch) times = Math.max(2, parseInt(timesMatch[1], 10));
    }

    // Track ending start tags in this measure
    for (const e of body.matchAll(/<ending\b[^>]*>/gi)) {
      const tag = e[0];
      const typeMatch = tag.match(/type="([^"]+)"/i);
      const numMatch = tag.match(/number="([^"]+)"/i);
      const type = typeMatch ? typeMatch[1].toLowerCase() : '';
      if (type === 'start' && numMatch) {
        activeEndings = numMatch[1]
          .split(/[,\s]+/)
          .map(s => parseInt(s, 10))
          .filter(n => !Number.isNaN(n));
      }
    }

    const endingsForThisMeasure = [...activeEndings];

    // Track ending stop/discontinue tags at end of this measure
    for (const e of body.matchAll(/<ending\b[^>]*>/gi)) {
      const typeMatch = e[0].match(/type="([^"]+)"/i);
      const type = typeMatch ? typeMatch[1].toLowerCase() : '';
      if (type === 'stop' || type === 'discontinue') {
        activeEndings = [];
      }
    }

    map.set(num, {
      forward,
      backward,
      times,
      endings: endingsForThisMeasure,
    });
  }

  return { map, hasRepeats };
}

/**
 * Unroll visual measure indices [0..count-1] according to MusicXML repeat barlines & 1st/2nd endings.
 */
function expandMeasureOrder(
  visualMeasures: Array<{ printedNumber: number; endPrintedNumber: number }>,
  repeatMap: Map<number, MeasureRepeatInfo>
): number[] {
  const count = visualMeasures.length;
  if (count === 0) return [];

  // Map each visual measure index to aggregated repeat info across its printed range
  const infos: MeasureRepeatInfo[] = visualMeasures.map(vm => {
    let forward = false;
    let backward = false;
    let times = 2;
    const endingSet = new Set<number>();

    for (let n = vm.printedNumber; n <= vm.endPrintedNumber; n++) {
      const info = repeatMap.get(n);
      if (!info) continue;
      if (info.forward) forward = true;
      if (info.backward) {
        backward = true;
        times = Math.max(times, info.times);
      }
      info.endings.forEach(e => endingSet.add(e));
    }
    return { forward, backward, times, endings: Array.from(endingSet) };
  });

  // Precompute which backward repeat owns each measure index (for 1st-ending skipping)
  const order: number[] = [];
  const passCountByBackIdx = new Map<number, number>();
  let repeatStartIdx = 0;
  let i = 0;
  const maxSteps = Math.max(count * 6, 400);

  // Helper to find the next backward repeat at or after idx (before any new forward repeat)
  const findOwningBackwardIdx = (idx: number): number => {
    for (let k = idx; k < count; k++) {
      if (k > idx && infos[k].forward) return -1;
      if (infos[k].backward) return k;
    }
    return -1;
  };

  while (i < count && order.length < maxSteps) {
    const info = infos[i];

    if (info.forward) {
      repeatStartIdx = i;
    }

    // Check if we should skip a 1st-ending measure on a later pass
    const owningBack = findOwningBackwardIdx(i);
    const currentPass = owningBack !== -1 ? (passCountByBackIdx.get(owningBack) ?? 0) + 1 : 1;

    if (
      owningBack !== -1 &&
      currentPass > 1 &&
      info.endings.length > 0 &&
      !info.endings.includes(currentPass)
    ) {
      // Skip this volta (e.g. 1st ending on 2nd pass)
      i++;
      continue;
    }

    order.push(i);

    if (info.backward) {
      const completedPasses = (passCountByBackIdx.get(i) ?? 0) + 1;
      passCountByBackIdx.set(i, completedPasses);

      if (completedPasses < info.times) {
        i = repeatStartIdx;
        continue;
      } else {
        // Done repeating this section; subsequent bare backward repeats start after this bar
        repeatStartIdx = i + 1;
      }
    }

    i++;
  }

  return order;
}

/**
 * Extract playable notes and measure map from the currently loaded Verovio toolkit,
 * using real printed measure numbers (handling multi-measure rests) and expanding MusicXML repeats.
 */
export function buildPlaybackScore(tk: VerovioInstance, xml?: string): PlaybackScore {
  const timemap = tk.renderToTimemap({ includeMeasures: true, includeRests: true });

  interface VisualMeasure {
    measureId: string;
    printedNumber: number;
    endPrintedNumber: number;
    visualStartQ: number;
    visualEndQ: number;
    notes: Array<{
      noteId: string;
      midiPitch: number;
      relStartQ: number;
      durationQ: number;
    }>;
  }

  const visualMeasures: VisualMeasure[] = [];
  const openNotes = new Map<
    string,
    { startQ: number; visualMeasureIdx: number; midiPitch: number }
  >();

  let currentVisualIdx = -1;
  let maxVisualQ = 0;

  for (const entry of timemap) {
    const q = typeof entry.qstamp === 'number' ? entry.qstamp : 0;
    if (q > maxVisualQ) maxVisualQ = q;

    if (entry.measureOn) {
      if (currentVisualIdx >= 0) {
        visualMeasures[currentVisualIdx].visualEndQ = q;
      }

      let printedNum = visualMeasures.length + 1;
      try {
        const attr = tk.getElementAttr(entry.measureOn);
        const parsed = attr?.n ? parseInt(attr.n, 10) : NaN;
        if (!Number.isNaN(parsed)) {
          printedNum = parsed;
        }
      } catch {
        // fallback to sequential number
      }

      currentVisualIdx = visualMeasures.length;
      visualMeasures.push({
        measureId: entry.measureOn,
        printedNumber: printedNum,
        endPrintedNumber: printedNum,
        visualStartQ: q,
        visualEndQ: q,
        notes: [],
      });
    }

    if (entry.off) {
      for (const noteId of entry.off) {
        const open = openNotes.get(noteId);
        if (open && open.visualMeasureIdx >= 0) {
          const vm = visualMeasures[open.visualMeasureIdx];
          vm.notes.push({
            noteId,
            midiPitch: open.midiPitch,
            relStartQ: open.startQ - vm.visualStartQ,
            durationQ: Math.max(0.125, q - open.startQ),
          });
          openNotes.delete(noteId);
        }
      }
    }

    if (entry.on) {
      for (const noteId of entry.on) {
        let midiPitch = 0;
        try {
          const midi = tk.getMIDIValuesForElement(noteId);
          if (midi && typeof midi.pitch === 'number' && midi.pitch > 0) {
            midiPitch = midi.pitch;
          }
        } catch {
          // ignore
        }
        if (midiPitch > 0 && currentVisualIdx >= 0) {
          openNotes.set(noteId, {
            startQ: q,
            visualMeasureIdx: currentVisualIdx,
            midiPitch,
          });
        }
      }
    }
  }

  // Close final measure endQ and any still-open notes
  if (visualMeasures.length > 0) {
    const lastVm = visualMeasures[visualMeasures.length - 1];
    lastVm.visualEndQ = Math.max(lastVm.visualStartQ + 1, maxVisualQ);
  }
  openNotes.forEach((open, noteId) => {
    if (open.visualMeasureIdx >= 0) {
      const vm = visualMeasures[open.visualMeasureIdx];
      vm.notes.push({
        noteId,
        midiPitch: open.midiPitch,
        relStartQ: open.startQ - vm.visualStartQ,
        durationQ: Math.max(0.5, maxVisualQ - open.startQ),
      });
    }
  });

  // Compute endPrintedNumber for multi-measure rests (e.g., n=1 followed by n=9 => 1–8)
  for (let idx = 0; idx < visualMeasures.length; idx++) {
    const vm = visualMeasures[idx];
    const nextVm = visualMeasures[idx + 1];
    if (nextVm && nextVm.printedNumber > vm.printedNumber + 1) {
      vm.endPrintedNumber = nextVm.printedNumber - 1;
    } else {
      vm.endPrintedNumber = vm.printedNumber;
    }
  }

  // Parse repeats & unroll measure order
  const { map: repeatMap, hasRepeats } = xml
    ? parseRepeatMap(xml)
    : { map: new Map<number, MeasureRepeatInfo>(), hasRepeats: false };

  const expandedOrder = hasRepeats
    ? expandMeasureOrder(visualMeasures, repeatMap)
    : visualMeasures.map((_, idx) => idx);

  // Build expanded playback timeline
  const notes: PlayableNote[] = [];
  const timelineMeasures: TimelineMeasureSlot[] = [];
  const firstStartByVisualIdx = new Map<number, number>();
  const noteStartById: Record<string, number> = {};
  const measureStartById: Record<string, number> = {};

  let cursorQ = 0;

  for (const visualIdx of expandedOrder) {
    const vm = visualMeasures[visualIdx];
    const durQ = Math.max(0.25, vm.visualEndQ - vm.visualStartQ);
    const label =
      vm.endPrintedNumber > vm.printedNumber
        ? `第 ${vm.printedNumber}–${vm.endPrintedNumber} 小節`
        : `第 ${vm.printedNumber} 小節`;

    if (!firstStartByVisualIdx.has(visualIdx)) {
      firstStartByVisualIdx.set(visualIdx, cursorQ);
      measureStartById[vm.measureId] = cursorQ;
    }

    timelineMeasures.push({
      measureNumber: vm.printedNumber,
      label,
      startQstamp: cursorQ,
      endQstamp: cursorQ + durQ,
    });

    for (const n of vm.notes) {
      const startQstamp = cursorQ + n.relStartQ;
      const endQstamp = startQstamp + n.durationQ;
      if (noteStartById[n.noteId] === undefined) {
        noteStartById[n.noteId] = startQstamp;
      }
      notes.push({
        noteId: n.noteId,
        midiPitch: n.midiPitch,
        startQstamp,
        endQstamp,
        measureNumber: vm.printedNumber,
      });
    }

    cursorQ += durQ;
  }

  notes.sort((a, b) => a.startQstamp - b.startQstamp);

  if (xml) {
    const tiedContinuationIds = parseTiedContinuationIds(xml);
    if (tiedContinuationIds.size > 0) {
      mergeTiedNotes(notes, tiedContinuationIds);
    }
  }

  // Build unique visual measure dropdown list (ordered as printed in score)
  const measures: MeasurePoint[] = visualMeasures.map((vm, idx) => ({
    measureNumber: vm.printedNumber,
    endMeasureNumber: vm.endPrintedNumber,
    label:
      vm.endPrintedNumber > vm.printedNumber
        ? `第 ${vm.printedNumber}–${vm.endPrintedNumber} 小節`
        : `第 ${vm.printedNumber} 小節`,
    measureId: vm.measureId,
    startQstamp: firstStartByVisualIdx.get(idx) ?? vm.visualStartQ,
  }));

  return {
    notes,
    measures,
    timelineMeasures,
    noteStartById,
    measureStartById,
    totalQstamp: Math.max(cursorQ, notes.length > 0 ? notes[notes.length - 1].endQstamp : 0),
    hasRepeats,
  };
}

export interface ScorePlaybackOptions {
  bpm: number;
  pitchOffsetSemitones: number; // -2 for Bb Trumpet concert pitch, 0 for written pitch
  countInBeats: number; // 0 for none, or beatsPerMeasure (e.g. 4)
  metronomeDuringPlay: boolean;
  beatsPerMeasure: number;
  volume?: number;
}

export interface ScorePlayerCallbacks {
  onActiveNotesChange?: (activeNoteIds: Set<string>) => void;
  onProgress?: (
    currentQstamp: number,
    currentMeasure: number,
    isCountIn: boolean,
    countInBeat?: number
  ) => void;
  onEnded?: () => void;
}

export class ScorePlayer {
  private score: PlaybackScore | null = null;
  private isPlaying = false;
  private rafId: number | null = null;
  private schedulerId: number | null = null;

  private audioStartTime = 0;
  private startQstamp = 0;
  private currentQstamp = 0;
  private nextNoteIdx = 0;
  private nextClickBeat = 0;
  private options: ScorePlaybackOptions = {
    bpm: 100,
    pitchOffsetSemitones: -2,
    countInBeats: 0,
    metronomeDuringPlay: false,
    beatsPerMeasure: 4,
    volume: 0.8,
  };
  private callbacks: ScorePlayerCallbacks = {};
  private scheduledClicks = new Set<OscillatorNode>();
  private barStartBeats = new Set<number>();
  private lastActiveKey = '';
  private lastProgressAt = 0;
  private lastProgressMeasure = -1;

  private trackClick(osc: OscillatorNode): void {
    this.scheduledClicks.add(osc);
    osc.onended = () => this.scheduledClicks.delete(osc);
  }

  private emitActive(ids: Set<string>): void {
    const key = Array.from(ids).sort().join('|');
    if (key === this.lastActiveKey) return;
    this.lastActiveKey = key;
    this.callbacks.onActiveNotesChange?.(ids);
  }

  /** Throttle progress callbacks to ~12/s, but always report measure changes immediately */
  private emitProgress(q: number, isCountIn: boolean, countBeat?: number): void {
    const now = performance.now();
    const measure = this.findMeasureNumber(q);
    if (
      !isCountIn &&
      measure === this.lastProgressMeasure &&
      now - this.lastProgressAt < 80
    ) {
      return;
    }
    this.lastProgressAt = now;
    this.lastProgressMeasure = measure;
    this.callbacks.onProgress?.(q, measure, isCountIn, countBeat);
  }

  public setScore(score: PlaybackScore | null): void {
    this.stop();
    this.score = score;
    this.currentQstamp = 0;
    this.barStartBeats = new Set(
      (score?.timelineMeasures ?? []).map(m => Math.round(m.startQstamp * 1000) / 1000)
    );
  }

  public setCallbacks(callbacks: ScorePlayerCallbacks): void {
    this.callbacks = callbacks;
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public play(fromQstamp: number, opts: ScorePlaybackOptions): void {
    if (!this.score || this.score.notes.length === 0) return;

    this.stopInternal(false);

    this.options = { ...opts };
    sharedTrumpetSynth.setVolume(opts.volume ?? 0.8);
    const ctx = sharedTrumpetSynth.getContext();

    this.startQstamp = Math.max(0, fromQstamp);
    this.currentQstamp = this.startQstamp;
    this.isPlaying = true;

    const secPerQuarter = 60 / Math.max(30, Math.min(240, opts.bpm));
    const countInSec = opts.countInBeats * secPerQuarter;
    const now = ctx.currentTime + 0.06;

    if (opts.countInBeats > 0) {
      for (let b = 0; b < opts.countInBeats; b++) {
        this.trackClick(
          scheduleMetronomeClick(ctx, now + b * secPerQuarter, b === 0 ? 'accent' : 'beat', 0.8)
        );
      }
    }
    this.lastActiveKey = '';
    this.lastProgressMeasure = -1;

    this.audioStartTime = now + countInSec;

    this.nextNoteIdx = this.score.notes.findIndex(n => n.startQstamp >= this.startQstamp - 0.001);
    if (this.nextNoteIdx === -1) {
      this.nextNoteIdx = this.score.notes.length;
    }

    this.nextClickBeat = Math.ceil(this.startQstamp - 0.0001);

    this.scheduleAhead();
    this.schedulerId = window.setInterval(() => this.scheduleAhead(), 30);

    const tickUi = () => {
      if (!this.isPlaying || !this.score) return;
      const t = ctx.currentTime;
      const spq = 60 / Math.max(30, Math.min(240, this.options.bpm));

      if (t < this.audioStartTime) {
        const remainingBeats = Math.ceil((this.audioStartTime - t) / spq);
        const countBeat = Math.max(1, this.options.countInBeats - remainingBeats + 1);
        this.emitProgress(this.startQstamp, true, countBeat);
        this.rafId = window.requestAnimationFrame(tickUi);
        return;
      }

      const elapsedQ = (t - this.audioStartTime) / spq;
      const playQ = this.startQstamp + elapsedQ;
      this.currentQstamp = playQ;

      const activeIds = new Set<string>();
      for (const n of this.score.notes) {
        if (n.startQstamp <= playQ && n.endQstamp > playQ) {
          activeIds.add(n.noteId);
        } else if (n.startQstamp > playQ) {
          break;
        }
      }

      this.emitActive(activeIds);
      this.emitProgress(playQ, false);

      if (playQ >= this.score.totalQstamp + 0.25) {
        this.stopInternal(true);
        return;
      }

      this.rafId = window.requestAnimationFrame(tickUi);
    };

    this.rafId = window.requestAnimationFrame(tickUi);
  }

  public pause(): number {
    const pos = this.currentQstamp;
    this.stopInternal(false);
    return pos;
  }

  public stop(): void {
    this.stopInternal(false);
    this.currentQstamp = 0;
  }

  private stopInternal(ended: boolean): void {
    this.isPlaying = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    sharedTrumpetSynth.stopAll();
    this.scheduledClicks.forEach(osc => {
      try {
        osc.stop();
      } catch {
        // already stopped
      }
    });
    this.scheduledClicks.clear();
    this.lastActiveKey = '';
    this.callbacks.onActiveNotesChange?.(new Set());
    if (ended) {
      this.callbacks.onEnded?.();
    }
  }

  private scheduleAhead(): void {
    if (!this.isPlaying || !this.score) return;
    const ctx = sharedTrumpetSynth.getContext();
    const lookaheadSec = 0.22;
    const spq = 60 / Math.max(30, Math.min(240, this.options.bpm));
    const horizonTime = ctx.currentTime + lookaheadSec;

    while (this.nextNoteIdx < this.score.notes.length) {
      const note = this.score.notes[this.nextNoteIdx];
      const noteStartTime = this.audioStartTime + (note.startQstamp - this.startQstamp) * spq;
      if (noteStartTime > horizonTime) break;

      // Skip re-articulating tied continuations unless the user explicitly started playback on this note
      const startedMidTie =
        Boolean(note.isTiedContinuation) && Math.abs(note.startQstamp - this.startQstamp) <= 0.01;
      if (!note.isTiedContinuation || startedMidTie) {
        const effectiveEndQ = note.audioEndQstamp ?? note.endQstamp;
        const noteDurSec = Math.max(0.06, (effectiveEndQ - note.startQstamp) * spq * 0.94);
        const soundingMidi = note.midiPitch + this.options.pitchOffsetSemitones;
        sharedTrumpetSynth.scheduleNote(soundingMidi, noteStartTime, noteDurSec, 0.85);
      }
      this.nextNoteIdx++;
    }

    if (this.options.metronomeDuringPlay) {
      const beatsPerBar = Math.max(1, this.options.beatsPerMeasure);
      while (this.nextClickBeat <= this.score.totalQstamp) {
        const clickTime = this.audioStartTime + (this.nextClickBeat - this.startQstamp) * spq;
        if (clickTime > horizonTime) break;
        if (clickTime >= this.audioStartTime - 0.005) {
          // Accent the downbeat of each (expanded) measure; fall back to a fixed meter
          const isAccent =
            this.barStartBeats.size > 0
              ? this.barStartBeats.has(this.nextClickBeat)
              : this.nextClickBeat % beatsPerBar === 0;
          this.trackClick(
            scheduleMetronomeClick(ctx, clickTime, isAccent ? 'accent' : 'beat', 0.55)
          );
        }
        this.nextClickBeat += 1;
      }
    }
  }

  private findMeasureNumber(qstamp: number): number {
    if (!this.score || this.score.timelineMeasures.length === 0) return 1;
    let current = this.score.timelineMeasures[0].measureNumber;
    for (const slot of this.score.timelineMeasures) {
      if (slot.startQstamp <= qstamp + 0.001) {
        current = slot.measureNumber;
      } else {
        break;
      }
    }
    return current;
  }
}
