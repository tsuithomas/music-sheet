// Sync client for Google Apps Script.
// POST bodies are sent as text/plain so the browser does not issue a CORS preflight,
// which Google Apps Script web apps cannot answer.
import { PracticeLogEntry, SongAnnotations } from '../types';
import {
  PendingOperation,
  loadAppsScriptUrl,
  savePendingSync,
  loadPendingSync,
  savePracticeLog,
  loadPracticeLog,
  saveAnnotations,
  loadAllAnnotations,
  loadSyncedLogIds,
  saveSyncedLogIds,
  normalizeLogEntry,
  normalizeAnnotations,
} from '../storage/localStore';
import { mergeLogs, mergeAnnotations } from './merge';

export interface SyncResult {
  success: boolean;
  syncedCount: number;
  error?: string;
}

function enqueue(op: PendingOperation): void {
  const pending = loadPendingSync();
  if (op.action === 'saveAnnotations') {
    // Only the latest annotations per song matter
    const filtered = pending.filter(
      p => !(p.action === 'saveAnnotations' && p.data.songId === op.data.songId)
    );
    filtered.push(op);
    savePendingSync(filtered);
    return;
  }
  pending.push(op);
  savePendingSync(pending);
}

function markSynced(id: string, synced: boolean): void {
  const ids = loadSyncedLogIds();
  if (synced) ids.add(id);
  else ids.delete(id);
  saveSyncedLogIds(ids);
}

/**
 * Post an action to Apps Script. Throws on network/HTTP/script errors.
 */
async function postAction(url: string, action: string, data: Record<string, unknown>): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...data }),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  let result: { ok?: boolean; error?: string };
  try {
    result = (await response.json()) as { ok?: boolean; error?: string };
  } catch {
    throw new Error('Apps Script 回應不是 JSON（請確認部署設定為「所有人」可存取）');
  }
  if (!result.ok) {
    throw new Error(result.error || 'Apps Script 回報錯誤');
  }
}

async function sendOperation(url: string, op: PendingOperation): Promise<void> {
  if (op.action === 'addLog') {
    await postAction(url, 'addLog', { entry: op.data.entry });
    markSynced(op.data.entry.id, true);
  } else if (op.action === 'deleteLog') {
    await postAction(url, 'deleteLog', { id: op.data.id });
    markSynced(op.data.id, false);
  } else if (op.action === 'saveAnnotations') {
    await postAction(url, 'saveAnnotations', {
      songId: op.data.songId,
      annotations: op.data.annotations,
    });
  }
}

/**
 * Send immediately when a URL is configured; queue on failure.
 * Returns true when nothing is left unsynced (or sync is not configured).
 */
async function sendOrQueue(op: PendingOperation): Promise<boolean> {
  const url = loadAppsScriptUrl();
  if (!url) return true;
  try {
    await sendOperation(url, op);
    return true;
  } catch {
    enqueue(op);
    return false;
  }
}

/**
 * Add a practice log entry (saved locally first, then synced)
 */
export async function addLog(entry: PracticeLogEntry): Promise<boolean> {
  const log = loadPracticeLog();
  if (!log.some(e => e.id === entry.id)) {
    log.push(entry);
    savePracticeLog(log);
  }
  return sendOrQueue({ action: 'addLog', data: { entry } });
}

/**
 * Delete a practice log entry (removed locally first, then synced)
 */
export async function deleteLog(id: string): Promise<boolean> {
  savePracticeLog(loadPracticeLog().filter(e => e.id !== id));

  // If the entry never reached the cloud, cancelling the queued upload is enough
  const pending = loadPendingSync();
  const hadPendingAdd = pending.some(p => p.action === 'addLog' && p.data.entry.id === id);
  if (hadPendingAdd) {
    savePendingSync(pending.filter(p => !(p.action === 'addLog' && p.data.entry.id === id)));
    return true;
  }
  return sendOrQueue({ action: 'deleteLog', data: { id } });
}

/**
 * Save song annotations (saved locally first, then synced)
 */
export async function saveSongAnnotations(
  songId: string,
  annotations: SongAnnotations
): Promise<boolean> {
  saveAnnotations(songId, annotations);
  return sendOrQueue({ action: 'saveAnnotations', data: { songId, annotations } });
}

/**
 * Number of operations waiting to be uploaded
 */
export function getPendingCount(): number {
  return loadPendingSync().length;
}

/**
 * Fetch and validate remote data from Apps Script
 */
