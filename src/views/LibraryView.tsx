// Library view component
import { useState, useMemo } from 'react';
import {
  CatalogEntry,
  PracticeLogEntry,
  Level,
  SongType,
  Ensemble,
  LEVELS,
  SONG_TYPES,
  ENSEMBLES,
} from '../types';
import { filterCatalog, FilterOptions } from '../filter/filterCatalog';
import { practicedToday } from '../practice/stats';

interface LibraryViewProps {
  entries: CatalogEntry[];
  practiceLog: PracticeLogEntry[];
  onSelectSong: (entry: CatalogEntry) => void;
  onPlayedToday: (entry: CatalogEntry) => void;
  todayDate: string;
}

type SortBy = 'title' | 'level' | 'songType' | 'key';
type PracticeWindow = null | 7 | 14 | 30;

function practicedWithinLastDays(log: PracticeLogEntry[], songId: string, todayDate: string, days: number): boolean {
  const todayMs = new Date(`${todayDate}T00:00:00`).getTime();
  const msPerDay = 24 * 60 * 60 * 1000;
  return log.some(entry => {
    if (entry.songId !== songId || !entry.date) return false;
    const entryMs = new Date(`${entry.date}T00:00:00`).getTime();
    if (Number.isNaN(entryMs)) return false;
    const diffDays = Math.floor((todayMs - entryMs) / msPerDay);
    return diffDays >= 0 && diffDays < days;
  });
}

const SONG_TYPE_COLORS: Record<SongType, string> = {
  Hymn: 'bg-purple-50 text-purple-800 border-purple-200',
  Christmas: 'bg-rose-50 text-rose-800 border-rose-200',
  'Pop Music': 'bg-pink-50 text-pink-800 border-pink-200',
  'Film & Anime': 'bg-sky-50 text-sky-800 border-sky-200',
  Classic: 'bg-amber-50 text-amber-900 border-amber-200',
  Jazz: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  'Practice Song': 'bg-teal-50 text-teal-800 border-teal-200',
  'Folk & Patriotic': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Other: 'bg-stone-100 text-stone-700 border-stone-200',
};

