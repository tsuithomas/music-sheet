import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { createFakeBackend, FakeBackend } from './helpers/fakeAppsScript';
import {
  addLog,
  deleteLog,
  saveSongAnnotations,
  syncNow,
  getPendingCount,
} from '../src/sync/syncClient';
import {
  loadPracticeLog,
  savePracticeLog,
  loadAnnotations,
  loadAllAnnotations,
  saveAppsScriptUrl,
} from '../src/storage/localStore';
import { createEntry } from '../src/practice/logger';
import { SongAnnotations } from '../src/types';

const URL = 'https://script.google.com/macros/s/TEST/exec';

function remote(backend: FakeBackend) {
  return JSON.parse(backend.doGet().getContent());
}

function annotations(partial: Partial<SongAnnotations> = {}): SongAnnotations {
  return {
    transpose: 2,
    measuresPerRow: '2',
    fingeringNoteIds: ['m1-p0-n0'],
    octaveDownNoteIds: ['m3-p0-n7'],
    updatedAt: new Date('2026-12-08T10:00:00Z').toISOString(),
    ...partial,
  };
}

let backend: FakeBackend;

beforeEach(() => {
  localStorage.clear();
  backend = createFakeBackend();
  vi.stubGlobal('fetch', backend.fetch);
  saveAppsScriptUrl(URL);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Apps Script backend (real Code.gs on an in-memory sheet)', () => {
  it('sends POST as text/plain JSON (no CORS preflight) and stores the date as YYYY-MM-DD text', async () => {
    const entry = createEntry('amazing-grace', 'Amazing Grace', -3, 'breaths at m.9');
    expect(await addLog(entry)).toBe(true);

    const post = backend.requests.find(r => r.method === 'POST')!;
    expect(post.contentType).toBe('text/plain;charset=utf-8');
    expect(JSON.parse(post.body!)).toMatchObject({ action: 'addLog', entry: { id: entry.id } });

    const data = remote(backend);
    expect(data.ok).toBe(true);
    expect(data.practiceLog).toHaveLength(1);
    expect(data.practiceLog[0]).toMatchObject({
      id: entry.id,
      date: entry.date,
      songId: 'amazing-grace',
      transpose: -3,
      notes: 'breaths at m.9',
    });
  });

  it('round-trips annotations exactly (measuresPerRow stays a string, id lists stay arrays)', async () => {
    const anno = annotations();
    await saveSongAnnotations('song-a', anno);
    await saveSongAnnotations('song-a', { ...anno, transpose: -1 }); // upsert, not duplicate

    const data = remote(backend);
    expect(Object.keys(data.annotations)).toEqual(['song-a']);
    expect(data.annotations['song-a']).toEqual({ ...anno, transpose: -1 });
  });

  it('addLog is idempotent and deleteLog of a missing id still succeeds', async () => {
    const entry = createEntry('s', 'S', 0);
    await addLog(entry);
    await addLog(entry);
    expect(remote(backend).practiceLog).toHaveLength(1);
    expect(await deleteLog('does-not-exist')).toBe(true);
    expect(await deleteLog(entry.id)).toBe(true);
    expect(remote(backend).practiceLog).toHaveLength(0);
  });

  it('returns ok:false for unknown actions and malformed bodies', () => {
    const bad = JSON.parse(backend.doPost({ postData: { contents: '{not json' } }).getContent());
    expect(bad.ok).toBe(false);
    const unknown = JSON.parse(
      backend.doPost({ postData: { contents: JSON.stringify({ action: 'nope' }) } }).getContent()
    );
    expect(unknown.ok).toBe(false);
  });
});

