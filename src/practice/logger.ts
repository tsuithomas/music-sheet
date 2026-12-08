// Practice logger
import { PracticeLogEntry } from '../types';

export const MAX_NOTES_LENGTH = 200;

/**
 * Format a Date as local YYYY-MM-DD
 */
export function formatLocalDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Get today's date in local YYYY-MM-DD format
 */
export function getLocalDate(): string {
  return formatLocalDate(new Date());
}

/**
 * Generate unique ID for practice log entry.
 * crypto.randomUUID only exists in secure contexts (https / localhost),
 * so fall back for e.g. testing on an iPad over the LAN via http.
 */
export function generateLogId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Create a new practice log entry
 */
export function createEntry(
  songId: string,
  title: string,
  transpose: number,
  notes: string = ''
): PracticeLogEntry {
  const now = new Date();
  return {
    id: generateLogId(),
    date: formatLocalDate(now),
    timestamp: now.toISOString(),
    songId,
    title,
    transpose,
    notes: notes.trim().slice(0, MAX_NOTES_LENGTH),
  };
}

/**
 * Add an entry to practice log (no duplicate IDs)
 */
export function addLog(log: PracticeLogEntry[], entry: PracticeLogEntry): PracticeLogEntry[] {
  return log.some(e => e.id === entry.id) ? log : [...log, entry];
}

/**
 * Remove an entry from practice log by ID
 */
export function removeLog(log: PracticeLogEntry[], id: string): PracticeLogEntry[] {
  return log.filter(e => e.id !== id);
}
