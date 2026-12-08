import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { SONG_TYPES, LEVELS, ENSEMBLES, CatalogEntry } from '../src/types';
import { fingeringFor, displayedPitch, isInFingeringRange } from '../src/music/fingering';
import { semitonesToInterval, transposedKeyName } from '../src/music/transpose';
import { preprocess, extractNotePitches } from '../src/music/preprocessor';
import { initVerovio, renderPagesToSvg } from '../src/music/verovio';
import { filterCatalog } from '../src/filter/filterCatalog';
import { loadPracticeLog, savePracticeLog } from '../src/storage/localStore';
import { addLog as syncAddLog } from '../src/sync/syncClient';
import { createEntry } from '../src/practice/logger';

// Read the source assets (copied verbatim into dist/ by Vite) so tests don't need a prior build
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const CATALOG_PATH = path.join(PUBLIC_DIR, 'catalog.json');
const SHEETS_DIR = path.join(PUBLIC_DIR, 'sheets');

describe('dist/catalog.json integrity (merged scores & identified pieces)', () => {
  const catalog: CatalogEntry[] = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf-8'));

  it('contains all 71 merged songs with valid schema and existing sheet files', () => {
    expect(catalog.length).toBe(71);

    for (const entry of catalog) {
      expect(entry.id).toBeTruthy();
      expect(entry.title).toBeTruthy();
      expect(LEVELS).toContain(entry.level);
      expect(SONG_TYPES).toContain(entry.songType);
      expect(ENSEMBLES).toContain(entry.ensemble);
      expect(entry.defaultKey).toBeTruthy();
      expect(entry.notes).not.toBe('Uncategorized');
      expect(fs.existsSync(path.join(SHEETS_DIR, entry.file))).toBe(true);
    }
  });

  it('includes all 8 merged multi-part scores and identifies Amazing Grace (3/4)', () => {
    const byFile = new Map(catalog.map(e => [e.file, e]));
    const mergedFiles = [
      'Concert Etude No. 2.musicxml',
      'Five a Day - Dave McKeown.musicxml',
      'Little Study - Wohlfahrt.musicxml',
      'My Neighbor Totoro 1st Trumpet - Joe Hisaishi.musicxml',
      'My Neighbor Totoro 2nd Trumpet - Joe Hisaishi.musicxml',
      'Neon Genesis Evangelion Opening Trio.musicxml',
      'Tequila Sunrise.musicxml',
      'Unknown 3-Flat Piece.musicxml',
    ];
    for (const f of mergedFiles) {
      expect(byFile.has(f)).toBe(true);
    }

    const amazingGrace34 = byFile.get('Unknown 2-Flat 3-4 Piece (IMG_0493).musicxml');
    expect(amazingGrace34?.title).toBe('Amazing Grace (3/4 Arrangement)');
    expect(amazingGrace34?.songType).toBe('Hymn');

    const deckTheHallsDuet = byFile.get('Unknown Duet (mm.10-26) - Edward R. Lewis (IMG_5901_5902).musicxml.xml');
    expect(deckTheHallsDuet?.title).toBe('Deck the Halls (Duet, arr. Edward R. Lewis)');
    expect(deckTheHallsDuet?.songType).toBe('Christmas');
    expect(deckTheHallsDuet?.ensemble).toBe('Duet');

    const others = catalog.filter(e => e.songType === 'Other');
    expect(others.length).toBe(2);
  });

  it('fixes previously mislabeled ensembles and non-C keys', () => {
    const byFile = new Map(catalog.map(e => [e.file, e]));
    expect(byFile.get('How Great Thou Art (Bb Trumpet Duet).musicxml')?.ensemble).toBe('Duet');
    expect(byFile.get('O Holy Night - Traditional (IMG_6275).musicxml')?.ensemble).toBe('Duet');
    expect(byFile.get('Five a Day - Dave McKeown.musicxml')?.ensemble).toBe('Duet');
    expect(byFile.get('Neon Genesis Evangelion Opening Trio.musicxml')?.ensemble).toBe('Trio');

    expect(byFile.get('Andante from A Major Symphony - Mendelssohn (IMG_3313_mvt2).musicxml')?.defaultKey).toBe('F major');
    expect(byFile.get('Gabriel_s Oboe - Ennio Morricone.musicxml')?.defaultKey).toBe('Bb major');
    expect(byFile.get('Come Dance With Me - Pam Wedgwood (IMG_0562).musicxml')?.defaultKey).toBe('Eb major');
  });
});

describe('Practice log deduplication (no double count on refresh)', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      },
    });
  });

  it('keeps exactly 1 entry after App savePracticeLog + syncClient.addLog + reload', async () => {
    const entry = createEntry('amazing-grace', 'Amazing Grace (Bb Trumpet)', 0);
    savePracticeLog([entry]);
    await syncAddLog(entry);

    const reloaded = loadPracticeLog();
    expect(reloaded.length).toBe(1);
    expect(reloaded[0].id).toBe(entry.id);
  });

  it('auto-cleans pre-existing duplicate entries in localStorage on load', () => {
    const entry = createEntry('amazing-grace', 'Amazing Grace (Bb Trumpet)', 0);
    localStorage.setItem('trumpet-sheet-log', JSON.stringify([entry, entry]));

    const reloaded = loadPracticeLog();
    expect(reloaded.length).toBe(1);
  });
});