const LEVEL_STYLES: Record<Level, { dot: string; badge: string }> = {
  Beginner: {
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  Intermediate: {
    dot: 'bg-amber-500',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  Advanced: {
    dot: 'bg-rose-500',
    badge: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

const LEVEL_ORDER: Record<Level, number> = {
  Beginner: 0,
  Intermediate: 1,
  Advanced: 2,
};

export function LibraryView({
  entries,
  practiceLog,
  onSelectSong,
  onPlayedToday,
  todayDate,
}: LibraryViewProps) {
  const [search, setSearch] = useState('');
  const [selectedLevels, setSelectedLevels] = useState<Level[]>([]);
  const [selectedSongTypes, setSelectedSongTypes] = useState<SongType[]>([]);
  const [selectedEnsembles, setSelectedEnsembles] = useState<Ensemble[]>([]);
  const [sortBy, setSortBy] = useState<SortBy>('title');
  const [practiceWindow, setPracticeWindow] = useState<PracticeWindow>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const filterOptions: FilterOptions = useMemo(
    () => ({
      levels: selectedLevels.length > 0 ? selectedLevels : undefined,
      songTypes: selectedSongTypes.length > 0 ? selectedSongTypes : undefined,
      ensembles: selectedEnsembles.length > 0 ? selectedEnsembles : undefined,
      search: search || undefined,
    }),
    [selectedLevels, selectedSongTypes, selectedEnsembles, search]
  );

  // Live facet counts
  const counts = useMemo(() => {
    const songTypes: Record<string, number> = {};
    const levels: Record<string, number> = {};
    const ensembles: Record<string, number> = {};
    for (const e of entries) {
      songTypes[e.songType] = (songTypes[e.songType] || 0) + 1;
      levels[e.level] = (levels[e.level] || 0) + 1;
      ensembles[e.ensemble] = (ensembles[e.ensemble] || 0) + 1;
    }
    const within7 = entries.filter(e => practicedWithinLastDays(practiceLog, e.id, todayDate, 7)).length;
    const within14 = entries.filter(e => practicedWithinLastDays(practiceLog, e.id, todayDate, 14)).length;
    const within30 = entries.filter(e => practicedWithinLastDays(practiceLog, e.id, todayDate, 30)).length;
    return { songTypes, levels, ensembles, within7, within14, within30 };
  }, [entries, practiceLog, todayDate]);

  const filteredEntries = useMemo(() => {
    let result = filterCatalog(entries, filterOptions);

    if (practiceWindow !== null) {
      result = result.filter(e => practicedWithinLastDays(practiceLog, e.id, todayDate, practiceWindow));
    }

    return [...result].sort((a, b) => {
      if (sortBy === 'level') {
        return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.title.localeCompare(b.title);
      }
      if (sortBy === 'songType') {
        return a.songType.localeCompare(b.songType) || a.title.localeCompare(b.title);
      }
      if (sortBy === 'key') {
        return a.defaultKey.localeCompare(b.defaultKey) || a.title.localeCompare(b.title);
      }
      return a.title.localeCompare(b.title);
    });
  }, [entries, filterOptions, practiceWindow, practiceLog, todayDate, sortBy]);

  const toggleFilter = <T extends Level | SongType | Ensemble>(
    item: T,
    selected: T[],
    setSelected: (items: T[]) => void
  ) => {
    if (selected.includes(item)) {
      setSelected(selected.filter(i => i !== item));
    } else {
      setSelected([...selected, item]);
    }
  };

  const activeFilterCount =
    selectedLevels.length +
    selectedSongTypes.length +
    selectedEnsembles.length +
    (search ? 1 : 0) +
    (practiceWindow !== null ? 1 : 0);

  const clearFilters = () => {
    setSearch('');
    setSelectedLevels([]);
    setSelectedSongTypes([]);
    setSelectedEnsembles([]);
    setPracticeWindow(null);
  };

  const filterPanel = (
    <div className="space-y-5">
      {/* Search */}
      <div>
        <label htmlFor="catalog-search" className="block text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">
          搜尋樂曲
        </label>
        <div className="relative">
          <input
            id="catalog-search"
            type="text"
            placeholder="標題、作曲家、調性..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-3 pr-8 py-2 bg-white border border-stone-300 rounded-xl text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-600/30 focus:border-amber-700 transition-colors"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              aria-label="清除搜尋"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 text-xs"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Song Type filter */}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">
          樂曲類型 (Song Type)
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {SONG_TYPES.filter(t => (counts.songTypes[t] || 0) > 0).map(songType => {
            const active = selectedSongTypes.includes(songType);
            return (
              <button
                key={songType}
                onClick={() => toggleFilter(songType, selectedSongTypes, setSelectedSongTypes)}
                aria-pressed={active}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all flex items-center gap-1.5 ${
                  active
                    ? 'bg-amber-700 text-white border-amber-700 shadow-xs'
                    : 'bg-white text-stone-700 border-stone-200 hover:border-stone-300 hover:bg-stone-50'
                }`}
              >
                <span>{songType}</span>
                <span
                  className={`text-[10px] tabular-nums ${
                    active ? 'text-amber-100' : 'text-stone-400'
                  }`}
                >
                  {counts.songTypes[songType] || 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Level filter */}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">
          程度 (Level)
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {LEVELS.map(level => {
            const active = selectedLevels.includes(level);
            return (
              <button
                key={level}
                onClick={() => toggleFilter(level, selectedLevels, setSelectedLevels)}
                aria-pressed={active}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all flex items-center gap-1.5 ${
                  active
                    ? 'bg-amber-700 text-white border-amber-700 shadow-xs'
                    : 'bg-white text-stone-700 border-stone-200 hover:border-stone-300 hover:bg-stone-50'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    active ? 'bg-amber-200' : LEVEL_STYLES[level].dot
                  }`}
                />
                <span>{level}</span>
                <span
                  className={`text-[10px] tabular-nums ${
                    active ? 'text-amber-100' : 'text-stone-400'
                  }`}
                >
                  {counts.levels[level] || 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Ensemble filter */}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">
          編制 (Ensemble)
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {ENSEMBLES.map(ensemble => {
            const active = selectedEnsembles.includes(ensemble);
            return (
              <button
                key={ensemble}
                onClick={() => toggleFilter(ensemble, selectedEnsembles, setSelectedEnsembles)}
                aria-pressed={active}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all flex items-center gap-1.5 ${
                  active
                    ? 'bg-amber-700 text-white border-amber-700 shadow-xs'
                    : 'bg-white text-stone-700 border-stone-200 hover:border-stone-300 hover:bg-stone-50'
                }`}
              >
                <span>{ensemble}</span>
                <span
                  className={`text-[10px] tabular-nums ${
                    active ? 'text-amber-100' : 'text-stone-400'
                  }`}
                >
                  {counts.ensembles[ensemble] || 0}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Practice recency filter */}
      <div className="pt-2 border-t border-stone-200">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">
          最近練習 (Practiced Within)
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {([
            { value: 7 as const, label: '最近 7 天', count: counts.within7 },
            { value: 14 as const, label: '最近 14 天', count: counts.within14 },
            { value: 30 as const, label: '最近 30 天', count: counts.within30 },
          ]).map(opt => {
            const active = practiceWindow === opt.value;
            return (
              <button
                key={opt.value}
                onClick={() => setPracticeWindow(active ? null : opt.value)}
                aria-pressed={active}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all flex items-center gap-1.5 ${
                  active
                    ? 'bg-amber-700 text-white border-amber-700 shadow-xs'
                    : 'bg-white text-stone-700 border-stone-200 hover:border-stone-300 hover:bg-stone-50'
                }`}
              >
                <span>{opt.label}</span>
                <span className={`text-[10px] tabular-nums ${active ? 'text-amber-100' : 'text-stone-400'}`}>
                  {opt.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {activeFilterCount > 0 && (
        <button
          onClick={clearFilters}
          className="w-full py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-colors"
        >
          清除全部篩選 ({activeFilterCount})
        </button>
      )}
    </div>
  );

  return (
    <div className="flex h-full overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-72 bg-[#F3F1EC] border-r border-stone-200 p-5 overflow-y-auto shrink-0">
        {filterPanel}
      </aside>

      {/* Mobile filter drawer */}
      {mobileFiltersOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-stone-900/40 backdrop-blur-xs flex"
          onClick={() => setMobileFiltersOpen(false)}
        >
          <div
            className="w-80 max-w-[85vw] bg-[#F8F7F4] h-full p-5 overflow-y-auto shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-stone-900">篩選樂曲</h2>
              <button
                onClick={() => setMobileFiltersOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-stone-200 flex items-center justify-center text-stone-600"
                aria-label="關閉篩選面板"
              >
                ✕
              </button>
            </div>
            {filterPanel}
          </div>
        </div>
      )}

      {/* Main catalog grid */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-5xl mx-auto">
          {/* Top toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setMobileFiltersOpen(true)}
                className="lg:hidden px-3 py-1.5 bg-white border border-stone-300 rounded-xl text-sm font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-1.5"
              >
                <span>篩選</span>
                {activeFilterCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-amber-700 text-white tabular-nums">
                    {activeFilterCount}
                  </span>
                )}
              </button>
              <div>
                <h2 className="text-xl font-bold tracking-tight text-stone-900">樂曲庫</h2>
                <p className="text-xs text-stone-500 tabular-nums">
                  顯示 {filteredEntries.length} / {entries.length} 首樂曲
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="catalog-sort" className="text-xs text-stone-500">
                排序
              </label>
              <select
                id="catalog-sort"
                value={sortBy}
                onChange={e => setSortBy(e.target.value as SortBy)}
                className="text-sm bg-white border border-stone-300 rounded-xl px-3 py-1.5 text-stone-800 focus:outline-none focus:ring-2 focus:ring-amber-600/30 focus:border-amber-700"
              >
                <option value="title">曲名 (A–Z)</option>
                <option value="songType">樂曲類型</option>
                <option value="level">程度 (由淺入深)</option>
                <option value="key">調性</option>
              </select>
            </div>
          </div>

          {filteredEntries.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-12 text-center">
              <p className="text-base font-medium text-stone-700 mb-1">找不到符合條件的樂曲</p>
              <p className="text-sm text-stone-500 mb-4">試試調整搜尋關鍵字或清除篩選條件。</p>
              <button
                onClick={clearFilters}
                className="px-4 py-2 bg-amber-700 text-white text-sm font-medium rounded-xl hover:bg-amber-800 transition-colors"
              >
                清除篩選
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredEntries.map(entry => {
                const played = practicedToday(practiceLog, entry.id, todayDate);
                return (
                  <article
                    key={entry.id}
                    onClick={() => onSelectSong(entry)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectSong(entry);
                      }
                    }}
                    className="group bg-white border border-stone-200/90 hover:border-amber-400 hover:shadow-md rounded-2xl p-4 cursor-pointer transition-all flex flex-col justify-between gap-3 focus:outline-none focus:ring-2 focus:ring-amber-600/40"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <h3 className="font-semibold text-stone-900 group-hover:text-amber-800 transition-colors leading-snug">
                          {entry.title}
                        </h3>
                        <span className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md bg-stone-100 text-stone-600 border border-stone-200/80">
                          {entry.defaultKey}
                        </span>
                      </div>

                      {entry.notes && (
                        <p className="text-xs text-stone-500 line-clamp-1 mb-3">{entry.notes}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                            SONG_TYPE_COLORS[entry.songType]
                          }`}
                        >
                          {entry.songType}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-md border flex items-center gap-1 ${
                            LEVEL_STYLES[entry.level].badge
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${LEVEL_STYLES[entry.level].dot}`}
                          />
                          {entry.level}
                        </span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-stone-50 text-stone-600 border border-stone-200">
                          {entry.ensemble}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2.5 border-t border-stone-100">
                      <span className="text-xs font-medium text-amber-700 group-hover:translate-x-0.5 transition-transform">
                        檢視樂譜 →
                      </span>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onPlayedToday(entry);
                        }}
                        className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors ${
                          played
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                            : 'bg-stone-900 text-white hover:bg-amber-700'
                        }`}
                      >
                        {played ? '✓ 今日已練習' : '記錄練習'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
