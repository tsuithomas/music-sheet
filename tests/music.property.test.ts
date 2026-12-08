import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { displayedPitch, fingeringFor, isInFingeringRange, parsePitch } from '../src/music/fingering';
import { transposedKeyName, semitonesToInterval, clampTranspose } from '../src/music/transpose';
import { toggleNoteId, assignNoteIds } from '../src/music/noteId';
import { preprocess, applyLineBreaks, extractNotePitches } from '../src/music/preprocessor';
import { FINGERING_TABLE } from '../src/types';

const RUNS = { numRuns: 200 };

const STEP_SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const semis = (p: string) => {
  const { step, alter, octave } = parsePitch(p);
  return octave * 12 + STEP_SEMI[step] + alter;
};

const pitchArb = fc
  .record({
    step: fc.constantFrom('C', 'D', 'E', 'F', 'G', 'A', 'B'),
    acc: fc.constantFrom('', '#', 'b'),
    octave: fc.integer({ min: 2, max: 6 }),
  })
  .map(p => `${p.step}${p.acc}${p.octave}`);

/** Small, valid score-partwise document with several parts and measures */
const scoreArb = fc
  .record({
    parts: fc.integer({ min: 1, max: 3 }),
    measures: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 14 }),
    withBreaks: fc.boolean(),
  })
  .map(({ parts, measures, withBreaks }) => {
    const partXml = Array.from({ length: parts }, (_, p) => {
      const ms = measures
        .map((noteCount, i) => {
          const print = withBreaks && i % 3 === 0 ? '<print new-system="yes"/>' : '';
          const notes =
            noteCount === 0
              ? '<note><rest/><duration>4</duration></note>'
              : Array.from(
                  { length: noteCount },
                  (_, n) =>
                    `<note><pitch><step>${'CDEFGAB'[(n + i) % 7]}</step><octave>${4 + (n % 2)}</octave></pitch><duration>1</duration></note>`
                ).join('');
          return `<measure number="${i + 1}">${print}${notes}</measure>`;
        })
        .join('');
      return `<part id="P${p + 1}">${ms}</part>`;
    }).join('');
    const list = Array.from({ length: parts }, (_, p) => `<score-part id="P${p + 1}"/>`).join('');
    return `<?xml version="1.0"?><score-partwise><part-list>${list}</part-list>${partXml}</score-partwise>`;
  });

const count = (xml: string, sel: string) =>
  new DOMParser().parseFromString(xml, 'text/xml').querySelectorAll(sel).length;

describe('fingering and transposition properties', () => {
  it('transposition round-trip: shifting by +t then -t returns the same sounding pitch', () => {
    fc.assert(
      fc.property(pitchArb, fc.integer({ min: -12, max: 12 }), (p, t) => {
        const there = displayedPitch(p, t, false);
        expect(semis(there)).toBe(semis(p) + t);
        expect(semis(displayedPitch(there, -t, false))).toBe(semis(p));
      }),
      RUNS
    );
  });

  it('octave-down lowers the displayed pitch by exactly 12 semitones', () => {
    fc.assert(
      fc.property(pitchArb, fc.integer({ min: -12, max: 12 }), (p, t) => {
        expect(semis(displayedPitch(p, t, true))).toBe(semis(displayedPitch(p, t, false)) - 12);
      }),
      RUNS
    );
  });

  it('enharmonic spellings give the same fingering (via displayedPitch normalization)', () => {
    const pairs = [
      ['C#4', 'Db4'], ['D#4', 'Eb4'], ['F#4', 'Gb4'], ['G#4', 'Ab4'], ['A#4', 'Bb4'],
      ['B3', 'Cb4'], ['E#4', 'F4'], ['Fb4', 'E4'], ['B#4', 'C5'],
    ];
    for (const [a, b] of pairs) {
      expect(fingeringFor(displayedPitch(a, 0))).toBe(fingeringFor(displayedPitch(b, 0)));
    }
  });

  it('every pitch in range F#3–C6 has a valve fingering; outside it shows "—"', () => {
    fc.assert(
      fc.property(pitchArb, p => {
        const shown = displayedPitch(p, 0);
        const f = fingeringFor(shown);
        if (isInFingeringRange(shown)) expect(f).toMatch(/^(0|[123]+)$/);
        else expect(f).toBe('—');
      }),
      RUNS
    );
  });

  it('fingering table agrees with the spec examples', () => {
    expect(FINGERING_TABLE).toMatchObject({
      C4: '0', 'C#4': '123', Db4: '123', D4: '13', Eb4: '23', 'D#4': '23',
      E4: '12', F4: '1', 'F#4': '2', Gb4: '2', G4: '0', 'F#3': '123', C6: '0',
    });
  });

  it('every semitone -12..+12 maps to a Verovio interval, and key names follow', () => {
    for (let t = -12; t <= 12; t++) {
      const iv = semitonesToInterval(t);
      if (t === 0) expect(iv).toBe('');
      else expect(iv).toMatch(/^[+-][PMmAd]\d$/);
    }
    fc.assert(
      fc.property(fc.integer({ min: -12, max: 12 }), t => {
        expect(transposedKeyName(transposedKeyName('Bb major', t), -t)).toBe('Bb major');
      }),
      RUNS
    );
    expect(clampTranspose(40)).toBe(12);
    expect(clampTranspose(-40)).toBe(-12);
  });

  it('toggling a note id twice restores the original set', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.string({ minLength: 1, maxLength: 6 })), fc.string({ minLength: 1 }), (ids, id) => {
        const set = new Set(ids);
        const back = toggleNoteId(toggleNoteId(set, id), id);
        expect([...back].sort()).toEqual([...set].sort());
      }),
      RUNS
    );
  });
});