describe('Bb Trumpet fingering and transposition math', () => {
  it('returns accurate Bb trumpet valve fingerings', () => {
    expect(fingeringFor('F#3')).toBe('123');
    expect(fingeringFor('G3')).toBe('13');
    expect(fingeringFor('Bb3')).toBe('1');
    expect(fingeringFor('B3')).toBe('2');
    expect(fingeringFor('C4')).toBe('0');
    expect(fingeringFor('D4')).toBe('13');
    expect(fingeringFor('E4')).toBe('12');
    expect(fingeringFor('F4')).toBe('1');
    expect(fingeringFor('G4')).toBe('0');
    expect(fingeringFor('A4')).toBe('12');
    expect(fingeringFor('Bb4')).toBe('1');
    expect(fingeringFor('B4')).toBe('2');
    expect(fingeringFor('C5')).toBe('0');
    expect(fingeringFor('C#5')).toBe('12');
    expect(fingeringFor('D5')).toBe('1');
    expect(fingeringFor('Eb5')).toBe('2');
    expect(fingeringFor('E5')).toBe('0');
    expect(fingeringFor('C6')).toBe('0');
  });

  it('wraps octaves accurately on transposition', () => {
    expect(displayedPitch('B4', 2, false)).toBe('C#5');
    expect(displayedPitch('C4', -1, false)).toBe('B3');
    expect(displayedPitch('C5', 0, true)).toBe('C4');
    expect(isInFingeringRange('C3')).toBe(false);
    expect(isInFingeringRange('F#3')).toBe(true);
    expect(isInFingeringRange('C6')).toBe(true);
    expect(isInFingeringRange('C#6')).toBe(false);
  });

  it('produces valid Verovio transpose intervals and key names', () => {
    expect(semitonesToInterval(0)).toBe('');
    expect(semitonesToInterval(2)).toBe('+M2');
    expect(semitonesToInterval(-3)).toBe('-m3');
    expect(semitonesToInterval(12)).toBe('+P8');
    expect(transposedKeyName('C major', 2)).toBe('D major');
    expect(transposedKeyName('F major', -2)).toBe('Eb major');
  });
});

describe('MusicXML preprocessing and Verovio WASM rendering', () => {
  it('renders merged multi-part scores cleanly with note IDs and transposition', async () => {
    const xml = fs.readFileSync(
      path.join(SHEETS_DIR, 'Neon Genesis Evangelion Opening Trio.musicxml'),
      'utf-8'
    );

    const processed = preprocess(xml, {
      measuresPerRow: '4',
      octaveDownNoteIds: new Set(),
    });
    const pitchMap = extractNotePitches(processed);
    const noteIds = Object.keys(pitchMap);
    expect(noteIds.length).toBeGreaterThan(50);

    const tk = await initVerovio();
    const pages = renderPagesToSvg(tk, processed, {
      containerWidth: 1000,
      transpose: 2,
      measuresPerRow: '4',
      zoom: 1,
    });

    expect(pages.length).toBeGreaterThan(0);
    expect(pages[0]).toContain('<svg');
    expect(pages[0]).toContain('class="note"');
  });

  it('uses exact printed measure numbers for multi-measure rests (A Thousand Years)', async () => {
    const xml = fs.readFileSync(
      path.join(SHEETS_DIR, 'A Thousand Years - Christina Perri (YouTube).musicxml'),
      'utf-8'
    );
    const processed = preprocess(xml, {
      measuresPerRow: 'Auto',
      octaveDownNoteIds: new Set(),
    });
    const tk = await initVerovio();
    renderPagesToSvg(tk, processed, { containerWidth: 1000, transpose: 0, measuresPerRow: 'Auto' });

    const { buildPlaybackScore } = await import('../src/audio/scorePlayer');
    const score = buildPlaybackScore(tk, processed);

    expect(score.measures[0].measureNumber).toBe(1);
    expect(score.measures[0].endMeasureNumber).toBe(8);
    expect(score.measures[0].label).toBe('第 1–8 小節');
    expect(score.measures[1].measureNumber).toBe(9);
    expect(score.measures[1].label).toBe('第 9 小節');
    const m15 = score.measures.find(m => m.measureNumber === 15);
    expect(m15).toBeDefined();
    expect(m15?.label).toBe('第 15 小節');
  });

  it('expands MusicXML repeat barlines and 1st/2nd endings during playback', async () => {
    const xml = fs.readFileSync(
      path.join(SHEETS_DIR, 'Andante from A Major Symphony - Mendelssohn (IMG_3313_mvt2).musicxml'),
      'utf-8'
    );
    const processed = preprocess(xml, {
      measuresPerRow: 'Auto',
      octaveDownNoteIds: new Set(),
    });
    const tk = await initVerovio();
    renderPagesToSvg(tk, processed, { containerWidth: 1000, transpose: 0, measuresPerRow: 'Auto' });

    const { buildPlaybackScore } = await import('../src/audio/scorePlayer');
    const score = buildPlaybackScore(tk, processed);

    expect(score.hasRepeats).toBe(true);
    expect(score.timelineMeasures.length).toBeGreaterThan(score.measures.length);
    const playedSeq = score.timelineMeasures.map(m => m.measureNumber);
    const firstTenIdx = playedSeq.indexOf(10);
    expect(firstTenIdx).toBeGreaterThan(0);
    expect(playedSeq[firstTenIdx + 1]).toBe(3);
    expect(playedSeq.indexOf(11)).toBeGreaterThan(firstTenIdx);
  });

  it('filters catalog cleanly by songType', () => {
    const catalog: CatalogEntry[] = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf-8'));
    const hymns = filterCatalog(catalog, { songTypes: ['Hymn'] });
    expect(hymns.length).toBe(8);
    expect(hymns.every(h => h.songType === 'Hymn')).toBe(true);
  });
});
