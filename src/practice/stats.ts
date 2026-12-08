// Practice statistics
import { PracticeLogEntry } from '../types';
import { getLocalDate } from './logger';

export { getLocalDate };

export interface GroupedLogs {
  date: string;
  entries: PracticeLogEntry[];
}

export interface PracticeStats {
  totalSessions: number;
  topSongs: Array<{ songId: string; title: string; count: number }>;
  streak: number;
}

function timeOf(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Group practice logs by date (newest date first, newest entry first within a date)
 */
export function groupByDate(log: PracticeLogEntry[]): GroupedLogs[] {
  const groups = new Map<string, PracticeLogEntry[]>();
  log.forEach(entry => {
    const list = groups.get(entry.date) ?? [];
    list.push(entry);
    groups.set(entry.date, list);
  });

  // YYYY-MM-DD sorts correctly as a string
  return Array.from(groups.keys())
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .map(date => ({
      date,
      entries: groups.get(date)!.sort((a, b) => timeOf(b.timestamp) - timeOf(a.timestamp)),
    }));
}

/**
 * Most practiced songs, counted by songId (title shown is the most recent one)
 */
export function topSongs(
  log: PracticeLogEntry[],
  limit: number = 5
): Array<{ songId: string; title: string; count: number }> {
  const counts = new Map<string, { songId: string; title: string; count: number; last: number }>();
  log.forEach(entry => {
    const t = timeOf(entry.timestamp);
    const current = counts.get(entry.songId);
    if (!current) {
      counts.set(entry.songId, { songId: entry.songId, title: entry.title, count: 1, last: t });
    } else {
      current.count++;
      if (t >= current.last) {
        current.last = t;
        current.title = entry.title;
      }
    }
  });

  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || b.last - a.last)
    .slice(0, limit)
    .map(({ songId, title, count }) => ({ songId, title, count }));
}

/**
 * Shift a YYYY-MM-DD date string by whole days, using calendar math (DST-safe)
 */
export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Consecutive practice days ending today, or ending yesterday if today has no entry yet
 */
export function practiceStreak(log: PracticeLogEntry[], today: string = getLocalDate()): number {
  if (log.length === 0) return 0;
  const dates = new Set(log.map(e => e.date));

  let cursor = dates.has(today) ? today : shiftDate(today, -1);
  let streak = 0;
  while (dates.has(cursor)) {
    streak++;
    cursor = shiftDate(cursor, -1);
  }
  return streak;
}

/**
 * Check if a song has been practiced on the given date
 */
export function practicedToday(
  log: PracticeLogEntry[],
  songId: string,
  today: string = getLocalDate()
): boolean {
  return log.some(e => e.date === today && e.songId === songId);
}

/**
 * Calculate full practice stats
 */
export function calculateStats(log: PracticeLogEntry[], today: string = getLocalDate()): PracticeStats {
  return {
    totalSessions: log.length,
    topSongs: topSongs(log, 5),
    streak: practiceStreak(log, today),
  };
}