describe('MusicXML preprocessing properties', () => {
  it('note ids are unique and stable across layout and octave changes', () => {
    fc.assert(
      fc.property(scoreArb, xml => {
        const ids = Object.keys(extractNotePitches(assignNoteIds(xml)));
        expect(new Set(ids).size).toBe(ids.length);

        const all = new DOMParser()
          .parseFromString(assignNoteIds(xml), 'text/xml')
          .querySelectorAll('note');
        const allIds = Array.from(all).map(n => n.getAttribute('id'));
        expect(new Set(allIds).size).toBe(allIds.length);

        const relaid = preprocess(xml, { measuresPerRow: '3', octaveDownNoteIds: new Set(ids.slice(0, 2)) });
        expect(Object.keys(extractNotePitches(relaid)).sort()).toEqual([...ids].sort());
      }),
      { numRuns: 100 }
    );
  });

  it('preprocessing preserves measure and note counts', () => {
    fc.assert(
      fc.property(scoreArb, fc.constantFrom('Auto', '2', '3', '4', '6') as fc.Arbitrary<'Auto' | '2' | '3' | '4' | '6'>, (xml, mpr) => {
        const out = preprocess(xml, { measuresPerRow: mpr, octaveDownNoteIds: new Set() });
        expect(count(out, 'measure')).toBe(count(xml, 'measure'));
        expect(count(out, 'note')).toBe(count(xml, 'note'));
      }),
      { numRuns: 100 }
    );
  });

  it('line breaks land on every N-th measure and injection is idempotent', () => {
    fc.assert(
      fc.property(scoreArb, fc.constantFrom(2, 3, 4, 6), (xml, n) => {
        const mpr = String(n) as '2' | '3' | '4' | '6';
        const once = applyLineBreaks(xml, mpr);
        expect(applyLineBreaks(once, mpr)).toBe(once);

        const doc = new DOMParser().parseFromString(once, 'text/xml');
        doc.querySelectorAll('part').forEach(part => {
          part.querySelectorAll('measure').forEach((m, i) => {
            const hasBreak = !!m.querySelector('print[new-system="yes"]');
            expect(hasBreak).toBe(i > 0 && i % n === 0);
          });
        });
        // Auto clears all encoded breaks
        expect(count(applyLineBreaks(xml, 'Auto'), 'print')).toBe(0);
      }),
      { numRuns: 100 }
    );
  });

  it('octave-down lowers only the selected notes by one octave', () => {
    fc.assert(
      fc.property(scoreArb, fc.nat(), (xml, seed) => {
        const before = extractNotePitches(assignNoteIds(xml));
        const ids = Object.keys(before);
        if (ids.length === 0) return;
        const chosen = new Set(ids.filter((_, i) => (i + seed) % 3 === 0));
        const after = extractNotePitches(preprocess(xml, { measuresPerRow: 'Auto', octaveDownNoteIds: chosen }));
        for (const id of ids) {
          const delta = semis(before[id]) - semis(after[id]);
          expect(delta).toBe(chosen.has(id) ? 12 : 0);
        }
      }),
      { numRuns: 100 }
    );
  });
});
