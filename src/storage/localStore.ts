// Local storage management
import {
  SongAnnotations,
  PracticeLogEntry,
  MeasuresPerRow,
  MEASURES_PER_ROW_OPTIONS,
  defaultSongAnnotations,
} from '../types';

const KEYS = {
  PRACTICE_LOG: 'trumpet-sheet-log',
  ANNOTATIONS: 'trumpet-sheet-annotations',
  PENDING_SYNC: 'trumpet-sheet-pending',
  SYNCED_LOG_IDS: 'trumpet-sheet-synced-log-ids',
  APPS_SCRIPT_URL: 'trumpet-sheet-apps-url',
};

export type PendingOperation =
  | { action: 'addLog'; data: { entry: PracticeLogEntry } }
  | { action: 'deleteLog'; data: { id: string } }
  | { action: 'saveAnnotations'; data: { songId: string; annotations: SongAnnotations } };

function readJson<T>(key: string, fallback: T): T {
  try {
    const data = localStorage.getItem(key);
    if (!data) return fallback;
    return JSON.parse(data) as T;
  } catch (e) {
    console.error(`Failed to read ${key}:`, e);
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.error(`Failed to write ${key}:`, e);
  }
}

/**
 * Normalize a practice log entry coming from storage or the network.
 * Returns null when required fields are missing.
 */
export function normalizeLogEntry(raw: unknown): PracticeLogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const id = e.id == null ? '' : String(e.id);
  const songId = e.songId == null ? '' : String(e.songId);
  if (!id || !songId) return null;

  // Accept "YYYY-MM-DD" or an ISO timestamp (keep the date part)
  const rawDate = e.date == null ? '' : String(e.date);
  const date = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : '';
  if (!date) return null;

  const transpose = Number(e.transpose);
  return {
    id,
    date,
    timestamp: e.timestamp == null ? `${date}T00:00:00.000Z` : String(e.timestamp),
    songId,
    title: e.title == null ? songId : String(e.title),
    transpose: Number.isFinite(transpose) ? Math.max(-12, Math.min(12, Math.round(transpose))) : 0,
    notes: e.notes == null ? '' : String(e.notes),
  };
}

/**
 * Normalize annotations coming from storage or the network.
 */
export function normalizeAnnotations(raw: unknown): SongAnnotations | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;

  const toIdList = (v: unknown): string[] => {
    let list = v;
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list);
      } catch {
        return [];
      }
    }
    return Array.isArray(list) ? Array.from(new Set(list.map(String).filter(Boolean))) : [];
  };

  const transpose = Number(a.transpose);
  const mprRaw = String(a.measuresPerRow ?? 'Auto') as MeasuresPerRow;
  const updatedAt = a.updatedAt ? String(a.updatedAt) : new Date(0).toISOString();

  return {
    transpose: Number.isFinite(transpose) ? Math.max(-12, Math.min(12, Math.round(transpose))) : 0,
    measuresPerRow: MEASURES_PER_ROW_OPTIONS.includes(mprRaw) ? mprRaw : 'Auto',
    fingeringNoteIds: toIdList(a.fingeringNoteIds),
    octaveDownNoteIds: toIdList(a.octaveDownNoteIds),
    updatedAt: Number.isNaN(new Date(updatedAt).getTime()) ? new Date(0).toISOString() : updatedAt,
  };
}

/**
 * Deduplicate practice log entries by ID (preserving order) and drop malformed rows
 */
function cleanLog(log: unknown[]): PracticeLogEntry[] {
  const seen = new Set<string>();
  const result: PracticeLogEntry[] = [];
  for (const raw of log) {
    const entry = normalizeLogEntry(raw);
    if (entry && !seen.has(entry.id)) {
      seen.add(entry.id);
      result.push(entry);
    }
  }
  return result;
}

/**
 * Save practice log to localStorage (deduplicated by ID)
 */
export function savePracticeLog(log: PracticeLogEntry[]): void {
  writeJson(KEYS.PRACTICE_LOG, cleanLog(log));
}

/**
 * Load practice log from localStorage (auto-cleaning any duplicate IDs)
 */
export function loadPracticeLog(): PracticeLogEntry[] {
  const parsed = readJson<unknown>(KEYS.PRACTICE_LOG, []);
  if (!Array.isArray(parsed)) return [];
  const cleaned = cleanLog(parsed);
  if (cleaned.length !== parsed.length) {
    writeJson(KEYS.PRACTICE_LOG, cleaned);
  }
  return cleaned;
}

/**
 * Load all stored annotations (only songs that have actually been saved)
 */
export function loadAllAnnotations(): Record<string, SongAnnotations> {
  const raw = readJson<unknown>(KEYS.ANNOTATIONS, {});
  const result: Record<string, SongAnnotations> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [songId, value] of Object.entries(raw as Record<string, unknown>)) {
    const normalized = normalizeAnnotations(value);
    if (normalized) result[songId] = normalized;
  }
  return result;
}

/**
 * Save song annotations to localStorage
 */
export function saveAnnotations(songId: string, annotations: SongAnnotations): void {
  const all = loadAllAnnotations();
  all[songId] = annotations;
  writeJson(KEYS.ANNOTATIONS, all);
}

/**
 * Load annotations for a specific song (defaults when never saved)
 */
export function loadAnnotations(songId: string): SongAnnotations {
  return loadAllAnnotations()[songId] ?? defaultSongAnnotations();
}

/**
 * Pending sync operations (queued while offline or when a request fails)
 */
export function savePendingSync(operations: PendingOperation[]): void {
  writeJson(KEYS.PENDING_SYNC, operations);
}

export function loadPendingSync(): PendingOperation[] {
  const parsed = readJson<unknown>(KEYS.PENDING_SYNC, []);
  return Array.isArray(parsed) ? (parsed as PendingOperation[]) : [];
}

export function clearPendingSync(): void {
  localStorage.removeItem(KEYS.PENDING_SYNC);
}

/**
 * IDs of practice log entries the cloud has confirmed.
 * Used to tell "deleted on another device" apart from "created offline, not yet uploaded".
 */
export function loadSyncedLogIds(): Set<string> {
  const parsed = readJson<unknown>(KEYS.SYNCED_LOG_IDS, []);
  return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
}

export function saveSyncedLogIds(ids: Set<string>): void {
  writeJson(KEYS.SYNCED_LOG_IDS, Array.from(ids));
}

/**
 * Save Apps Script URL (empty string clears it and falls back to VITE_APPS_SCRIPT_URL)
 */
export function saveAppsScriptUrl(url: string): void {
  try {
    const trimmed = url.trim();
    if (trimmed) {
      localStorage.setItem(KEYS.APPS_SCRIPT_URL, trimmed);
    } else {
      localStorage.removeItem(KEYS.APPS_SCRIPT_URL);
    }
  } catch (e) {
    console.error('Failed to save Apps Script URL:', e);
  }
}

/**
 * Load Apps Script URL (with fallback to env variable)
 */
export function loadAppsScriptUrl(): string | null {
  try {
    const stored = localStorage.getItem(KEYS.APPS_SCRIPT_URL);
    if (stored) return stored;
  } catch (e) {
    console.error('Failed to load Apps Script URL:', e);
  }
  const envUrl = import.meta.env.VITE_APPS_SCRIPT_URL;
  return envUrl && isValidAppsScriptUrl(envUrl) ? envUrl : null;
}

/**
 * Validate Apps Script URL
 */
export function isValidAppsScriptUrl(url: string): boolean {
  return url.trim().startsWith('https://script.google.com/');
}
