// Merge logic for sync
import { PracticeLogEntry, SongAnnotations } from '../types';

function timeOf(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Merge practice logs by ID (local wins for the same ID), newest first
 */
export function mergeLogs(
  local: PracticeLogEntry[],
  remote: PracticeLogEntry[]
): PracticeLogEntry[] {
  const byId = new Map<string, PracticeLogEntry>();
  remote.forEach(entry => byId.set(entry.id, entry));
  local.forEach(entry => byId.set(entry.id, entry));
  return Array.from(byId.values()).sort((a, b) => timeOf(b.timestamp) - timeOf(a.timestamp));
}

/**
 * Merge annotations per song (newer updatedAt wins; ties keep local)
 */
export function mergeAnnotations(
  local: Record<string, SongAnnotations>,
  remote: Record<string, SongAnnotations>
): Record<string, SongAnnotations> {
  const result: Record<string, SongAnnotations> = { ...local };
  Object.entries(remote).forEach(([songId, remoteAnno]) => {
    const localAnno = local[songId];
    if (!localAnno || timeOf(remoteAnno.updatedAt) > timeOf(localAnno.updatedAt)) {
      result[songId] = remoteAnno;
    }
  });
  return result;
}
