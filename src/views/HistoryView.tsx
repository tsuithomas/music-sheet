// History view component
import { useState, useRef, useEffect } from 'react';
import { PracticeLogEntry } from '../types';
import { groupByDate, calculateStats, getLocalDate } from '../practice/stats';

interface HistoryViewProps {
  log: PracticeLogEntry[];
  onRemove: (id: string) => void;
  onUndo: (entry: PracticeLogEntry) => void;
}

const UNDO_WINDOW_MS = 5000;

export function HistoryView({ log, onRemove, onUndo }: HistoryViewProps) {
  const [undoEntry, setUndoEntry] = useState<PracticeLogEntry | null>(null);
  const undoTimerRef = useRef<number>();

  useEffect(() => () => window.clearTimeout(undoTimerRef.current), []);

  const today = getLocalDate();
  const grouped = groupByDate(log);
  const stats = calculateStats(log, today);
  const todayEntries = grouped.find(g => g.date === today)?.entries ?? [];

  const handleRemove = (entry: PracticeLogEntry) => {
    onRemove(entry.id);
    setUndoEntry(entry);
    window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => setUndoEntry(null), UNDO_WINDOW_MS);
  };

  const handleUndo = () => {
    if (undoEntry) {
      onUndo(undoEntry);
      setUndoEntry(null);
      window.clearTimeout(undoTimerRef.current);
    }
  };

  const maxSongCount = stats.topSongs.length > 0 ? stats.topSongs[0].count : 1;

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6">
      <div className="max-w-3xl mx-auto pb-12">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">練習歷史</h1>
          <p className="text-xs text-stone-500 mt-0.5">追蹤每日小號練習紀錄與連續天數</p>
        </div>

        {/* Stats summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
          <div className="bg-white border border-stone-200 rounded-2xl p-4 shadow-2xs">
            <div className="text-xs font-medium text-stone-500 mb-1">累積練習次數</div>
            <div className="text-3xl font-bold text-amber-700 tabular-nums">
              {stats.totalSessions}
            </div>
          </div>
          <div className="bg-white border border-stone-200 rounded-2xl p-4 shadow-2xs">
            <div className="text-xs font-medium text-stone-500 mb-1">連續練習天數</div>
            <div className="text-3xl font-bold text-emerald-600 tabular-nums">
              {stats.streak}
              <span className="text-sm font-medium text-stone-400 ml-1">天</span>
            </div>
          </div>
          <div className="bg-white border border-stone-200 rounded-2xl p-4 shadow-2xs">
            <div className="text-xs font-medium text-stone-500 mb-1">最常練習樂曲</div>
            <div className="text-sm font-semibold text-stone-900 truncate">
              {stats.topSongs.length > 0 ? stats.topSongs[0].title : '尚無紀錄'}
            </div>
            <div className="text-xs text-stone-400 mt-0.5 tabular-nums">
              {stats.topSongs.length > 0 ? `${stats.topSongs[0].count} 次` : '—'}
            </div>
          </div>
        </div>

        {/* Today's entries */}
        <section className="mb-6">
          <h2 className="font-bold text-base text-stone-900 mb-3 flex items-center gap-2">
            <span>今日練習</span>
            <span className="text-xs font-normal text-stone-400 tabular-nums">({today})</span>
          </h2>
          {todayEntries.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-6 text-center text-sm text-stone-500">
              今天還沒有練習紀錄，從樂曲庫挑一首開始吹吧！
            </div>
          ) : (
            <div className="space-y-2">
              {todayEntries.map(entry => (
                <div
                  key={entry.id}
                  className="bg-white border border-stone-200 rounded-2xl p-3.5 flex justify-between items-center gap-3 shadow-2xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-stone-900 truncate">
                      {entry.title}
                    </div>
                    <div className="text-xs text-stone-500 mt-0.5 tabular-nums">
                      {entry.transpose !== 0 &&
                        `移調 ${entry.transpose > 0 ? '+' : ''}${entry.transpose} · `}
                      {new Date(entry.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {entry.notes && ` · ${entry.notes}`}
                    </div>
                  </div>
                  <button
                    onClick={() => handleRemove(entry)}
                    className="px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                  >
                    移除
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Top songs */}
        {stats.topSongs.length > 0 && (
          <section className="mb-6">
            <h2 className="font-bold text-base text-stone-900 mb-3">練習排行榜</h2>
            <div className="bg-white border border-stone-200 rounded-2xl p-4 space-y-3 shadow-2xs">
              {stats.topSongs.map((song, i) => (
                <div key={song.songId}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-medium text-stone-800 truncate pr-3">
                      {i + 1}. {song.title}
                    </span>
                    <span className="text-stone-500 tabular-nums shrink-0">{song.count} 次</span>
                  </div>
                  <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-600 rounded-full"
                      style={{ width: `${Math.max(8, (song.count / maxSongCount) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Historical entries */}
        <section>
          <h2 className="font-bold text-base text-stone-900 mb-3">過往紀錄</h2>
          {grouped.filter(g => g.date !== today).length === 0 ? (
            <p className="text-sm text-stone-500">尚無其他日期的練習紀錄。</p>
          ) : (
            <div className="space-y-4">
              {grouped
                .filter(g => g.date !== today)
                .map(group => (
                  <div key={group.date}>
                    <h3 className="text-xs font-semibold text-stone-500 uppercase tracking-wider mb-2 tabular-nums">
                      {group.date}
                    </h3>
                    <div className="space-y-2">
                      {group.entries.map(entry => (
                        <div
                          key={entry.id}
                          className="bg-white border border-stone-200 rounded-2xl p-3.5 shadow-2xs"
                        >
                          <div className="font-medium text-sm text-stone-900">{entry.title}</div>
                          <div className="text-xs text-stone-500 mt-0.5 tabular-nums">
                            {entry.transpose !== 0 &&
                              `移調 ${entry.transpose > 0 ? '+' : ''}${entry.transpose} · `}
                            {new Date(entry.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            {entry.notes && ` · ${entry.notes}`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>

      {/* Undo toast */}
      {undoEntry && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-stone-900 text-stone-50 px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-4 z-50 text-sm">
          <span>已移除「{undoEntry.title}」</span>
          <button
            onClick={handleUndo}
            className="text-amber-300 hover:text-amber-200 font-semibold"
          >
            復原
          </button>
        </div>
      )}
    </div>
  );
}
