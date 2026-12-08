// Main App component
import { useState, useEffect, useCallback, useRef } from 'react';
import { CatalogEntry, PracticeLogEntry } from './types';
import { loadCatalog } from './catalog/loadCatalog';
import { LibraryView } from './views/LibraryView';
import { SheetViewer } from './views/SheetViewer';
import { HistoryView } from './views/HistoryView';
import { SettingsModal } from './views/SettingsModal';
import { loadPracticeLog, savePracticeLog } from './storage/localStore';
import {
  addLog as syncAddLog,
  deleteLog as syncDeleteLog,
  syncNow,
  isSyncConfigured,
  getPendingCount,
} from './sync/syncClient';
import { createEntry, getLocalDate, addLog, removeLog } from './practice/logger';

type View = 'library' | 'sheet' | 'history';
type SyncStatus = 'synced' | 'pending' | 'error';

function App() {
  const [view, setView] = useState<View>('library');
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<CatalogEntry | null>(null);
  const [practiceLog, setPracticeLogState] = useState<PracticeLogEntry[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('synced');
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number>();

  // Mirror of practiceLog so handlers never act on a stale closure
  const practiceLogRef = useRef<PracticeLogEntry[]>([]);
  const setPracticeLog = useCallback((log: PracticeLogEntry[]) => {
    practiceLogRef.current = log;
    setPracticeLogState(log);
  }, []);

  const today = getLocalDate();

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const refreshSyncStatus = useCallback((lastResultOk = true) => {
    if (!isSyncConfigured()) {
      setSyncStatus('synced');
      return;
    }
    setSyncStatus(lastResultOk && getPendingCount() === 0 ? 'synced' : 'error');
  }, []);

  const runSync = useCallback(async () => {
    if (!isSyncConfigured()) {
      setSyncStatus('synced');
      return;
    }
    setSyncStatus('pending');
    const result = await syncNow();
    setPracticeLog(loadPracticeLog());
    refreshSyncStatus(result.success);
  }, [refreshSyncStatus, setPracticeLog]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        setLoading(true);
        const catalog = await loadCatalog('./');
        if (cancelled) return;
        setEntries(catalog);
        setPracticeLog(loadPracticeLog());
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '無法載入樂曲目錄');
      } finally {
        if (!cancelled) setLoading(false);
      }
      // Cloud sync runs after the library is shown; it never blocks the UI
      if (!cancelled) runSync().catch(console.error);
    }
    init();
    return () => {
      cancelled = true;
    };
  }, [runSync, setPracticeLog]);

  // Retry queued uploads when the connection comes back
  useEffect(() => {
    const onOnline = () => {
      runSync().catch(console.error);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [runSync]);

  useEffect(() => () => window.clearTimeout(toastTimerRef.current), []);

  const trackSync = useCallback(
    (promise: Promise<boolean>) => {
      promise
        .then(ok => refreshSyncStatus(ok))
        .catch(err => {
          console.error(err);
          refreshSyncStatus(false);
        });
    },
    [refreshSyncStatus]
  );

  const handleSelectSong = (entry: CatalogEntry) => {
    setSelectedEntry(entry);
    setView('sheet');
  };

  const handleLogPractice = (entry: CatalogEntry, transpose: number, notes = '') => {
    const logEntry = createEntry(entry.id, entry.title, transpose, notes);
    const newLog = addLog(practiceLogRef.current, logEntry);
    setPracticeLog(newLog);
    savePracticeLog(newLog);
    showToast(`已記錄練習「${entry.title}」`);
    trackSync(syncAddLog(logEntry));
  };

  const handlePlayedToday = (entry: CatalogEntry) => {
    handleLogPractice(entry, 0);
  };

  const handleRemoveLog = (id: string) => {
    const newLog = removeLog(practiceLogRef.current, id);
    setPracticeLog(newLog);
    savePracticeLog(newLog);
    trackSync(syncDeleteLog(id));
  };

  const handleUndo = (entry: PracticeLogEntry) => {
    const newLog = addLog(practiceLogRef.current, entry);
    setPracticeLog(newLog);
    savePracticeLog(newLog);
    trackSync(syncAddLog(entry));
  };

  const handleBack = () => {
    setSelectedEntry(null);
    setView('library');
  };

  const todayCount = practiceLog.filter(e => e.date === today).length;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen bg-[#F8F7F4]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-amber-700 border-t-transparent mx-auto mb-3" />
          <p className="text-sm font-medium text-stone-600">載入樂曲庫中...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-screen bg-[#F8F7F4] p-4">
        <div className="bg-white border border-stone-200 rounded-2xl shadow-sm p-6 max-w-md w-full text-center">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-3 text-xl font-bold">
            !
          </div>
          <h2 className="text-lg font-semibold text-stone-900 mb-1">無法載入樂曲庫</h2>
          <p className="text-sm text-stone-600 mb-5">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-amber-700 text-white text-sm font-medium rounded-lg hover:bg-amber-800 transition-colors"
          >
            重新載入
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-[#F8F7F4] text-stone-900">
      {/* Header */}
      <header className="bg-white/95 backdrop-blur border-b border-stone-200 px-4 py-2.5 flex items-center justify-between shrink-0 z-20">
        <button
          onClick={() => {
            setSelectedEntry(null);
            setView('library');
          }}
          aria-label="回到樂曲庫"
          className="flex items-center gap-2.5 text-left group focus:outline-none min-w-0"
        >
          <span className="w-8 h-8 rounded-lg bg-amber-700 text-white flex items-center justify-center text-base shadow-sm group-hover:bg-amber-800 transition-colors">
            ♫
          </span>
          <div className="hidden min-[430px]:block">
            <h1 className="text-sm sm:text-base font-bold tracking-tight text-stone-900 leading-tight whitespace-nowrap">
              Trumpet Sheet Reader
            </h1>
            <p className="text-[11px] text-stone-500 leading-tight hidden sm:block">
              Bb 小號樂譜與練習助手 · {entries.length} 首樂曲
            </p>
          </div>
        </button>

        <nav className="flex items-center gap-1 sm:gap-1.5 shrink-0" aria-label="主要導覽">
          <button
            onClick={() => setView('library')}
            className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
              view === 'library' || view === 'sheet'
                ? 'bg-amber-700 text-white shadow-sm'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            樂曲庫
          </button>
          <button
            onClick={() => setView('history')}
            className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              view === 'history'
                ? 'bg-amber-700 text-white shadow-sm'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <span>練習歷史</span>
            {todayCount > 0 && (
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${
                  view === 'history'
                    ? 'bg-amber-600 text-white'
                    : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {todayCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap text-stone-600 hover:bg-stone-100 hover:text-stone-900 transition-colors"
            aria-label="開啟設定"
          >
            設定
          </button>
          {syncStatus === 'pending' && (
            <span className="text-xs px-2 py-1 rounded-full font-medium bg-amber-100 text-amber-800">
              同步中
            </span>
          )}
          {syncStatus === 'error' && (
            <button
              type="button"
              onClick={() => runSync().catch(console.error)}
              title="有資料尚未上傳到 Google Sheets，點擊重試"
              className="text-xs px-2 py-1 rounded-full font-medium bg-red-100 text-red-700 hover:bg-red-200"
            >
              未同步 · 重試
            </button>
          )}
        </nav>
      </header>

      {/* Main content */}
      <main className="flex-1 overflow-hidden relative">
        {view === 'library' && (
          <LibraryView
            entries={entries}
            practiceLog={practiceLog}
            onSelectSong={handleSelectSong}
            onPlayedToday={handlePlayedToday}
            todayDate={today}
          />
        )}

        {view === 'sheet' && selectedEntry && (
          <SheetViewer
            key={selectedEntry.id}
            entry={selectedEntry}
            playedToday={practiceLog.some(
              e => e.date === today && e.songId === selectedEntry.id
            )}
            onBack={handleBack}
            onLogPractice={handleLogPractice}
            onAnnotationsSynced={ok => refreshSyncStatus(ok)}
          />
        )}

        {view === 'history' && (
          <HistoryView
            log={practiceLog}
            onRemove={handleRemoveLog}
            onUndo={handleUndo}
          />
        )}
      </main>

      {/* Subtle toast feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 bg-stone-900 text-stone-50 text-sm px-4 py-2.5 rounded-xl shadow-lg border border-stone-700 flex items-center gap-2"
        >
          <span className="text-emerald-400">✓</span>
          <span>{toast}</span>
        </div>
      )}

      {/* Settings modal */}
      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSynced={ok => {
          setPracticeLog(loadPracticeLog());
          refreshSyncStatus(ok);
        }}
      />
    </div>
  );
}

export default App;