describe('sync client', () => {
  it('queues while offline and uploads on the next sync', async () => {
    backend.online = false;
    const entry = createEntry('s', 'S', 0);
    expect(await addLog(entry)).toBe(false);
    expect(getPendingCount()).toBe(1);
    expect(loadPracticeLog()).toHaveLength(1);

    backend.online = true;
    const result = await syncNow();
    expect(result.success).toBe(true);
    expect(getPendingCount()).toBe(0);
    expect(remote(backend).practiceLog.map((e: { id: string }) => e.id)).toEqual([entry.id]);
  });

  it('uploads history recorded before the Apps Script URL was configured', async () => {
    saveAppsScriptUrl('');
    const a = createEntry('a', 'A', 0);
    const b = createEntry('b', 'B', 0);
    await addLog(a);
    await addLog(b);
    expect(backend.requests).toHaveLength(0);

    saveAppsScriptUrl(URL);
    const result = await syncNow();
    expect(result.success).toBe(true);
    expect(remote(backend).practiceLog).toHaveLength(2);
  });

  it('applies cloud annotations for songs never edited on this device', async () => {
    // Another device saved annotations to the sheet
    backend.doPost({
      postData: {
        contents: JSON.stringify({ action: 'saveAnnotations', songId: 'song-a', annotations: annotations() }),
      },
    });
    // This device has only looked at the song (defaults, never saved)
    expect(loadAnnotations('song-a').transpose).toBe(0);

    await syncNow();
    expect(loadAnnotations('song-a')).toEqual(annotations());
  });

  it('pushes newer local annotations and keeps newer remote ones', async () => {
    backend.doPost({
      postData: {
        contents: JSON.stringify({
          action: 'saveAnnotations',
          songId: 'remote-newer',
          annotations: annotations({ updatedAt: '2026-12-09T00:00:00.000Z', transpose: 5 }),
        }),
      },
    });
    backend.online = false;
    await saveSongAnnotations('local-only', annotations({ transpose: -4 }));
    await saveSongAnnotations(
      'remote-newer',
      annotations({ updatedAt: '2026-12-01T00:00:00.000Z', transpose: 1 })
    );
    backend.online = true;

    expect((await syncNow()).success).toBe(true);
    const data = remote(backend);
    expect(data.annotations['local-only'].transpose).toBe(-4);
    // The older queued edit must not overwrite the newer edit from the other device
    expect(data.annotations['remote-newer'].transpose).toBe(5);
    expect(loadAllAnnotations()['remote-newer'].transpose).toBe(5);
  });

  it('removes entries deleted on another device instead of re-uploading them', async () => {
    const entry = createEntry('s', 'S', 0);
    await addLog(entry); // confirmed by the cloud
    await syncNow();

    // Another device deletes it directly in the sheet
    backend.doPost({ postData: { contents: JSON.stringify({ action: 'deleteLog', id: entry.id }) } });

    await syncNow();
    expect(loadPracticeLog()).toHaveLength(0);
    expect(remote(backend).practiceLog).toHaveLength(0);
  });

  it('does not resurrect a locally deleted entry whose delete is still queued', async () => {
    const entry = createEntry('s', 'S', 0);
    await addLog(entry);

    backend.online = false;
    await deleteLog(entry.id);
    expect(getPendingCount()).toBe(1);

    // Sync attempt while the delete still cannot be sent: pull also fails, nothing changes
    expect((await syncNow()).success).toBe(false);
    expect(loadPracticeLog()).toHaveLength(0);

    backend.online = true;
    expect((await syncNow()).success).toBe(true);
    expect(loadPracticeLog()).toHaveLength(0);
    expect(remote(backend).practiceLog).toHaveLength(0);
  });

  it('cancels a queued upload instead of sending a delete when the entry never reached the cloud', async () => {
    backend.online = false;
    const entry = createEntry('s', 'S', 0);
    await addLog(entry);
    expect(getPendingCount()).toBe(1);
    expect(await deleteLog(entry.id)).toBe(true);
    expect(getPendingCount()).toBe(0);
  });

  it('only keeps the latest queued annotations per song', async () => {
    backend.online = false;
    await saveSongAnnotations('s', annotations({ transpose: 1 }));
    await saveSongAnnotations('s', annotations({ transpose: 2 }));
    await saveSongAnnotations('s', annotations({ transpose: 3 }));
    expect(getPendingCount()).toBe(1);
  });

  it('reports a clear error when the response is not JSON (e.g. wrong deployment access)', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>Sign in</html>', { status: 200 }));
    const result = await syncNow();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/JSON/);
  });

  it('local save always works without a URL and no request is made', async () => {
    saveAppsScriptUrl('');
    const entry = createEntry('s', 'S', 0);
    savePracticeLog([entry]);
    expect(await addLog(entry)).toBe(true);
    expect(loadPracticeLog()).toHaveLength(1);
    expect(backend.requests).toHaveLength(0);
  });
});