async function fetchRemoteData(url: string): Promise<{
  practiceLog: PracticeLogEntry[];
  annotations: Record<string, SongAnnotations>;
}> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  let body: Record<string, unknown>;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new Error('Apps Script 回應不是 JSON（請確認部署設定為「所有人」可存取）');
  }
  if (body.ok === false) {
    throw new Error(String(body.error || 'Apps Script 回報錯誤'));
  }
  if (!Array.isArray(body.practiceLog) || !body.annotations || typeof body.annotations !== 'object') {
    throw new Error('Apps Script 回應格式不正確');
  }

  const practiceLog = body.practiceLog
    .map(normalizeLogEntry)
    .filter((e): e is PracticeLogEntry => e !== null);

  const annotations: Record<string, SongAnnotations> = {};
  for (const [songId, raw] of Object.entries(body.annotations as Record<string, unknown>)) {
    const normalized = normalizeAnnotations(raw);
    if (normalized) annotations[songId] = normalized;
  }

  return { practiceLog, annotations };
}

let syncInFlight: Promise<SyncResult> | null = null;

/**
 * Upload queued operations, then two-way merge with the cloud.
 * Concurrent calls share one in-flight sync.
 */
export function syncNow(): Promise<SyncResult> {
  if (!syncInFlight) {
    syncInFlight = runSync().finally(() => {
      syncInFlight = null;
    });
  }
  return syncInFlight;
}

async function runSync(): Promise<SyncResult> {
  const url = loadAppsScriptUrl();
  if (!url) {
    return { success: false, syncedCount: 0, error: '尚未設定 Apps Script 網址' };
  }

  let syncedCount = 0;

  try {
    // 1. Flush queued operations in order; keep failures for the next attempt
    const remaining: PendingOperation[] = [];
    for (const op of loadPendingSync()) {
      try {
        await sendOperation(url, op);
        syncedCount++;
      } catch {
        remaining.push(op);
      }
    }
    savePendingSync(remaining);

    const pendingDeleteIds = new Set(
      remaining.filter(p => p.action === 'deleteLog').map(p => (p.data as { id: string }).id)
    );
    const pendingAddIds = new Set(
      remaining
        .filter(p => p.action === 'addLog')
        .map(p => (p.data as { entry: PracticeLogEntry }).entry.id)
    );
    const pendingAnnoSongs = new Set(
      remaining
        .filter(p => p.action === 'saveAnnotations')
        .map(p => (p.data as { songId: string }).songId)
    );

    // 2. Pull the cloud copy
    const remote = await fetchRemoteData(url);
    const remoteIds = new Set(remote.practiceLog.map(e => e.id));

    // 3. Reconcile practice log
    const syncedIds = loadSyncedLogIds();
    const keptLocal: PracticeLogEntry[] = [];
    for (const entry of loadPracticeLog()) {
      if (remoteIds.has(entry.id)) {
        keptLocal.push(entry);
        continue;
      }
      if (syncedIds.has(entry.id) && !pendingAddIds.has(entry.id)) {
        // The cloud had it before and no longer does: deleted on another device
        continue;
      }
      keptLocal.push(entry);
      if (!pendingAddIds.has(entry.id)) {
        // Created before sync was configured (or lost): upload it now
        try {
          await postAction(url, 'addLog', { entry });
          remoteIds.add(entry.id);
          syncedCount++;
        } catch {
          enqueue({ action: 'addLog', data: { entry } });
        }
      }
    }

    const remoteKept = remote.practiceLog.filter(e => !pendingDeleteIds.has(e.id));
    const previousLocalIds = new Set(keptLocal.map(e => e.id));
    syncedCount += remoteKept.filter(e => !previousLocalIds.has(e.id)).length;
    savePracticeLog(mergeLogs(keptLocal, remoteKept));
    saveSyncedLogIds(new Set(Array.from(remoteIds).filter(id => !pendingDeleteIds.has(id))));

    // 4. Reconcile annotations (newer updatedAt wins; push local winners)
    const localAnnotations = loadAllAnnotations();
    const merged = mergeAnnotations(localAnnotations, remote.annotations);
    for (const [songId, annotations] of Object.entries(merged)) {
      saveAnnotations(songId, annotations);
      const remoteAnno = remote.annotations[songId];
      const localWins =
        !remoteAnno ||
        new Date(annotations.updatedAt).getTime() > new Date(remoteAnno.updatedAt).getTime();
      if (localWins && !pendingAnnoSongs.has(songId)) {
        try {
          await postAction(url, 'saveAnnotations', { songId, annotations });
          syncedCount++;
        } catch {
          enqueue({ action: 'saveAnnotations', data: { songId, annotations } });
        }
      } else if (!localWins && localAnnotations[songId] !== annotations) {
        syncedCount++;
      }
    }

    const stillPending = loadPendingSync().length;
    if (stillPending > 0) {
      return {
        success: false,
        syncedCount,
        error: `還有 ${stillPending} 筆資料未能上傳，稍後會自動重試`,
      };
    }
    return { success: true, syncedCount };
  } catch (e) {
    return {
      success: false,
      syncedCount,
      error: e instanceof Error ? e.message : '未知錯誤',
    };
  }
}

/**
 * Check if a sync URL is configured
 */
export function isSyncConfigured(): boolean {
  return !!loadAppsScriptUrl();
}
