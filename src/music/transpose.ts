// Transposition utilities

/**
 * Convert semitones (-12 to +12) to Verovio transpose interval string
 */
export function semitonesToInterval(semitones: number): string {
  if (semitones === 0) return '';

  const intervals: Record<number, string> = {
    '-12': '-P8',
    '-11': '-M7',
    '-10': '-m7',
    '-9': '-M6',
    '-8': '-m6',
    '-7': '-P5',
    '-6': '-d5',
    '-5': '-P4',
    '-4': '-M3',
    '-3': '-m3',
    '-2': '-M2',
    '-1': '-m2',
    '1': '+m2',
    '2': '+M2',
    '3': '+m3',
    '4': '+M3',
    '5': '+P4',
    '6': '+A4',
    '7': '+P5',
    '8': '+m6',
    '9': '+M6',
    '10': '+m7',
    '11': '+M7',
    '12': '+P8',
  };

  return intervals[semitones] || '';
}

/**
 * Clamp transposition to valid range (-12 to +12)
 */
export function clampTranspose(n: number): number {
  return Math.max(-12, Math.min(12, n));
}

/**
 * Get transposed key name using musical enharmonic spellings
 */
export function transposedKeyName(defaultKey: string, semitones: number): string {
  if (semitones === 0) return defaultKey;

  const match = defaultKey.match(/^([A-G][b#]?)\s+(major|minor)$/i);
  if (!match) return defaultKey;

  const noteToSemi: Record<string, number> = {
    C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
    'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9,
    'A#': 10, Bb: 10, B: 11, Cb: 11,
  };
  const preferredMajor = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const preferredMinor = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

  const rootSemi = noteToSemi[match[1]];
  if (rootSemi === undefined) return defaultKey;

  const isMinor = match[2].toLowerCase() === 'minor';
  const newSemi = ((rootSemi + semitones) % 12 + 12) % 12;
  const newRoot = isMinor ? preferredMinor[newSemi] : preferredMajor[newSemi];
  return `${newRoot} ${isMinor ? 'minor' : 'major'}`;
}

export interface Pitch {
  step: string;
  octave: number;
  alter?: number;
}

/**
 * Calculate displayed pitch after transposition and optional octave shift
 */
export function transposePitch(pitch: Pitch, semitones: number, octaveDown: boolean): Pitch {
  const noteToSemitone: Record<string, number> = {
    C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
    'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9,
    'A#': 10, Bb: 10, B: 11, Cb: 11, 'B#': 0,
  };
  const semitoneToNote = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  const baseSemi = noteToSemitone[pitch.step] ?? 0;
  const totalSemi =
    pitch.octave * 12 + baseSemi + (pitch.alter ?? 0) + semitones + (octaveDown ? -12 : 0);

  const newOctave = Math.floor(totalSemi / 12);
  const newSemi = ((totalSemi % 12) + 12) % 12;
  const label = semitoneToNote[newSemi];

  return {
    step: label[0],
    octave: newOctave,
    alter: label.length > 1 ? (label[1] === '#' ? 1 : -1) : 0,
  };
}
