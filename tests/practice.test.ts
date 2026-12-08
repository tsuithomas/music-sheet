import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { practiceStreak, groupByDate, topSongs, shiftDate } from '../src/practice/stats';
import { createEntry, generateLogId, addLog, removeLog } from '../src/practice/logger';
import { mergeLogs, mergeAnnotations } from '../src/sync/merge';
import { PracticeLogEntry } from '../src/types';

function entry(date: string, songId = 's', ts = `${date}T12:00:00.000Z`): PracticeLogEntry {
  return { id: `${songId}-${date}-${ts}`, date, timestamp: ts, songId, title: songId.toUpperCase(), transpose: 0, notes: '' };
}

describe('practice streak', () => {
  it('counts back from today', () => {
    const log = ['2026-12-08', '2026-12-07', '2026-12-06', '2026-12-04'].map(d => entry(d));
    expect(practiceStreak(log, '2026-12-08')).toBe(3);
  });

  it('keeps yesterday\'s streak alive before you practise today', () => {
    const log = ['2026-12-07', '2026-12-06'].map(d => entry(d));
    expect(practiceStreak(log, '2026-12-08')).toBe(2);
  });

  it('is 0 when neither today nor yesterday has practice, or the log is empty', () => {
    expect(practiceStreak([entry('2026-12-05')], '2026-12-08')).toBe(0);
    expect(practiceStreak([], '2026-12-08')).toBe(0);
  });

  it('crosses month, year and DST boundaries', () => {
    const log = ['2027-01-01', '2026-12-31', '2026-12-30'].map(d => entry(d));
    expect(practiceStreak(log, '2027-01-01')).toBe(3);
    const dst = ['2026-03-09', '2026-03-08', '2026-03-07'].map(d => entry(d));
    expect(practiceStreak(dst, '2026-03-09')).toBe(3);
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('matches a simple day-by-day reference model', () => {
    const today = '2026-12-08';
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 0, max: 40 }), { maxLength: 30 }), offsets => {
        const log = offsets.map(o => entry(shiftDate(today, -o)));
        const set = new Set(offsets);
        let start = set.has(0) ? 0 : 1;
        let expected = 0;
        while (set.has(start)) {
          expected++;
          start++;
        }
        expect(practiceStreak(log, today)).toBe(expected);
      }),
      { numRuns: 200 }
    );
  });
});

describe('practice log helpers', () => {
  it('groups by date newest-first without losing entries', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 20 }), { maxLength: 40 }), offsets => {
        const log = offsets.map((o, i) =>
          entry(shiftDate('2026-12-08', -o), `s${i}`, `${shiftDate('2026-12-08', -o)}T0${i % 10}:00:00.000Z`)
        );
        const groups = groupByDate(log);
        expect(groups.reduce((n, g) => n + g.entries.length, 0)).toBe(log.length);
        const dates = groups.map(g => g.date);
        expect([...dates].sort().reverse()).toEqual(dates);
      }),
      { numRuns: 100 }
    );
  });

  it('ranks top songs by songId', () => {
    const log = [entry('2026-12-01', 'a'), entry('2026-12-02', 'a'), entry('2026-12-03', 'b')];
    expect(topSongs(log, 5)).toEqual([
      { songId: 'a', title: 'A', count: 2 },
      { songId: 'b', title: 'B', count: 1 },
    ]);
  });

  it('add then remove is a round-trip, and notes are capped at 200 chars', () => {
    const e = createEntry('s', 'S', 0, 'x'.repeat(500));
    expect(e.notes).toHaveLength(200);
    expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const log = [entry('2026-12-01')];
    expect(removeLog(addLog(log, e), e.id)).toEqual(log);
    expect(addLog(addLog(log, e), e)).toHaveLength(2);
  });

  it('generates ids even without crypto.randomUUID (non-HTTPS origins)', () => {
    const original = crypto.randomUUID;
    try {
      Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
      const ids = new Set(Array.from({ length: 50 }, () => generateLogId()));
      expect(ids.size).toBe(50);
      [...ids].forEach(id => expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });

  it('merging is idempotent', () => {
    const a = [entry('2026-12-01', 'a'), entry('2026-12-02', 'b')];
    const b = [entry('2026-12-02', 'b'), entry('2026-12-03', 'c')];
    const once = mergeLogs(a, b);
    expect(mergeLogs(once, b)).toEqual(once);
    const la = { x: { transpose: 1, measuresPerRow: 'Auto' as const, fingeringNoteIds: [], octaveDownNoteIds: [], updatedAt: '2026-12-01T00:00:00Z' } };
    const ra = { x: { ...la.x, transpose: 2, updatedAt: '2026-12-02T00:00:00Z' } };
    const m = mergeAnnotations(la, ra);
    expect(m.x.transpose).toBe(2);
    expect(mergeAnnotations(m, ra)).toEqual(m);
  });
});
