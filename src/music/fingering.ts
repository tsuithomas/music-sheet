// Fingering utilities for Bb Trumpet
import { FINGERING_TABLE } from '../types';

/**
 * Get Bb Trumpet valve fingering for a given written pitch (e.g. "C4", "F#4", "Bb4")
 */
export function fingeringFor(pitch: string): string {
  return FINGERING_TABLE[pitch] || '—';
}

export interface ParsedPitch {
  step: string;
  alter: number; // -2 to +2
  octave: number;
}

export function parsePitch(pitchStr: string): ParsedPitch {
  const match = pitchStr.match(/^([A-G])(##|bb|[#b])?(\d+)$/i);
  if (!match) {
    return { step: 'C', alter: 0, octave: 4 };
  }

  const step = match[1].toUpperCase();
  const alterStr = match[2] || '';
  const octave = parseInt(match[3], 10);

  let alter = 0;
  if (alterStr === '#') alter = 1;
  else if (alterStr === 'b') alter = -1;
  else if (alterStr === '##') alter = 2;
  else if (alterStr === 'bb') alter = -2;

  return { step, alter, octave };
}

export function buildPitchString(parsed: ParsedPitch): string {
  let alterStr = '';
  if (parsed.alter === 1) alterStr = '#';
  else if (parsed.alter === -1) alterStr = 'b';
  else if (parsed.alter === 2) alterStr = '##';
  else if (parsed.alter === -2) alterStr = 'bb';

  return `${parsed.step}${alterStr}${parsed.octave}`;
}

function pitchToTotalSemitones(pitchStr: string): number {
  const parsed = parsePitch(pitchStr);
  const noteToSemitone: Record<string, number> = {
    C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11,
  };
  return parsed.octave * 12 + (noteToSemitone[parsed.step] ?? 0) + parsed.alter;
}

/**
 * Calculate displayed pitch string after transposition and optional octave shift
 */
export function displayedPitch(
  originalPitch: string,
  transpose: number,
  isOctaveDown: boolean = false
): string {
  const total = pitchToTotalSemitones(originalPitch) + transpose + (isOctaveDown ? -12 : 0);
  const octave = Math.floor(total / 12);
  const semi = ((total % 12) + 12) % 12;
  const semitoneToNote = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  return `${semitoneToNote[semi]}${octave}`;
}

/**
 * Check if pitch is within standard Bb Trumpet fingering range (written F#3 to C6)
 */
export function isInFingeringRange(pitch: string): boolean {
  const total = pitchToTotalSemitones(pitch);
  const minSemi = 3 * 12 + 6; // F#3 = 42
  const maxSemi = 6 * 12 + 0; // C6 = 72
  return total >= minSemi && total <= maxSemi;
}
