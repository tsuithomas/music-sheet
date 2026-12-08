// Type definitions for Trumpet Sheet Music Reader

export type Level = 'Beginner' | 'Intermediate' | 'Advanced';
export type SongType =
  | 'Hymn'
  | 'Christmas'
  | 'Pop Music'
  | 'Film & Anime'
  | 'Classic'
  | 'Jazz'
  | 'Practice Song'
  | 'Folk & Patriotic'
  | 'Other';
export type Ensemble = 'Solo' | 'Duet' | 'Trio';
export type MeasuresPerRow = 'Auto' | '2' | '3' | '4' | '6';
export type ClickMode = 'View' | 'Fingering' | 'OctaveDown';

export interface CatalogEntry {
  id: string;
  title: string;
  file: string;
  level: Level;
  songType: SongType;
  ensemble: Ensemble;
  defaultKey: string;
  notes: string;
}

export interface SongAnnotations {
  transpose: number;
  measuresPerRow: MeasuresPerRow;
  fingeringNoteIds: string[];
  octaveDownNoteIds: string[];
  updatedAt: string;
}

export interface PracticeLogEntry {
  id: string;
  date: string;
  timestamp: string;
  songId: string;
  title: string;
  transpose: number;
  notes: string;
}

// Allowed values and defaults
export const LEVELS: Level[] = ['Beginner', 'Intermediate', 'Advanced'];
export const SONG_TYPES: SongType[] = [
  'Hymn',
  'Christmas',
  'Pop Music',
  'Film & Anime',
  'Classic',
  'Jazz',
  'Practice Song',
  'Folk & Patriotic',
  'Other',
];
export const ENSEMBLES: Ensemble[] = ['Solo', 'Duet', 'Trio'];
export const MEASURES_PER_ROW_OPTIONS: MeasuresPerRow[] = ['Auto', '2', '3', '4', '6'];
export const CLICK_MODES: ClickMode[] = ['View', 'Fingering', 'OctaveDown'];

export const DEFAULT_CATALOG_ENTRY: Omit<CatalogEntry, 'id' | 'title' | 'file'> = {
  level: 'Beginner',
  songType: 'Other',
  ensemble: 'Solo',
  defaultKey: 'C major',
  notes: '',
};

// updatedAt 使用 epoch，確保「從未編輯」的預設值在同步合併時永遠不會蓋過雲端資料
export const DEFAULT_SONG_ANNOTATIONS: SongAnnotations = {
  transpose: 0,
  measuresPerRow: 'Auto',
  fingeringNoteIds: [],
  octaveDownNoteIds: [],
  updatedAt: new Date(0).toISOString(),
};

export function defaultSongAnnotations(): SongAnnotations {
  return { ...DEFAULT_SONG_ANNOTATIONS, fingeringNoteIds: [], octaveDownNoteIds: [] };
}

// Bb Trumpet valve fingering table (written pitch F#3 to C6)
export const FINGERING_TABLE: Record<string, string> = {
  // Octave 3 (below middle C4)
  'F#3': '123',
  'Gb3': '123',
  'G3': '13',
  'G#3': '23',
  'Ab3': '23',
  'A3': '12',
  'A#3': '1',
  'Bb3': '1',
  'B3': '2',
  'Cb4': '2',
  // Octave 4
  'B#3': '0',
  'C4': '0',
  'C#4': '123',
  'Db4': '123',
  'D4': '13',
  'D#4': '23',
  'Eb4': '23',
  'E4': '12',
  'Fb4': '12',
  'E#4': '1',
  'F4': '1',
  'F#4': '2',
  'Gb4': '2',
  'G4': '0',
  'G#4': '23',
  'Ab4': '23',
  'A4': '12',
  'A#4': '1',
  'Bb4': '1',
  'B4': '2',
  'Cb5': '2',
  // Octave 5
  'B#4': '0',
  'C5': '0',
  'C#5': '12',
  'Db5': '12',
  'D5': '1',
  'D#5': '2',
  'Eb5': '2',
  'E5': '0',
  'Fb5': '0',
  'E#5': '1',
  'F5': '1',
  'F#5': '2',
  'Gb5': '2',
  'G5': '0',
  'G#5': '23',
  'Ab5': '23',
  'A5': '12',
  'A#5': '1',
  'Bb5': '1',
  'B5': '2',
  'Cb6': '2',
  // Octave 6
  'B#5': '0',
  'C6': '0',
};

export function getAllFingeringKeys(): string[] {
  return Object.keys(FINGERING_TABLE);
}
